/**
 * Função serverless: recebe leads de sites, Zapier, Make e formulários externos e cria o negócio no CRM.
 *   POST https://SEU-DOMINIO/api/entrada-lead
 *   Cabeçalho: Authorization: Bearer lead_...   (ou X-DFTARGET-Token, ou ?token= para formulários HTML simples)
 *   Corpo: JSON ou formulário (nome, empresa, email, telefone, servico, origem, valor, mensagem; aceita nomes em inglês)
 */
import { ehRobo, normalizarLead } from './_lib/leads'
import { clienteServico, configSupabase, json, tokenBearer } from './_lib/servidor'

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-DFTARGET-Token' }

export async function POST(request: Request): Promise<Response> {
  const { url, servico } = configSupabase()
  if (!url || !servico) return json({ erro: 'Servidor não configurado.' }, 503, CORS)
  const token = tokenBearer(request) ?? request.headers.get('x-dftarget-token') ?? new URL(request.url).searchParams.get('token')
  if (!token || !/^lead_[a-f0-9]{64}$/.test(token)) return json({ erro: 'Token ausente ou inválido.' }, 401, CORS)

  let bruto: Record<string, unknown>
  try {
    const tipo = request.headers.get('content-type') ?? ''
    if (tipo.includes('application/json')) bruto = (await request.json()) as Record<string, unknown>
    else bruto = Object.fromEntries(new URLSearchParams(await request.text()))
  } catch {
    return json({ erro: 'Corpo inválido.' }, 400, CORS)
  }
  if (!bruto || typeof bruto !== 'object' || Array.isArray(bruto)) return json({ erro: 'Corpo inválido.' }, 400, CORS)
  if (ehRobo(bruto)) return json({ ok: true }, 200, CORS)

  const { data, error } = await clienteServico(url, servico).rpc('inbound_lead', { _token: token, _lead: normalizarLead(bruto) })
  if (error) {
    const status = error.code === '42501' ? 401 : error.code === '54000' ? 429 : error.code === '22023' ? 400 : 500
    return json({ erro: status === 500 ? 'Falha ao registrar o lead.' : error.message }, status, CORS)
  }
  return json({ ok: true, id: data }, 201, CORS)
}

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: CORS })
}

export function GET(): Response {
  return json({ erro: 'Use POST.' }, 405, CORS)
}
