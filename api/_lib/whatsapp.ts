/**
 * WhatsApp Cloud API (Meta): assinatura do webhook, leitura dos eventos e envio de mensagens.
 *   Envio:   POST https://graph.facebook.com/{versão}/{phone-number-id}/messages  (Authorization: Bearer token)
 *   Webhook: assinatura HMAC-SHA256 do corpo bruto com o App Secret em X-Hub-Signature-256
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

export function assinaturaValida(corpoBruto: string, cabecalho: string | null, appSecret: string): boolean {
  const recebido = /^sha256=([a-f0-9]{64})$/i.exec(cabecalho ?? '')?.[1]?.toLowerCase()
  if (!recebido) return false
  const esperado = createHmac('sha256', appSecret).update(corpoBruto, 'utf8').digest('hex')
  return timingSafeEqual(Buffer.from(esperado), Buffer.from(recebido))
}

export type MensagemRecebida = { wa_id: string; nome: string; id: string; tipo: string; texto: string; media_id?: string; mime?: string; arquivo?: string; ts: string }
export type StatusRecebido = { id: string; status: 'enviada' | 'entregue' | 'lida' | 'falhou'; erro: string }
export type Lote = { phone_number_id: string; mensagens: MensagemRecebida[]; status: StatusRecebido[] }

type Obj = Record<string, unknown>
const o = (v: unknown): Obj => (v && typeof v === 'object' ? (v as Obj) : {})
const s = (v: unknown) => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')
const lista = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(o) : [])

const STATUS: Record<string, StatusRecebido['status']> = { sent: 'enviada', delivered: 'entregue', read: 'lida', failed: 'falhou' }
const MIDIA: Record<string, string> = { image: 'imagem', video: 'video', audio: 'audio', document: 'documento', sticker: 'figurinha' }

/** converte uma mensagem da Meta para o formato do banco */
export function mensagemDaMeta(m: Obj, nomes: Map<string, string>): MensagemRecebida | null {
  const wa = s(m.from), id = s(m.id), tipo = s(m.type)
  if (!wa || !id) return null
  const base = { wa_id: wa, nome: nomes.get(wa) ?? '', id, ts: s(m.timestamp) }
  if (tipo === 'text') return { ...base, tipo: 'texto', texto: s(o(m.text).body) }
  if (MIDIA[tipo]) {
    const md = o(m[tipo])
    return { ...base, tipo: MIDIA[tipo], texto: s(md.caption), media_id: s(md.id) || undefined, mime: s(md.mime_type) || undefined, arquivo: s(md.filename) || undefined }
  }
  if (tipo === 'location') {
    const l = o(m.location)
    const nome = [s(l.name), s(l.address)].filter(Boolean).join(' · ')
    return { ...base, tipo: 'localizacao', texto: `${nome ? `${nome} — ` : ''}https://maps.google.com/?q=${s(l.latitude)},${s(l.longitude)}` }
  }
  if (tipo === 'reaction') return { ...base, tipo: 'reacao', texto: s(o(m.reaction).emoji) }
  if (tipo === 'button') return { ...base, tipo: 'botao', texto: s(o(m.button).text) }
  if (tipo === 'interactive') {
    const i = o(m.interactive)
    return { ...base, tipo: 'botao', texto: s(o(i.button_reply).title) || s(o(i.list_reply).title) }
  }
  if (tipo === 'contacts') return { ...base, tipo: 'outro', texto: `Contato compartilhado: ${lista(m.contacts).map((c) => s(o(c.name).formatted_name)).join(', ')}` }
  return { ...base, tipo: 'outro', texto: '(tipo de mensagem não suportado; veja no celular)' }
}

/** separa o webhook em lotes por número (um evento pode trazer vários) */
export function lerWebhook(corpo: unknown): Lote[] {
  const lotes: Lote[] = []
  if (o(corpo).object !== 'whatsapp_business_account') return lotes
  for (const entry of lista(o(corpo).entry)) {
    for (const ch of lista(entry.changes)) {
      if (ch.field !== 'messages') continue
      const v = o(ch.value)
      const numero = s(o(v.metadata).phone_number_id)
      if (!numero) continue
      const nomes = new Map(lista(v.contacts).map((c) => [s(c.wa_id), s(o(c.profile).name)]))
      const mensagens = lista(v.messages).map((m) => mensagemDaMeta(m, nomes)).filter((x): x is MensagemRecebida => !!x)
      const status = lista(v.statuses)
        .filter((st) => STATUS[s(st.status)])
        .map((st) => ({ id: s(st.id), status: STATUS[s(st.status)], erro: lista(st.errors).map((e) => s(e.title) || s(e.message)).filter(Boolean).join('; ').slice(0, 500) }))
      if (mensagens.length || status.length) lotes.push({ phone_number_id: numero, mensagens, status })
    }
  }
  return lotes
}

