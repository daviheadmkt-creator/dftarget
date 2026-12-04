/** Regras do chat (puras, testadas em regras.test.ts). */

export interface Pessoa {
  id: string
  nome: string
}

/** Ids das pessoas mencionadas como "@Nome" (nome completo; o nome mais longo vence: "@Ana Paula" não marca "Ana"). */
export function mencoesNoTexto(texto: string, pessoas: Pessoa[]): string[] {
  const ids = trechos(texto, pessoas)
    .filter((t) => t.tipo === 'mencao')
    .map((t) => pessoas.find((p) => `@${p.nome}`.toLocaleLowerCase('pt-BR') === t.valor.toLocaleLowerCase('pt-BR'))?.id)
  return [...new Set(ids.filter((x): x is string => !!x))]
}

/** Termo sendo digitado após "@" (para sugerir nomes), ou null. */
export function termoMencao(texto: string, cursor: number): string | null {
  const antes = texto.slice(0, cursor)
  const m = /(^|\s)@([\p{L}\p{N}_ ]{0,30})$/u.exec(antes)
  if (!m) return null
  return m[2].includes('  ') ? null : m[2]
}

export type Trecho = { tipo: 'texto' | 'link' | 'mencao'; valor: string }

/** Quebra o texto em trechos: links http(s) e menções a pessoas conhecidas (o resto é texto puro, nunca HTML). */
export function trechos(texto: string, pessoas: Pessoa[]): Trecho[] {
  const nomes = [...pessoas].sort((a, b) => b.nome.length - a.nome.length).map((p) => p.nome.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  const padrao = new RegExp(`(https?:\\/\\/[^\\s<>"']+)${nomes.length ? `|(@(?:${nomes.join('|')}))(?![\\p{L}\\p{N}_])` : ''}`, 'giu')
  const r: Trecho[] = []
  let ultimo = 0
  for (const m of texto.matchAll(padrao)) {
    if (m.index! > ultimo) r.push({ tipo: 'texto', valor: texto.slice(ultimo, m.index) })
    r.push({ tipo: m[1] ? 'link' : 'mencao', valor: m[0] })
    ultimo = m.index! + m[0].length
  }
  if (ultimo < texto.length) r.push({ tipo: 'texto', valor: texto.slice(ultimo) })
  return r
}

/** Agrupa mensagens por dia (fuso de São Paulo) e marca as seguidas do mesmo autor em até 5 min. */
export function agrupar<T extends { author_id: string | null; created_at: string }>(msgs: T[]) {
  const dias: { dia: string; itens: (T & { continua: boolean })[] }[] = []
  let anterior: T | null = null
  for (const m of msgs) {
    const dia = new Date(m.created_at).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
    if (!dias.length || dias[dias.length - 1].dia !== dia) {
      dias.push({ dia, itens: [] })
      anterior = null
    }
    const continua = Boolean(anterior && anterior.author_id === m.author_id && Date.parse(m.created_at) - Date.parse(anterior.created_at) < 5 * 60_000)
    dias[dias.length - 1].itens.push({ ...m, continua })
    anterior = m
  }
  return dias
}

export function rotuloDia(dia: string, hoje: string) {
  if (dia === hoje) return 'Hoje'
  const ontem = new Date(`${hoje}T12:00:00Z`)
  ontem.setUTCDate(ontem.getUTCDate() - 1)
  if (dia === ontem.toISOString().slice(0, 10)) return 'Ontem'
  const [a, m, d] = dia.split('-')
  return `${d}/${m}/${a}`
}
