/** Utilitários comuns às funções do servidor (pasta api/). */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { createHmac } from 'node:crypto'

export const json = (corpo: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...extra } })

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function configSupabase() {
  return {
    url: process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL,
    anon: process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY,
    servico: process.env.SUPABASE_SERVICE_ROLE_KEY,
    jwtSecret: process.env.SUPABASE_JWT_SECRET,
  }
}

const OPCOES = { auth: { persistSession: false, autoRefreshToken: false } }
export const clienteServico = (url: string, chave: string) => createClient(url, chave, OPCOES)
export const clienteUsuario = (url: string, anon: string, jwt: string): SupabaseClient =>
  createClient(url, anon, { ...OPCOES, global: { headers: { Authorization: `Bearer ${jwt}` } } })

export const tokenBearer = (request: Request) => /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? null

const b64url = (v: string | Buffer) => Buffer.from(v).toString('base64url')
/**
 * JWT curto (HS256) em nome de um usuário, assinado com o JWT secret do projeto Supabase.
 * Usado pelo servidor MCP: assim o banco aplica as mesmas regras (RLS) do login normal.
 */
export function jwtUsuario(segredo: string, uid: string, validadeS = 300, agora = Math.floor(Date.now() / 1000)): string {
  const cab = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
  const corpo = b64url(JSON.stringify({ sub: uid, role: 'authenticated', aud: 'authenticated', iat: agora, exp: agora + validadeS, iss: 'dftarget-mcp' }))
  const ass = createHmac('sha256', segredo).update(`${cab}.${corpo}`).digest('base64url')
  return `${cab}.${corpo}.${ass}`
}

export const hojeSPServidor = (agora = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora)
