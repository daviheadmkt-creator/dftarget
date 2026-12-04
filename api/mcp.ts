/**
 * Servidor MCP do DFTARGET ERP: usar o sistema pelo Claude (Desktop, Code) e outros assistentes compatíveis.
 *   Endereço: https://SEU-DOMINIO/api/mcp
 *   Cabeçalho: Authorization: Bearer dft_...  (token pessoal criado em Configurações → Integrações)
 * Cada chamada roda com o login do dono do token (JWT curto assinado com SUPABASE_JWT_SECRET), então
 * vale exatamente o que a pessoa pode ver e alterar nas telas. Tokens "somente leitura" não listam ações.
 */
import { bancoSupabase } from './_lib/banco'
import { criarFerramentas, type Acao } from './_lib/ferramentas'
import { processarMcp, type FerramentaMcp } from './_lib/mcp'
import { clienteServico, clienteUsuario, configSupabase, hojeSPServidor, json, jwtUsuario, tokenBearer } from './_lib/servidor'

const NAO_AUTORIZADO = () =>
  json({ jsonrpc: '2.0', id: null, error: { code: -32001, message: 'Token inválido, expirado ou revogado.' } }, 401, { 'WWW-Authenticate': 'Bearer' })

export async function POST(request: Request): Promise<Response> {
  const { url, anon, servico, jwtSecret } = configSupabase()
  if (!url || !anon || !servico || !jwtSecret) return json({ erro: 'Servidor MCP não configurado (SUPABASE_JWT_SECRET).' }, 503)
  const token = tokenBearer(request)
  if (!token || !/^dft_[a-f0-9]{64}$/.test(token)) return NAO_AUTORIZADO()

  const { data: sessao } = await clienteServico(url, servico).rpc('api_token_auth', { _token: token })
  const s = sessao as { user_id: string; org: string; escrita: boolean } | null
  if (!s) return NAO_AUTORIZADO()

  let corpo: unknown
  try {
    corpo = await request.json()
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON inválido.' } }, 400)
  }

  const sb = clienteUsuario(url, anon, jwtUsuario(jwtSecret, s.user_id))
  const acoes: Acao[] = []
  const ferramentas = criarFerramentas(bancoSupabase(sb), { org: s.org, hoje: hojeSPServidor() }, acoes) as unknown as FerramentaMcp[]

  if (Array.isArray(corpo)) {
    const respostas = (await Promise.all(corpo.slice(0, 20).map((m) => processarMcp(m, ferramentas, s.escrita)))).filter(Boolean)
    return respostas.length ? json(respostas) : new Response(null, { status: 202 })
  }
  const r = await processarMcp(corpo, ferramentas, s.escrita)
  return r ? json(r) : new Response(null, { status: 202 })
}

// sem sessões nem fluxo SSE do servidor: este servidor é sem estado
export function GET(): Response {
  return new Response(null, { status: 405, headers: { Allow: 'POST' } })
}
export function DELETE(): Response {
  return new Response(null, { status: 405, headers: { Allow: 'POST' } })
}
