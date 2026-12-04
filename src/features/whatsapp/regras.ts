/** Regras puras do WhatsApp: janela de 24h, modelos, filtros e formatação. */

export type Conversa = {
  id: string; wa_id: string; name: string; client_id: string | null; deal_id: string | null; assigned_to: string | null
  status: 'aberta' | 'resolvida'; unread: number; last_inbound_at: string | null; last_message_at: string | null; last_preview: string
}
export type Mensagem = {
  id: string; contact_id: string; direction: 'entrada' | 'saida'; type: string; body: string; media_id: string | null; media_mime: string | null
  file_name: string | null; template_name: string | null; status: 'recebida' | 'enviando' | 'enviada' | 'entregue' | 'lida' | 'falhou'; error: string
  sent_by: string | null; sent_at: string
}
export type Modelo = { id: string; name: string; language: string; body: string }
export type RespostaRapida = { id: string; shortcut: string; body: string }

const H24 = 24 * 60 * 60 * 1000

/** minutos que ainda restam para responder com texto livre (0 = janela fechada) */
export function minutosNaJanela(ultimaEntrada: string | null, agora = Date.now()): number {
  if (!ultimaEntrada) return 0
  const resta = new Date(ultimaEntrada).getTime() + H24 - agora
  return resta > 0 ? Math.ceil(resta / 60_000) : 0
}
export function textoJanela(min: number): string {
  if (min <= 0) return 'Janela de 24h fechada: só modelos aprovados'
  if (min < 60) return `Janela fecha em ${min} min`
  return `Janela aberta por mais ${Math.floor(min / 60)}h`
}

/** quantidade de parâmetros {{1}}, {{2}}... de um modelo */
export const parametrosDoModelo = (corpo: string) => new Set([...corpo.matchAll(/\{\{(\d+)\}\}/g)].map((m) => m[1])).size
export const previaModelo = (corpo: string, params: string[]) => corpo.replace(/\{\{(\d+)\}\}/g, (t, n) => params[Number(n) - 1]?.trim() || t)

export type Filtro = 'abertas' | 'minhas' | 'nao_atribuidas' | 'resolvidas'
export function filtrarConversas(lista: Conversa[], filtro: Filtro, eu: string, busca: string, nomeCliente: (id: string) => string = () => ''): Conversa[] {
  const t = busca.trim().toLowerCase()
  const dig = t.replace(/\D/g, '')
  return lista
    .filter((c) => (filtro === 'resolvidas' ? c.status === 'resolvida' : c.status === 'aberta'))
    .filter((c) => filtro !== 'minhas' || c.assigned_to === eu)
    .filter((c) => filtro !== 'nao_atribuidas' || !c.assigned_to)
    .filter((c) => !t || c.name.toLowerCase().includes(t) || (dig.length >= 3 && c.wa_id.includes(dig)) || (c.client_id && nomeCliente(c.client_id).toLowerCase().includes(t)))
    .sort((a, b) => (b.last_message_at ?? '').localeCompare(a.last_message_at ?? ''))
}

/** +55 11 98765-4321 */
export function formatarTelefone(wa: string): string {
  const d = wa.replace(/\D/g, '')
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) {
    const ddd = d.slice(2, 4), n = d.slice(4)
    return `+55 ${ddd} ${n.slice(0, n.length - 4)}-${n.slice(-4)}`
  }
  return `+${d}`
}
export const nomeConversa = (c: Pick<Conversa, 'name' | 'wa_id'>) => c.name || formatarTelefone(c.wa_id)

export const ICONE_STATUS: Record<Mensagem['status'], string> = { recebida: '', enviando: '🕓', enviada: '✓', entregue: '✓✓', lida: '✓✓', falhou: '⚠' }

/** respostas rápidas: "/atalho" no começo do texto */
export function sugerirRapidas(texto: string, rapidas: RespostaRapida[]): RespostaRapida[] {
  const m = /^\/([a-z0-9_-]*)$/i.exec(texto.trim())
  if (!m) return []
  return rapidas.filter((r) => r.shortcut.startsWith(m[1].toLowerCase())).slice(0, 6)
}
