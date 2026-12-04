/**
 * Função serverless: abre a foto/áudio/documento recebido no WhatsApp.
 * O banco confere se quem pede é da agência (wa_media_info); o arquivo vem da Meta com o token do servidor.
 */
import { clienteServico, clienteUsuario, configSupabase, json, tokenBearer, UUID } from './_lib/servidor'
import { clienteWhatsApp, ErroWhatsApp, tipoSeguro } from './_lib/whatsapp'

export async function POST(request: Request): Promise<Response> {
  const { url, anon, servico } = configSupabase()
  if (!url || !anon || !servico) return json({ erro: 'Servidor não configurado (Supabase).' }, 503)
  const jwt = tokenBearer(request)
  if (!jwt) return json({ erro: 'Faça login novamente.' }, 401)
  let b: { mensagem?: unknown }
  try {
    b = (await request.json()) as typeof b
  } catch {
    return json({ erro: 'Requisição inválida.' }, 400)
  }
  if (typeof b.mensagem !== 'string' || !UUID.test(b.mensagem)) return json({ erro: 'Mensagem inválida.' }, 400)
  const { data } = await clienteUsuario(url, anon, jwt).rpc('wa_media_info', { _msg: b.mensagem })
  const m = data as { org: string; media_id: string; arquivo: string | null } | null
  if (!m) return json({ erro: 'Arquivo não encontrado.' }, 404)
  const { data: cred } = await clienteServico(url, servico).rpc('wa_credentials', { _org: m.org })
  const c = cred as { phone_number_id: string; versao: string; token: string } | null
  if (!c?.token) return json({ erro: 'WhatsApp não conectado.' }, 400)
  try {
    const { bytes, mime } = await clienteWhatsApp(c.versao, c.phone_number_id, c.token).baixarMidia(m.media_id)
    const nome = (m.arquivo ?? 'arquivo').replace(/[^\w.\- ]+/g, '_')
    const tipo = tipoSeguro(mime)
    return new Response(bytes, { status: 200, headers: {
      'Content-Type': tipo, 'Content-Disposition': `${tipo === 'application/octet-stream' ? 'attachment' : 'inline'}; filename="${nome}"`,
      'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    } })
  } catch (e) {
    return json({ erro: e instanceof ErroWhatsApp ? e.message : 'Não foi possível abrir o arquivo.' }, 502)
  }
}
