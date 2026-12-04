/** Regras do Timesheet (puras, testadas em regras.test.ts). */

/** 135 → "2h15"; 45 → "45min"; 0 → "0h". */
export function horas(min: number) {
  const m = Math.max(0, Math.round(min))
  const h = Math.floor(m / 60)
  const r = m % 60
  if (!h) return r ? `${r}min` : '0h'
  return r ? `${h}h${String(r).padStart(2, '0')}` : `${h}h`
}

/** Cronômetro "1:02:03" a partir de segundos. */
export function relogio(seg: number) {
  const s = Math.max(0, Math.floor(seg))
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`
}

export const utilizacao = (minutos: number, capacidade: number) => (capacidade > 0 ? Math.round((minutos / capacidade) * 100) : null)

/** Faixa de cor da utilização: abaixo de 60% ociosa, até 100% saudável, acima sobrecarregada. */
export const faixaUtilizacao = (pct: number | null): 'ociosa' | 'saudavel' | 'sobrecarga' | null =>
  pct === null ? null : pct < 60 ? 'ociosa' : pct <= 100 ? 'saudavel' : 'sobrecarga'

/** Segunda a domingo da semana que contém o dia (AAAA-MM-DD). */
export function semana(dia: string) {
  const d = new Date(`${dia}T12:00:00Z`)
  const dow = (d.getUTCDay() + 6) % 7 // 0 = segunda
  const ini = new Date(d.getTime() - dow * 864e5)
  return Array.from({ length: 7 }, (_, i) => new Date(ini.getTime() + i * 864e5).toISOString().slice(0, 10))
}

/** Data + hora locais de São Paulo (UTC−3) → ISO. */
export const localParaIso = (dia: string, hora: string) => new Date(`${dia}T${hora}:00-03:00`).toISOString()

/** ISO → { dia, hora } em São Paulo. */
export function isoParaLocal(iso: string) {
  const d = new Date(new Date(iso).getTime() - 3 * 3600e3).toISOString()
  return { dia: d.slice(0, 10), hora: d.slice(11, 16) }
}

/** Valida o lançamento manual; devolve a mensagem de erro ou null. */
export function validarIntervalo(dia: string, inicio: string, fim: string, agora = new Date()) {
  if (!dia || !inicio || !fim) return 'Informe o dia e os horários.'
  const a = new Date(localParaIso(dia, inicio)), b = new Date(localParaIso(dia, fim))
  if (b <= a) return 'O fim precisa ser depois do início (para virar a noite, lance dois registros).'
  if (b.getTime() > agora.getTime() + 60_000) return 'Não registre horas no futuro.'
  return null
}

/** Soma por dia (para a semana). */
export function porDia<T extends { started_at: string; minutes: number }>(rs: T[]) {
  const m = new Map<string, number>()
  for (const r of rs) {
    const d = isoParaLocal(r.started_at).dia
    m.set(d, (m.get(d) ?? 0) + r.minutes)
  }
  return m
}

/** Margem do projeto: receita − (custo das horas + despesas). Percentual sobre a receita (ou orçamento). */
export function margem(p: { receita: number | null; custo_total: number | null; despesa: number | null; orcamento: number | null }) {
  if (p.receita === null || p.custo_total === null) return null
  const base = p.receita > 0 ? p.receita : p.orcamento ?? 0
  const resultado = base - p.custo_total - (p.despesa ?? 0)
  return { base, resultado, pct: base > 0 ? Math.round((resultado / base) * 1000) / 10 : null, previsto: p.receita === 0 }
}

/** Projeto em risco: o tempo decorrido passou do progresso das tarefas em mais de 20 pontos. */
export const emRisco = (p: { progresso: number; tempo_decorrido: number | null }) => p.tempo_decorrido !== null && p.tempo_decorrido - p.progresso > 20
