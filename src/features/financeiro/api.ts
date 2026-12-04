import { supabase, verificar } from '@/lib/supabase'
import type { TipoConta, TipoContrato, TipoLancamento } from './regras'

export interface Conta {
  id: string
  name: string
  kind: TipoConta
  opening_balance: number
  active: boolean
}
export type DadosConta = Pick<Conta, 'name' | 'kind' | 'opening_balance' | 'active'>

export interface Lancamento {
  id: string
  kind: TipoLancamento
  description: string
  client_id: string | null
  party: string
  category: string
  amount: number
  due_date: string
  paid_date: string | null
  paid_amount: number | null
  account_id: string
  project_id: string | null
  contract_id: string | null
  notes: string
  created_at: string
  asaas_payment_id?: string | null
  asaas_url?: string | null
  asaas_status?: string | null
}
export type DadosLancamento = Pick<Lancamento, 'kind' | 'description' | 'client_id' | 'party' | 'category' | 'amount' | 'due_date' | 'paid_date' | 'paid_amount' | 'account_id' | 'project_id' | 'notes'>

export interface Contrato {
  id: string
  client_id: string
  title: string
  kind: TipoContrato
  amount: number
  start_date: string
  end_date: string | null
  account_id: string
  category: string
  notes: string
  cancelled_at: string | null
  cancel_reason: string | null
  created_at: string
  terms: string
  signed_at: string | null
}
export type DadosContrato = Pick<Contrato, 'client_id' | 'title' | 'kind' | 'amount' | 'start_date' | 'end_date' | 'account_id' | 'category' | 'notes' | 'terms'>

export interface RegistroHistorico {
  id: number
  actor_name: string
  text: string
  created_at: string
}

export const chavesFin = {
  contas: (org: string) => ['fin', 'contas', org] as const,
  saldos: (org: string, ate: string | null) => ['fin', 'saldos', org, ate] as const,
  mes: (org: string, mes: string) => ['fin', 'lancamentos', org, mes] as const,
  emAberto: (org: string) => ['fin', 'em-aberto', org] as const,
  contratos: (org: string) => ['fin', 'contratos', org] as const,
  cobrancas: (contrato: string) => ['fin', 'cobrancas', contrato] as const,
  historico: (id: string) => ['fin', 'historico', id] as const,
}
/** Tudo que depende de lançamentos (para invalidar de uma vez). */
export const RAIZ_FIN = ['fin'] as const

const CAMPOS = 'id,kind,description,client_id,party,category,amount,due_date,paid_date,paid_amount,account_id,project_id,contract_id,notes,created_at,asaas_payment_id,asaas_url,asaas_status'
const normalizar = (l: Lancamento): Lancamento => ({ ...l, amount: Number(l.amount), paid_amount: l.paid_amount === null ? null : Number(l.paid_amount) })

const fimDoMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number)
  return `${mes}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}`
}

/* ------------------------------------------------------------------ Contas */

export async function listarContas(org: string): Promise<Conta[]> {
  const r = verificar(await supabase.from('finance_accounts').select('id,name,kind,opening_balance,active').eq('organization_id', org).order('created_at')) as Conta[]
  return (r ?? []).map((c) => ({ ...c, opening_balance: Number(c.opening_balance) }))
}

/** Saldo por conta; com `ate`, considera só as baixas até essa data. */
export async function saldos(org: string, ate: string | null): Promise<Record<string, number>> {
  const r = verificar(await supabase.rpc('account_balances', { _org: org, _until: ate })) as { account_id: string; balance: number }[]
  return Object.fromEntries((r ?? []).map((x) => [x.account_id, Number(x.balance)]))
}

export async function salvarConta(org: string, dados: DadosConta, id?: string) {
  const payload = { ...dados, name: dados.name.trim() }
  if (id) verificar(await supabase.from('finance_accounts').update(payload).eq('id', id))
  else verificar(await supabase.from('finance_accounts').insert({ ...payload, organization_id: org }))
}

