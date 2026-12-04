/** Regras do Financeiro e dos Contratos (puras, testadas em regras.test.ts). Valores em centavos. */

export type TipoLancamento = 'receita' | 'despesa'
export type Situacao = 'liquidado' | 'vencido' | 'pendente'
export type TipoConta = 'corrente' | 'poupanca' | 'caixa' | 'investimento' | 'cartao' | 'outro'
export type TipoContrato = 'mensal' | 'pontual'

export const CATEGORIAS: Record<TipoLancamento, string[]> = {
  receita: ['Honorários de agência', 'Gestão de tráfego', 'Desenvolvimento web', 'Design e criação', 'Produção de vídeo', 'Consultoria', 'Repasse de mídia', 'Outros'],
  despesa: [
    'Equipe e freelancers', 'Pró-labore', 'Ferramentas e assinaturas', 'Mídia paga (repasse)', 'Impostos', 'Estrutura (aluguel, energia, internet)',
    'Taxas bancárias', 'Marketing próprio', 'Outros',
  ],
}

export const TIPOS_CONTA: { id: TipoConta; nome: string }[] = [
  { id: 'corrente', nome: 'Conta corrente' },
  { id: 'poupanca', nome: 'Poupança' },
  { id: 'caixa', nome: 'Caixa (dinheiro)' },
  { id: 'investimento', nome: 'Investimento' },
  { id: 'cartao', nome: 'Cartão' },
  { id: 'outro', nome: 'Outra' },
]

export const SITUACOES: Record<Situacao, { nome: string; variante: 'success' | 'danger' | 'neutral' }> = {
  liquidado: { nome: 'Liquidado', variante: 'success' },
  vencido: { nome: 'Vencido', variante: 'danger' },
  pendente: { nome: 'Pendente', variante: 'neutral' },
}

export interface LancamentoBase {
  kind: TipoLancamento
  amount: number
  due_date: string
  paid_date: string | null
  paid_amount: number | null
  category: string
}

export const situacao = (l: Pick<LancamentoBase, 'due_date' | 'paid_date'>, hoje: string): Situacao =>
  l.paid_date ? 'liquidado' : l.due_date < hoje ? 'vencido' : 'pendente'

/** Data que posiciona o lançamento no caixa: a da baixa, ou o vencimento se ainda em aberto. */
export const dataCaixa = (l: Pick<LancamentoBase, 'due_date' | 'paid_date'>) => l.paid_date ?? l.due_date

/** Valor efetivo: o pago (com juros/desconto) quando liquidado; o previsto quando em aberto. */
export const valorEfetivo = (l: Pick<LancamentoBase, 'amount' | 'paid_amount' | 'paid_date'>) => (l.paid_date ? l.paid_amount ?? l.amount : l.amount)

export const doMes = <T extends LancamentoBase>(ls: T[], mes: string) => ls.filter((l) => dataCaixa(l).startsWith(mes))

export function totais(ls: LancamentoBase[]) {
  let recebido = 0, pago = 0, aReceber = 0, aPagar = 0
  for (const l of ls) {
    if (l.paid_date) {
      if (l.kind === 'receita') recebido += valorEfetivo(l)
      else pago += valorEfetivo(l)
    } else if (l.kind === 'receita') aReceber += l.amount
    else aPagar += l.amount
  }
  return { recebido, pago, aReceber, aPagar, resultado: recebido - pago, previsto: recebido - pago + aReceber - aPagar }
}

/** Em aberto com vencimento passado (de qualquer mês). */
export function vencidos(ls: LancamentoBase[], hoje: string) {
  const v = ls.filter((l) => situacao(l, hoje) === 'vencido')
  return {
    quantidade: v.length,
    receber: v.filter((l) => l.kind === 'receita').reduce((s, l) => s + l.amount, 0),
    pagar: v.filter((l) => l.kind === 'despesa').reduce((s, l) => s + l.amount, 0),
  }
}

export interface DiaFluxo {
  dia: string
  entradas: number
  saidas: number
  /** saldo acumulado só com o que já foi liquidado */
  realizado: number
  /** saldo acumulado contando também o que está em aberto */
  previsto: number
}

/** Fluxo de caixa diário do mês, partindo do saldo das contas no fim do mês anterior. */
export function fluxoCaixa(ls: LancamentoBase[], mes: string, saldoInicial: number): DiaFluxo[] {
  const [a, m] = mes.split('-').map(Number)
  const dias = new Date(Date.UTC(a, m, 0)).getUTCDate()
  let realizado = saldoInicial
  let previsto = saldoInicial
  const porDia = new Map<string, LancamentoBase[]>()
  for (const l of ls) {
    const d = dataCaixa(l)
    if (d.startsWith(mes)) porDia.set(d, [...(porDia.get(d) ?? []), l])
  }
  return Array.from({ length: dias }, (_, i) => {
    const dia = `${mes}-${String(i + 1).padStart(2, '0')}`
    let entradas = 0, saidas = 0
    for (const l of porDia.get(dia) ?? []) {
      const v = valorEfetivo(l)
      const sinal = l.kind === 'receita' ? 1 : -1
      if (sinal > 0) entradas += v
      else saidas += v
      previsto += sinal * v
      if (l.paid_date) realizado += sinal * v
    }
    return { dia, entradas, saidas, realizado, previsto }
  })
}

