/**
 * Função serverless: eventos do Asaas (configure no painel do Asaas → Integrações → Webhooks):
 *   URL:   https://SEU-DOMINIO/api/asaas-webhook?org=<id da agência>
 *   Token: o gerado em Configurações → Integrações (chega no cabeçalho asaas-access-token)
 * O banco confere o token, ignora eventos repetidos e dá baixa / estorna o lançamento.
 */
import { clienteServico, configSupabase, json, UUID } from './_lib/servidor'

export async function POST(request: Request): Promise<Response> {
  const { url, servico } = configSupabase()
  if (!url || !servico) return json({ erro: 'Servidor não configurado.' }, 503)
  const org = new URL(request.url).searchParams.get('org') ?? ''
  const token = request.headers.get('asaas-access-token') ?? ''
  if (!UUID.test(org) || !token) return json({ erro: 'Não autorizado.' }, 401)

  let ev: { id?: unknown; event?: unknown; payment?: unknown }
  try {
    ev = (await request.json()) as typeof ev
  } catch {
    return json({ erro: 'Corpo inválido.' }, 400)
  }
  if (typeof ev.id !== 'string' || typeof ev.event !== 'string') return json({ erro: 'Evento inválido.' }, 400)
  const pagamento = ev.payment && typeof ev.payment === 'object' ? ev.payment : {}

  const { data, error } = await clienteServico(url, servico).rpc('asaas_webhook', {
    _org: org, _token: token, _event_id: ev.id.slice(0, 100), _event: ev.event.slice(0, 60), _payment: pagamento,
  })
  if (error) {
    if (error.code === '42501') return json({ erro: 'Não autorizado.' }, 401)
    console.error('asaas-webhook', error.message)
    return json({ erro: 'Falha ao processar.' }, 500) // o Asaas tenta de novo
  }
  return json({ ok: true, resultado: data })
}

export function GET(): Response {
  return json({ erro: 'Use POST.' }, 405)
}
