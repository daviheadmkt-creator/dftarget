/**
 * Auditoria automática de segurança do banco (QA final): varre o catálogo do Postgres depois de
 * aplicar TODAS as migrações e falha se aparecer qualquer brecha estrutural nova.
 */
import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, type Db } from './harness'

let db: Db
const um = async <T,>(p: Promise<T[]>) => (await p)[0]
beforeAll(async () => {
  db = await criarBanco()
})

/** funções que o público (links sem login) pode chamar — cada uma valida um token próprio */
const ANONIMAS = new Set([
  'review_open', 'review_decide', 'review_comment', 'proposal_open', 'proposal_accept', 'proposal_reject',
  'form_open', 'form_submit', 'signature_open', 'signature_sign',
])

describe('auditoria do banco', () => {
  it('toda tabela do esquema public tem RLS ligado', async () => {
    const r = await db.admin<{ tabela: string }>(`
      SELECT c.relname AS tabela FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind IN ('r','p') AND NOT c.relrowsecurity ORDER BY 1`)
    expect(r.map((x) => x.tabela)).toEqual([])
  })

  it('anônimo não tem acesso direto a nenhuma tabela nem visão', async () => {
    const r = await db.admin<{ obj: string; priv: string }>(`
      SELECT table_name AS obj, privilege_type AS priv FROM information_schema.role_table_grants
       WHERE grantee IN ('anon','PUBLIC') AND table_schema = 'public' ORDER BY 1, 2`)
    expect(r).toEqual([])
    const cols = await db.admin(`SELECT table_name, column_name FROM information_schema.column_privileges WHERE grantee IN ('anon','PUBLIC') AND table_schema = 'public'`)
    expect(cols).toEqual([])
  })

  it('toda função SECURITY DEFINER fixa o search_path', async () => {
    const r = await db.admin<{ f: string }>(`
      SELECT p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.prosecdef
         AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%') ORDER BY 1`)
    expect(r.map((x) => x.f)).toEqual([])
  })

  it('anônimo só executa as funções dos links públicos', async () => {
    const r = await db.admin<{ f: string }>(`
      SELECT DISTINCT p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND has_function_privilege('anon', p.oid, 'EXECUTE') ORDER BY 1`)
    // funções sem privilégio (IMMUTABLE utilitárias) também contam: o público não precisa de nenhuma outra
    expect(r.map((x) => x.f).filter((f) => !ANONIMAS.has(f))).toEqual([])
  })

  it('funções exclusivas do servidor não são executáveis por usuários logados', async () => {
    const soServidor = ['asaas_credentials', 'asaas_charge_saved', 'asaas_webhook', 'inbound_lead', 'api_token_auth', 'webhook_dispatch', 'webhook_collect',
      'wa_credentials', 'wa_verify', 'wa_ingest', 'wa_send_result', 'ai_usage_log', 'review_file_paths', 'run_monthly_contracts', 'run_daily_automations_all']
    const r = await db.admin<{ f: string }>(`
      SELECT DISTINCT p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = ANY($1) AND has_function_privilege('authenticated', p.oid, 'EXECUTE') ORDER BY 1`, [soServidor])
    expect(r.map((x) => x.f)).toEqual([])
  })

  it('funções de gatilho não ficam expostas como RPC', async () => {
    const r = await db.admin<{ f: string }>(`
      SELECT DISTINCT p.proname AS f FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.prorettype = 'trigger'::regtype AND has_function_privilege('authenticated', p.oid, 'EXECUTE') ORDER BY 1`)
    expect(r.map((x) => x.f)).toEqual([])
  })

  it('históricos e trilhas de auditoria não podem ser alterados por usuários', async () => {
    const tabelas = ['audit_logs', 'finance_history', 'crm_deal_history', 'task_history', 'creative_history', 'proposal_history', 'credential_access_log',
      'chat_message_edits', 'automation_runs', 'ai_usage', 'asaas_events', 'webhook_deliveries', 'contract_signers', 'api_tokens']
    const r = await db.admin<{ t: string; p: string }>(`
      SELECT table_name AS t, privilege_type AS p FROM information_schema.role_table_grants
       WHERE grantee = 'authenticated' AND table_schema = 'public' AND table_name = ANY($1) AND privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE') ORDER BY 1, 2`, [tabelas])
    expect(r).toEqual([])
    const cols = await db.admin<{ t: string; c: string; p: string }>(`
      SELECT table_name AS t, column_name AS c, privilege_type AS p FROM information_schema.column_privileges
       WHERE grantee = 'authenticated' AND table_schema = 'public' AND table_name = ANY($1) AND privilege_type IN ('INSERT','UPDATE') ORDER BY 1, 2`, [tabelas])
    expect(cols).toEqual([])
  })

  it('segredos nunca ficam legíveis por usuários: colunas de hash/segredo sem SELECT', async () => {
    const r = await db.admin<{ t: string; c: string }>(`
      SELECT table_name AS t, column_name AS c FROM information_schema.column_privileges
       WHERE grantee = 'authenticated' AND table_schema = 'public' AND privilege_type = 'SELECT'
         AND (column_name LIKE '%token_hash%' OR column_name LIKE '%secret%' OR column_name IN ('verify_token_hash','asaas_webhook_hash','inbound_token_hash'))
       ORDER BY 1, 2`)
    expect(r).toEqual([])
  })

  it('objetos criados no futuro também nascem fechados (padrão do Supabase invertido)', async () => {
    // o banco de teste imita o Supabase: tudo no public nasceria liberado para anon/authenticated
    await db.pg.exec(`CREATE TABLE public.zz_nova(id int); CREATE FUNCTION public.zz_f() RETURNS int LANGUAGE sql AS 'SELECT 1'`)
    const r = await um(db.admin<{ t_anon: boolean; t_auth: boolean; f_anon: boolean; f_auth: boolean; t_srv: boolean }>(`SELECT
      has_table_privilege('anon', 'public.zz_nova', 'SELECT') AS t_anon, has_table_privilege('authenticated', 'public.zz_nova', 'INSERT') AS t_auth,
      has_function_privilege('anon', 'public.zz_f()', 'EXECUTE') AS f_anon, has_function_privilege('authenticated', 'public.zz_f()', 'EXECUTE') AS f_auth,
      has_table_privilege('service_role', 'public.zz_nova', 'SELECT') AS t_srv`))
    expect(r).toEqual({ t_anon: false, t_auth: false, f_anon: false, f_auth: false, t_srv: true })
    await db.pg.exec(`DROP TABLE public.zz_nova; DROP FUNCTION public.zz_f()`)
  })

  it('nenhuma política permissiva "USING (true)" para usuários logados', async () => {
    const r = await db.admin<{ t: string; p: string }>(`
      SELECT tablename AS t, policyname AS p FROM pg_policies
       WHERE schemaname = 'public' AND (qual = 'true' OR with_check = 'true') ORDER BY 1`)
    expect(r).toEqual([])
  })
})
