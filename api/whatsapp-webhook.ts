/**
 * Função serverless: webhook do WhatsApp Cloud API (Meta → Configuração do webhook do app).
 *   URL de retorno:   https://SEU-DOMINIO/api/whatsapp-webhook?org=<id da agência>
 *   Verificar token:  o gerado em Configurações → Integrações → WhatsApp
 *   Campo assinado:   messages
 * GET responde a verificação da Meta; POST só é aceito com assinatura válida (App Secret).
 */
import { clienteServico, configSupabase, json, UUID } from './_lib/servidor'
import { assinaturaValida, lerWebhook } from './_lib/whatsapp'

export async function GET(request: Request): Promise<Response> {
  const { url, servico } = configSupabase()
  if (!url || !servico) return json({ erro: 'Servidor não configurado.' }, 503)
  const p = new URL(request.url).searchParams
  const org = p.get('org') ?? ''
  if (p.get('hub.mode') !== 'subscribe' || !UUID.test(org)) return json({ erro: 'Requisição inválida.' }, 400)
  const { data } = await clienteServico(url, servico).rpc('wa_verify', { _org: org, _token: p.get('hub.verify_token') ?? '' })
  if (data !== true) return json({ erro: 'Token de verificação incorreto.' }, 403)
  return new Response(p.get('hub.challenge') ?? '', { status: 200, headers: { 'Content-Type': 'text/plain' } })
}

export async function POST(request: Request): Promise<Response> {
  const { url, servico } = configSupabase()
  if (!url || !servico) return json({ erro: 'Servidor não configurado.' }, 503)
  const org = new URL(request.url).searchParams.get('org') ?? ''
  if (!UUID.test(org)) return json({ erro: 'Agência inválida.' }, 400)
  const bruto = await request.text()
  const admin = clienteServico(url, servico)
  const { data: cred } = await admin.rpc('wa_credentials', { _org: org })
  const c = cred as { app_secret: string } | null
  if (!c?.app_secret || !assinaturaValida(bruto, request.headers.get('x-hub-signature-256'), c.app_secret)) return json({ erro: 'Assinatura inválida.' }, 401)

  let corpo: unknown
  try {
    corpo = JSON.parse(bruto)
  } catch {
    return json({ erro: 'JSON inválido.' }, 400)
  }
  for (const lote of lerWebhook(corpo)) {
    const { error } = await admin.rpc('wa_ingest', { _org: org, _phone_number_id: lote.phone_number_id, _mensagens: lote.mensagens, _status: lote.status })
    if (error) {
      console.error('whatsapp-webhook', error.message)
      return json({ erro: 'Falha ao gravar.' }, 500) // a Meta reenvia; mensagens repetidas são ignoradas
    }
  }
  return json({ ok: true })
}
