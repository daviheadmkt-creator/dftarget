/**
 * Banco de testes: Postgres real (PGlite, em memória) com os esquemas mínimos do Supabase
 * (auth.users, auth.uid(), storage, papéis anon/authenticated/service_role).
 * Aplica TODAS as migrações de supabase/migrations em ordem e permite executar
 * consultas como um usuário autenticado, para validar RLS e regras de negócio.
 */
import { PGlite } from '@electric-sql/pglite'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

const SUPABASE_STUB = `
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
-- igual ao Supabase: tudo o que é criado no public já nasce liberado para os três papéis
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon, authenticated, service_role;

CREATE SCHEMA auth;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  raw_user_meta_data jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('request.jwt.claim.role', true), '')
$$;
GRANT EXECUTE ON FUNCTION auth.uid(), auth.role() TO anon, authenticated, service_role;

CREATE SCHEMA storage;
GRANT USAGE ON SCHEMA storage TO anon, authenticated, service_role;
CREATE TABLE storage.buckets (id text PRIMARY KEY, name text NOT NULL, public boolean NOT NULL DEFAULT false,
  file_size_limit bigint, allowed_mime_types text[]);
CREATE TABLE storage.objects (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), bucket_id text REFERENCES storage.buckets(id),
  name text NOT NULL, owner uuid, created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(bucket_id, name));
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;
CREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
  SELECT (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1]
$$;
GRANT EXECUTE ON FUNCTION storage.foldername(text) TO anon, authenticated, service_role;

-- Supabase Vault (no servidor real o segredo é criptografado com chave fora do banco)
CREATE SCHEMA vault;
CREATE TABLE vault.secrets (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text, description text NOT NULL DEFAULT '', secret text NOT NULL);
CREATE FUNCTION vault.create_secret(new_secret text, new_name text DEFAULT NULL, new_description text DEFAULT '') RETURNS uuid LANGUAGE sql AS $$
  INSERT INTO vault.secrets(name, description, secret) VALUES (new_name, coalesce(new_description, ''), new_secret) RETURNING id
$$;
CREATE FUNCTION vault.update_secret(secret_id uuid, new_secret text DEFAULT NULL, new_name text DEFAULT NULL, new_description text DEFAULT NULL) RETURNS void LANGUAGE sql AS $$
  UPDATE vault.secrets SET secret = coalesce(new_secret, secret), name = coalesce(new_name, name), description = coalesce(new_description, description) WHERE id = secret_id
$$;
CREATE VIEW vault.decrypted_secrets AS SELECT id, name, description, secret AS decrypted_secret FROM vault.secrets;

-- pg_net (envio HTTP assíncrono do Supabase): os testes leem net.requests e escrevem net._http_response
CREATE SCHEMA net;
CREATE TABLE net.requests (id bigserial PRIMARY KEY, url text, body jsonb, headers jsonb, created timestamptz DEFAULT now());
CREATE TABLE net._http_response (id bigint PRIMARY KEY, status_code integer, content text, timed_out boolean, error_msg text, created timestamptz DEFAULT now());
CREATE FUNCTION net.http_post(url text, body jsonb DEFAULT '{}', params jsonb DEFAULT '{}', headers jsonb DEFAULT '{}', timeout_milliseconds integer DEFAULT 5000)
RETURNS bigint LANGUAGE sql AS $$
  INSERT INTO net.requests(url, body, headers) VALUES (url, body, headers) RETURNING id
$$;
`

export type Db = {
  pg: PGlite
  /** cria uma conta em auth.users (como o cadastro do Supabase) e devolve o id */
  criarUsuario: (email: string, nome?: string) => Promise<string>
  /** executa SQL como usuário autenticado (RLS ativo), em transação desfeita ao final se rollback=true */
  como: <T = Record<string, unknown>>(uid: string | null, sql: string, params?: unknown[]) => Promise<T[]>
  /** executa como superusuário (sem RLS) */
  admin: <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>
}

export async function criarBanco(): Promise<Db> {
  const pg = new PGlite()
  await pg.exec(SUPABASE_STUB)
  const dir = fileURLToPath(new URL('../../supabase/migrations', import.meta.url))
  for (const arquivo of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    try {
      await pg.exec(readFileSync(join(dir, arquivo), 'utf8'))
    } catch (e) {
      throw new Error(`Falha ao aplicar ${arquivo}: ${(e as Error).message}`)
    }
  }

  const admin = async <T,>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows

  const como = async <T,>(uid: string | null, sql: string, params: unknown[] = []) => {
    // cada chamada roda em sua própria transação, como uma requisição do PostgREST
    return pg.transaction(async (tx) => {
      await tx.query(`SELECT set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claim.role', $2, true)`, [
        uid ?? '',
        uid ? 'authenticated' : 'anon',
      ])
      await tx.exec(`SET LOCAL ROLE ${uid ? 'authenticated' : 'anon'}`)
      const r = await tx.query<T>(sql, params)
      return r.rows
    })
  }

  const criarUsuario = async (email: string, nome = '') => {
    const id = randomUUID()
    await admin(`INSERT INTO auth.users(id, email, raw_user_meta_data) VALUES ($1, $2, $3)`, [id, email, JSON.stringify({ display_name: nome })])
    return id
  }

  return { pg, admin, como, criarUsuario }
}

/** Espera que a promessa falhe; devolve a mensagem do erro. */
export async function falha(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    return (e as Error).message
  }
  throw new Error('Era esperado um erro, mas a operação foi concluída.')
}
