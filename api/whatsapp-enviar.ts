/**
 * Função serverless: envia mensagem de WhatsApp (texto na janela de 24h ou modelo aprovado).
 * O banco confere a permissão e a janela (wa_send_prepare, com o login de quem envia) e grava a mensagem;
 * o token da Meta sai do cofre só aqui no servidor.
 */
import { clienteServico, clienteUsuario, configSupabase, json, tokenBearer, UUID } from './_lib/servidor'
import { clienteWhatsApp, ErroWhatsApp } from './_lib/whatsapp'

type Preparo = { mensagem: string; org: string; para: string; texto: string | null; modelo: { nome: string; idioma: string; parametros: string[] } | null }

export async function POST(request: Request): Promise<Response> {
  const { url, anon, servico } = configSupabase()
  if (!url || !anon || !servico) return json({ erro: 'Servidor não configurado (Supabase).' }, 503)
  const jwt = tokenBearer(request)
  if (!jwt) return json({ erro: 'Faça login novamente.' }, 401)
  let b: { conversa?: unknown; texto?: unknown; modelo?: unknown; parametros?: unknown }
  try {
    b = (await request.json()) as typeof b
  } catch {
    return json({ erro: 'Requisição inválida.' }, 400)
  }
  const conversa = typeof b.conversa === 'string' && UUID.test(b.conversa) ? b.conversa : null
  const modelo = typeof b.modelo === 'string' && UUID.test(b.modelo) ? b.modelo : null
  const parametros = Array.isArray(b.parametros) ? b.parametros.filter((p): p is string => typeof p === 'string').slice(0, 20) : []
  if (!conversa) return json({ erro: 'Conversa inválida.' }, 400)

  const { data, error } = await clienteUsuario(url, anon, jwt).rpc('wa_send_prepare', {
    _contact: conversa, _text: modelo ? null : typeof b.texto === 'string' ? b.texto : '', _template: modelo, _params: parametros,
  })
  if (error) return json({ erro: error.message }, error.code === '42501' ? 403 : 400)
  const p = data as Preparo

  const admin = clienteServico(url, servico)
  const { data: cred } = await admin.rpc('wa_credentials', { _org: p.org })
  const c = cred as { phone_number_id: string; versao: string; token: string } | null
  if (!c?.token) {
    await admin.rpc('wa_send_result', { _msg: p.mensagem, _wa_message_id: null, _erro: 'WhatsApp não conectado.' })
    return json({ erro: 'Conecte o WhatsApp em Configurações → Integrações.' }, 400)
  }
  const wa = clienteWhatsApp(c.versao, c.phone_number_id, c.token)
  try {
    const id = p.modelo ? await wa.enviarModelo(p.para, p.modelo.nome, p.modelo.idioma, p.modelo.parametros) : await wa.enviarTexto(p.para, p.texto ?? '')
    await admin.rpc('wa_send_result', { _msg: p.mensagem, _wa_message_id: id, _erro: null })
    return json({ id: p.mensagem, status: 'enviada' })
  } catch (e) {
    const msg = e instanceof ErroWhatsApp ? e.message : 'Não foi possível falar com a Meta agora.'
    if (!(e instanceof ErroWhatsApp)) console.error('whatsapp-enviar', e)
    await admin.rpc('wa_send_result', { _msg: p.mensagem, _wa_message_id: null, _erro: msg })
    return json({ erro: msg }, 502)
  }
}

export function GET(): Response {
  return json({ erro: 'Use POST.' }, 405)
}
