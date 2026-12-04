import { modoVisualizacao, supabase, verificar } from '@/lib/supabase'

export interface Registro {
  id: string
  user_id: string
  task_id: string | null
  project_id: string | null
  client_id: string | null
  started_at: string
  ended_at: string | null
  minutes: number
  note: string
  billable: boolean
}
export type DadosRegistro = Pick<Registro, 'task_id' | 'project_id' | 'started_at' | 'ended_at' | 'note' | 'billable'>

export interface RelatorioProdutividade {
  de: string
  ate: string
  financeiro: boolean
  dias_uteis: number
  pessoas: { user_id: string; minutos: number; faturaveis: number; capacidade: number; concluidas: number; no_prazo: number; atrasadas: number; abertas: number; refacoes: number; custo: number | null }[]
  projetos: { project_id: string; nome: string; client_id: string | null; status: string; minutos: number; minutos_total: number; progresso: number; tempo_decorrido: number | null; orcamento: number | null; custo: number | null; custo_total: number | null; receita: number | null; despesa: number | null }[]
  clientes: { client_id: string; nome: string; minutos: number; custo: number | null; receita: number | null }[]
  sem_projeto_minutos: number
  gargalos: {
    paradas_revisao: { id: string; titulo: string; owner_id: string | null; dias: number }[]
    atrasadas_por_etapa: Record<string, number>
    sem_responsavel: number
    colunas_estouradas: { coluna: string; projeto: string; limite: number; cartoes: number }[]
  }
}

export const chavesTs = {
  aberto: (org: string) => ['ts-aberto', org] as const,
  registros: (org: string, de: string, ate: string) => ['ts-registros', org, de, ate] as const,
  tarefa: (id: string) => ['ts-tarefa', id] as const,
  relatorio: (org: string, de: string, ate: string) => ['ts-relatorio', org, de, ate] as const,
  capacidade: (org: string) => ['ts-capacidade', org] as const,
  custos: (org: string) => ['ts-custos', org] as const,
}
export const RAIZ_TS = ['ts-registros'] as const

const CAMPOS = 'id,user_id,task_id,project_id,client_id,started_at,ended_at,minutes,note,billable'

export async function registroAberto(org: string, usuario: string): Promise<Registro | null> {
  if (modoVisualizacao) return null
  const r = verificar(await supabase.from('time_entries').select(CAMPOS).eq('organization_id', org).eq('user_id', usuario).is('ended_at', null).maybeSingle())
  return (r as Registro | null) ?? null
}

/** Registros que começam no intervalo (dias locais inclusivos). */
export async function listarRegistros(org: string, de: string, ate: string): Promise<Registro[]> {
  const ini = new Date(`${de}T00:00:00-03:00`).toISOString()
  const fim = new Date(new Date(`${ate}T00:00:00-03:00`).getTime() + 864e5).toISOString()
  return (verificar(await supabase.from('time_entries').select(CAMPOS).eq('organization_id', org).gte('started_at', ini).lt('started_at', fim).order('started_at', { ascending: false }).limit(2000)) ?? []) as Registro[]
}

export async function minutosDaTarefa(tarefa: string): Promise<number> {
  const r = (verificar(await supabase.from('time_entries').select('minutes').eq('task_id', tarefa)) ?? []) as { minutes: number }[]
  return r.reduce((s, x) => s + x.minutes, 0)
}

export async function iniciarCronometro(org: string, tarefa: string | null, projeto: string | null, nota = '') {
  return verificar(await supabase.rpc('timer_start', { _org: org, _task: tarefa, _project: projeto, _note: nota })) as string
}
export async function pararCronometro(org: string) {
  return Number(verificar(await supabase.rpc('timer_stop', { _org: org })) ?? 0)
}

export async function salvarRegistro(org: string, d: DadosRegistro, id?: string, usuario?: string) {
  if (id) verificar(await supabase.from('time_entries').update(d).eq('id', id))
  else verificar(await supabase.from('time_entries').insert({ ...d, organization_id: org, ...(usuario ? { user_id: usuario } : {}) }))
}
export async function excluirRegistro(id: string) {
  const r = verificar(await supabase.from('time_entries').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Você só pode excluir os próprios registros.')
}

export async function relatorioProdutividade(org: string, de: string, ate: string): Promise<RelatorioProdutividade | null> {
  if (modoVisualizacao) return null
  return verificar(await supabase.rpc('productivity_report', { _org: org, _from: de, _to: ate })) as RelatorioProdutividade
}

export async function listarCapacidades(org: string) {
  return (verificar(await supabase.from('member_capacity').select('user_id,weekly_minutes').eq('organization_id', org)) ?? []) as { user_id: string; weekly_minutes: number }[]
}
export async function salvarCapacidade(org: string, usuario: string, minutos: number) {
  verificar(await supabase.from('member_capacity').upsert({ organization_id: org, user_id: usuario, weekly_minutes: minutos }, { onConflict: 'organization_id,user_id' }))
}
export async function listarCustos(org: string) {
  return ((verificar(await supabase.from('member_costs').select('user_id,hourly_cost').eq('organization_id', org)) ?? []) as { user_id: string; hourly_cost: number }[]).map((c) => ({ ...c, hourly_cost: Number(c.hourly_cost) }))
}
export async function salvarCusto(org: string, usuario: string, centavos: number) {
  verificar(await supabase.from('member_costs').upsert({ organization_id: org, user_id: usuario, hourly_cost: centavos, updated_at: new Date().toISOString() }, { onConflict: 'organization_id,user_id' }))
}