export async function excluirConta(id: string) {
  verificar(await supabase.from('finance_accounts').delete().eq('id', id))
}

/* ------------------------------------------------------------------ Lançamentos */

/** Lançamentos que caem no mês pelo vencimento ou pela baixa. */
export async function listarDoMes(org: string, mes: string): Promise<Lancamento[]> {
  const ini = `${mes}-01`, fim = fimDoMes(mes)
  const r = verificar(
    await supabase
      .from('finance_entries')
      .select(CAMPOS)
      .eq('organization_id', org)
      .or(`and(due_date.gte.${ini},due_date.lte.${fim}),and(paid_date.gte.${ini},paid_date.lte.${fim})`)
      .order('due_date'),
  ) as Lancamento[]
  return (r ?? []).map(normalizar)
}

/** Tudo que está em aberto (para vencidos e totais a receber/pagar). */
export async function listarEmAberto(org: string): Promise<Lancamento[]> {
  const r = verificar(await supabase.from('finance_entries').select(CAMPOS).eq('organization_id', org).is('paid_date', null).order('due_date')) as Lancamento[]
  return (r ?? []).map(normalizar)
}

export async function criarLancamento(org: string, dados: DadosLancamento, parcelas: number) {
  verificar(await supabase.rpc('create_entries', { _org: org, _entry: dados, _installments: parcelas }))
}

export async function atualizarLancamento(id: string, dados: Partial<DadosLancamento>) {
  verificar(await supabase.from('finance_entries').update(dados).eq('id', id))
}

export const darBaixa = (id: string, data: string, valor: number, conta: string) =>
  atualizarLancamento(id, { paid_date: data, paid_amount: valor, account_id: conta })

export const estornarBaixa = (id: string) => atualizarLancamento(id, { paid_date: null, paid_amount: null })

export async function excluirLancamento(id: string) {
  const r = verificar(await supabase.from('finance_entries').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Este lançamento não pode ser excluído (liquidado ou gerado por contrato).')
}

export async function historico(id: string): Promise<RegistroHistorico[]> {
  return (verificar(await supabase.from('finance_history').select('id,actor_name,text,created_at').eq('entity_id', id).order('id', { ascending: false }).limit(50)) ??
    []) as RegistroHistorico[]
}

/* ------------------------------------------------------------------ Contratos */

/** Gera as cobranças mensais que faltam (funciona mesmo sem o agendador do servidor). */
export async function sincronizarContratos(org: string): Promise<number> {
  return Number(verificar(await supabase.rpc('sync_contracts', { _org: org })) ?? 0)
}

export async function listarContratos(org: string): Promise<Contrato[]> {
  const r = verificar(
    await supabase
      .from('contracts')
      .select('id,client_id,title,kind,amount,start_date,end_date,account_id,category,notes,cancelled_at,cancel_reason,created_at,terms,signed_at')
      .eq('organization_id', org)
      .order('created_at', { ascending: false }),
  ) as Contrato[]
  return (r ?? []).map((c) => ({ ...c, amount: Number(c.amount) }))
}

export async function cobrancasDoContrato(id: string): Promise<Lancamento[]> {
  const r = verificar(await supabase.from('finance_entries').select(CAMPOS).eq('contract_id', id).order('due_date', { ascending: false })) as Lancamento[]
  return (r ?? []).map(normalizar)
}

export async function salvarContrato(org: string, dados: DadosContrato, id?: string) {
  if (id) {
    const { title, amount, end_date, account_id, category, notes, terms } = dados
    verificar(await supabase.from('contracts').update({ title, amount, end_date, account_id, category, notes, terms }).eq('id', id))
  } else verificar(await supabase.from('contracts').insert({ ...dados, organization_id: org }))
}

export async function cancelarContrato(id: string, motivo: string, removerVencidas: boolean): Promise<number> {
  return Number(verificar(await supabase.rpc('cancel_contract', { _contract: id, _reason: motivo, _remove_overdue: removerVencidas })) ?? 0)
}
