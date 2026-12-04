/**
 * Função serverless (Vercel): Assistente de IA (Claude) e análise de relatórios por IA.
 *
 * Segurança:
 *  - quem chama envia o próprio token de login (Authorization: Bearer); o banco é acessado com esse
 *    login, então o assistente só vê e altera o que a pessoa poderia pelas telas (RLS);
 *  - ANTHROPIC_API_KEY e SUPABASE_SERVICE_ROLE_KEY ficam só no servidor (nunca com prefixo VITE_);
 *  - a chave de serviço é usada apenas para gravar o consumo (o navegador não consegue forjá-lo);
 *  - limite mensal de tokens por agência e liga/desliga em Configurações (ai_quota).
 * As conversas não são guardadas no banco.
 */
import Anthropic from '@anthropic-ai/sdk'
import { createClient } from '@supabase/supabase-js'
import { bancoSupabase } from './_lib/banco'
import { analisarRelatorio, MODELO, responderConversa, validarMensagens, type Pessoa, type Resposta } from './_lib/assistente'

const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DATA = /^\d{4}-\d{2}-\d{2}$/
const PAPEIS: Record<string, string> = { admin: 'Administrador', editor: 'Editor', financeiro: 'Financeiro', revisor: 'Revisor' }

type Corpo = {
  org?: unknown
  modo?: unknown
  mensagens?: unknown
  periodo?: { de?: unknown; ate?: unknown; cliente_id?: unknown }
}

export async function POST(request: Request): Promise<Response> {
  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL
  const anon = process.env.SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_ANON_KEY
  const servico = process.env.SUPABASE_SERVICE_ROLE_KEY
  const chaveIA = process.env.ANTHROPIC_API_KEY
  if (!url || !anon || !servico) return json({ erro: 'Servidor não configurado (Supabase).' }, 503)
  if (!chaveIA) return json({ erro: 'O assistente de IA ainda não foi ativado: falta configurar a chave da Anthropic no servidor.' }, 503)

  const token = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '')?.[1]
  if (!token) return json({ erro: 'Faça login novamente.' }, 401)

  let corpo: Corpo
  try {
    corpo = (await request.json()) as Corpo
  } catch {
    return json({ erro: 'Requisição inválida.' }, 400)
  }
  const org = typeof corpo.org === 'string' && UUID.test(corpo.org) ? corpo.org : null
  const modo = corpo.modo === 'relatorio' ? 'relatorio' : 'conversa'
  if (!org) return json({ erro: 'Agência inválida.' }, 400)

  const opcoes = { auth: { persistSession: false, autoRefreshToken: false } }
  const sb = createClient(url, anon, { ...opcoes, global: { headers: { Authorization: `Bearer ${token}` } } })
  const { data: usuario, error: erroLogin } = await sb.auth.getUser(token)
  if (erroLogin || !usuario.user) return json({ erro: 'Faça login novamente.' }, 401)
  const uid = usuario.user.id

  const { data: cota, error: erroCota } = await sb.rpc('ai_quota', { _org: org })
  if (erroCota) return json({ erro: 'Sem acesso a esta agência.' }, 403)
  const c = cota as { ativo: boolean; liberado: boolean }
  if (!c.ativo) return json({ erro: 'O assistente de IA está desligado nesta agência (Configurações).' }, 403)
  if (!c.liberado) return json({ erro: 'O limite mensal de uso da IA desta agência foi atingido. Um administrador pode ampliá-lo em Configurações.' }, 429)

  const { data: time } = await sb.rpc('organization_team', { _org: org })
  const eu = ((time ?? []) as { user_id: string; display_name: string; role: string }[]).find((p) => p.user_id === uid)
  const pessoa: Pessoa = { nome: eu?.display_name || usuario.user.email || 'você', papel: PAPEIS[eu?.role ?? ''] ?? eu?.role ?? 'membro' }

  const cliente = new Anthropic({ apiKey: chaveIA, maxRetries: 2, timeout: 120_000 })
  let resposta: Resposta
  try {
    if (modo === 'relatorio') {
      const p = corpo.periodo ?? {}
      const de = typeof p.de === 'string' && DATA.test(p.de) ? p.de : null
      const ate = typeof p.ate === 'string' && DATA.test(p.ate) ? p.ate : null
      const clienteId = typeof p.cliente_id === 'string' && UUID.test(p.cliente_id) ? p.cliente_id : null
      if (!de || !ate || de > ate) return json({ erro: 'Período inválido.' }, 400)
      const { data: dados, error } = await sb.rpc('report_data', { _org: org, _from: de, _to: ate, _client: clienteId })
      if (error) return json({ erro: 'Sem acesso a este relatório.' }, 403)
      let nomeCliente: string | undefined
      if (clienteId) {
        const { data: cl } = await sb.from('clients').select('company').eq('id', clienteId).maybeSingle()
        nomeCliente = (cl as { company?: string } | null)?.company
      }
      resposta = await analisarRelatorio(cliente, pessoa, { de, ate, cliente: nomeCliente }, dados)
    } else {
      const msgs = validarMensagens(corpo.mensagens)
      if (typeof msgs === 'string') return json({ erro: msgs }, 400)
      resposta = await responderConversa(cliente, bancoSupabase(sb), org, pessoa, msgs)
    }
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return json({ erro: 'A IA está com muitas solicitações agora. Tente de novo em instantes.' }, 429)
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) {
      return json({ erro: 'A chave da Anthropic configurada no servidor é inválida ou sem permissão.' }, 503)
    }
    if (e instanceof Anthropic.APIError) return json({ erro: 'A IA não respondeu agora. Tente de novo em instantes.' }, 502)
    console.error('assistente', e)
    return json({ erro: 'Erro inesperado no assistente.' }, 500)
  }

  // consumo gravado com a chave de serviço; falha aqui não impede a resposta
  const admin = createClient(url, servico, opcoes)
  const { error: erroLog } = await admin.rpc('ai_usage_log', {
    _org: org, _user: uid, _kind: modo === 'relatorio' ? 'relatorio' : 'assistente', _model: MODELO,
    _input: resposta.consumo.entrada, _output: resposta.consumo.saida, _actions: resposta.acoes,
  })
  if (erroLog) console.error('ai_usage_log', erroLog.message)

  return json({ texto: resposta.texto, acoes: resposta.acoes })
}

export function GET(): Response {
  return json({ erro: 'Use POST.' }, 405)
}