export function porCategoria(ls: LancamentoBase[], kind: TipoLancamento) {
  const mapa = new Map<string, number>()
  for (const l of ls) if (l.kind === kind) mapa.set(l.category, (mapa.get(l.category) ?? 0) + valorEfetivo(l))
  return [...mapa.entries()].map(([categoria, valor]) => ({ categoria, valor })).sort((x, y) => y.valor - x.valor)
}

/** Célula CSV segura: aspas escapadas e neutraliza fórmulas (=, +, -, @) no Excel. */
export const celulaCsv = (v: string) => `"${(/^[=+\-@\t\r]/.test(v) ? "'" : '') + v.replaceAll('"', '""')}"`
const reais = (c: number) => (c / 100).toFixed(2).replace('.', ',')
const br = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '')

export function csvLancamentos(
  ls: (LancamentoBase & { description: string; party: string; notes: string; account_id: string })[],
  hoje: string,
  nomeConta: (id: string) => string,
) {
  const cab = ['Descrição', 'Tipo', 'Cliente / fornecedor', 'Categoria', 'Valor previsto (R$)', 'Vencimento', 'Situação', 'Data da baixa', 'Valor pago (R$)', 'Conta', 'Observações']
  const linhas = ls.map((l) => [
    l.description, l.kind === 'receita' ? 'Receita' : 'Despesa', l.party, l.category, reais(l.amount), br(l.due_date),
    SITUACOES[situacao(l, hoje)].nome, br(l.paid_date), l.paid_date ? reais(l.paid_amount ?? l.amount) : '', nomeConta(l.account_id), l.notes,
  ])
  return '﻿' + [cab, ...linhas].map((r) => r.map(celulaCsv).join(';')).join('\r\n')
}

/* ------------------------------------------------------------------ Contratos */

/** Vencimento do contrato num mês: o dia do 1º vencimento, limitado ao último dia do mês. */
export function vencimentoNoMes(inicio: string, mes: string) {
  const [a, m] = mes.split('-').map(Number)
  const dia = Math.min(Number(inicio.slice(8, 10)), new Date(Date.UTC(a, m, 0)).getUTCDate())
  return `${mes}-${String(dia).padStart(2, '0')}`
}

const somarMes = (mes: string, n: number) => {
  const [a, m] = mes.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7)
}

/** Cobranças que o banco vai gerar agora (espelha generate_contract_entries: até o mês seguinte ao atual). */
export function cobrancasPrevistas(c: { kind: TipoContrato; start_date: string; end_date: string | null }, hoje: string): string[] {
  const inicio = c.start_date.slice(0, 7)
  if (c.kind === 'pontual') return [c.start_date]
  let ultimo = somarMes(hoje.slice(0, 7), 1)
  if (c.end_date && c.end_date.slice(0, 7) < ultimo) ultimo = c.end_date.slice(0, 7)
  const r: string[] = []
  for (let mes = inicio; mes <= ultimo; mes = somarMes(mes, 1)) r.push(vencimentoNoMes(c.start_date, mes))
  return r
}

export type SituacaoContrato = 'ativo' | 'agendado' | 'encerrado' | 'cancelado'
export const SITUACOES_CONTRATO: Record<SituacaoContrato, { nome: string; variante: 'success' | 'info' | 'neutral' | 'danger' }> = {
  ativo: { nome: 'Ativo', variante: 'success' },
  agendado: { nome: 'Começa em breve', variante: 'info' },
  encerrado: { nome: 'Encerrado', variante: 'neutral' },
  cancelado: { nome: 'Cancelado', variante: 'danger' },
}

export function situacaoContrato(c: { kind: TipoContrato; start_date: string; end_date: string | null; cancelled_at: string | null }, hoje: string): SituacaoContrato {
  if (c.cancelled_at) return 'cancelado'
  if (c.start_date > hoje) return 'agendado'
  if (c.kind === 'pontual') return 'encerrado'
  if (c.end_date && c.end_date < hoje) return 'encerrado'
  return 'ativo'
}

/** Receita mensal recorrente: soma dos contratos mensais ativos ou agendados. */
export const receitaRecorrente = (cs: (Parameters<typeof situacaoContrato>[0] & { amount: number })[], hoje: string) =>
  cs.filter((c) => c.kind === 'mensal' && ['ativo', 'agendado'].includes(situacaoContrato(c, hoje))).reduce((s, c) => s + c.amount, 0)