/**
 * Tipos que podem abrir no navegador. Qualquer outro (HTML, SVG, scripts...) vai como download
 * genérico: um arquivo enviado pelo contato nunca roda código com o login de quem abriu.
 */
const SEGUROS = /^(image\/(jpeg|png|webp|gif)|audio\/(ogg|mpeg|mp4|aac|amr)|video\/(mp4|3gpp)|application\/pdf)(;.*)?$/i
export const tipoSeguro = (mime: string) => (SEGUROS.test(mime.trim()) ? mime.trim().split(';')[0].toLowerCase() : 'application/octet-stream')

export class ErroWhatsApp extends Error {
  constructor(message: string, readonly codigo: number | null) {
    super(message)
  }
}

/** mensagens de erro da Meta mais comuns, em português */
export function traduzirErro(codigo: number | null, original: string): string {
  switch (codigo) {
    case 131047: return 'Mais de 24h desde a última mensagem do cliente: envie um modelo aprovado.'
    case 131026: return 'Não foi possível entregar: o número pode não ter WhatsApp.'
    case 132000: case 132001: return 'Modelo não encontrado ou parâmetros diferentes dos aprovados na Meta.'
    case 190: return 'Token de acesso do WhatsApp inválido ou expirado.'
    case 131056: return 'Muitas mensagens para este número em pouco tempo; aguarde um pouco.'
    case 130429: return 'Limite de envio da Meta atingido; tente em instantes.'
    default: return original || 'A Meta recusou o envio.'
  }
}

type Fetch = typeof fetch
export function clienteWhatsApp(versao: string, phoneNumberId: string, token: string, f: Fetch = fetch) {
  const base = `https://graph.facebook.com/${versao}`
  const enviar = async (corpo: Obj): Promise<string> => {
    const r = await f(`${base}/${phoneNumberId}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', ...corpo }),
    })
    const j = o(await r.json().catch(() => ({})))
    if (!r.ok) {
      const e = o(j.error)
      const codigo = typeof e.code === 'number' ? e.code : null
      throw new ErroWhatsApp(traduzirErro(codigo, s(o(e.error_data).details) || s(e.message)), codigo)
    }
    const id = s(lista(j.messages)[0]?.id)
    if (!id) throw new ErroWhatsApp('A Meta não devolveu o id da mensagem.', null)
    return id
  }
  return {
    enviarTexto: (para: string, texto: string) => enviar({ to: para, type: 'text', text: { body: texto, preview_url: true } }),
    enviarModelo: (para: string, nome: string, idioma: string, parametros: string[]) =>
      enviar({
        to: para, type: 'template',
        template: { name: nome, language: { code: idioma }, components: parametros.length ? [{ type: 'body', parameters: parametros.map((p) => ({ type: 'text', text: p })) }] : [] },
      }),
    /** baixa a mídia: primeiro pega a URL temporária, depois o arquivo (ambos com o token) */
    async baixarMidia(mediaId: string, limiteBytes = 16 * 1024 * 1024): Promise<{ bytes: ArrayBuffer; mime: string }> {
      const r = await f(`${base}/${encodeURIComponent(mediaId)}`, { headers: { Authorization: `Bearer ${token}` } })
      const j = o(await r.json().catch(() => ({})))
      if (!r.ok || !s(j.url)) throw new ErroWhatsApp('Arquivo indisponível (a Meta guarda mídias por tempo limitado).', null)
      if (Number(j.file_size) > limiteBytes) throw new ErroWhatsApp('Arquivo grande demais para abrir por aqui.', null)
      const arq = await f(s(j.url), { headers: { Authorization: `Bearer ${token}` } })
      if (!arq.ok) throw new ErroWhatsApp('Não foi possível baixar o arquivo.', null)
      return { bytes: await arq.arrayBuffer(), mime: s(j.mime_type) || 'application/octet-stream' }
    },
  }
}
