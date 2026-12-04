import { supabase, verificar } from '@/lib/supabase'
import type { CorEtiqueta, EtapaTarefa, Prioridade, SituacaoProjeto, TipoEvento, TipoProjeto } from './regras'

export interface Projeto {
  id: string
  client_id: string | null
  name: string
  kind: TipoProjeto
  status: SituacaoProjeto
  start_date: string | null
  due_date: string | null
  budget: number
  manager_id: string | null
  description: string
  scope: string
  template_id: string | null
  completed_at: string | null
  created_at: string
  tarefas: { stage: EtapaTarefa; due_date: string | null }[]
}
export type DadosProjeto = Pick<Projeto, 'client_id' | 'name' | 'kind' | 'status' | 'start_date' | 'due_date' | 'budget' | 'manager_id' | 'description' | 'scope'>

export interface Tarefa {
  id: string
  project_id: string | null
  title: string
  description: string
  owner_id: string | null
  due_date: string | null
  priority: Prioridade
  stage: EtapaTarefa
  start_date: string | null
  phase_id: string | null
  column_id: string | null
  cover_color: CorEtiqueta | null
  department_id: string | null
  rework_count: number
  position: number
  completed_at: string | null
  created_at: string
  checklist: { id: string; done: boolean }[]
  etiquetas: { label_id: string }[]
}
export type DadosTarefa = Pick<Tarefa, 'project_id' | 'title' | 'description' | 'owner_id' | 'due_date' | 'priority' | 'stage' | 'start_date' | 'phase_id' | 'cover_color' | 'department_id'>

export interface Etiqueta {
  id: string
  name: string
  color: CorEtiqueta
}
export interface Fase {
  id: string
  project_id: string
  name: string
  position: number
  start_date: string | null
  due_date: string | null
}
export interface Coluna {
  id: string
  project_id: string
  name: string
  stage: EtapaTarefa
  position: number
  wip_limit: number | null
}
export interface Modelo {
  id: string
  name: string
  kind: TipoProjeto
  scope: string
  default_budget: number
  active: boolean
  template_phases: { name: string; position: number; offset_days: number; duration_days: number }[]
  template_tasks: { title: string; description: string; position: number; phase_position: number | null; offset_days: number; duration_days: number; priority: Prioridade; checklist: string[] }[]
}

export interface ItemChecklist {
  id: string
  text: string
  done: boolean
  position: number
}

export interface Evento {
  id: string
  title: string
  kind: TipoEvento
  starts_at: string
  ends_at: string
  all_day: boolean
  location: string
  client_id: string | null
  project_id: string | null
  description: string
  created_by: string
  event_attendees: { user_id: string }[]
}
export type DadosEvento = Omit<Evento, 'id' | 'created_by' | 'event_attendees'> & { id?: string }

export const chavesOp = {
  projetos: (org: string) => ['projetos', org] as const,
  tarefas: (org: string) => ['tarefas', org] as const,
  tarefa: (id: string) => ['tarefa', id] as const,
  etiquetas: (org: string) => ['etiquetas', org] as const,
  fases: (projeto: string) => ['fases', projeto] as const,
  colunas: (projeto: string) => ['colunas', projeto] as const,
  modelos: (org: string) => ['modelos-escopo', org] as const,
  eventos: (org: string, mes: string) => ['eventos', org, mes] as const,
  atividadesCrm: (org: string, mes: string) => ['agenda-crm', org, mes] as const,
}

/* ------------------------------------------------------------------ Projetos */

export async function listarProjetos(org: string): Promise<Projeto[]> {
  const r = verificar(
    await supabase
      .from('projects')
      .select('id,client_id,name,kind,status,start_date,due_date,budget,manager_id,description,scope,template_id,completed_at,created_at,tarefas:tasks(stage,due_date)')
      .eq('organization_id', org)
      .order('created_at', { ascending: false }),
  ) as unknown as Projeto[]
  return (r ?? []).map((p) => ({ ...p, budget: Number(p.budget), tarefas: p.tarefas ?? [] }))
}

export async function salvarProjeto(org: string, dados: DadosProjeto, id?: string): Promise<string> {
  if (id) {
    const r = verificar(await supabase.from('projects').update(dados).eq('id', id).select('id'))
    if (!r?.length) throw new Error('Você não tem permissão para alterar projetos.')
    return id
  }
  return (verificar(await supabase.from('projects').insert({ ...dados, organization_id: org }).select('id').single()) as { id: string }).id
}

export async function excluirProjeto(id: string) {
  const r = verificar(await supabase.from('projects').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Somente administradores excluem projetos.')
}

/* ------------------------------------------------------------------ Tarefas */

export async function listarTarefas(org: string): Promise<Tarefa[]> {
  const r = verificar(
    await supabase
      .from('tasks')
      .select('id,project_id,title,description,owner_id,due_date,priority,stage,start_date,phase_id,column_id,cover_color,department_id,rework_count,position,completed_at,created_at,checklist:task_checklist_items(id,done),etiquetas:task_label_links(label_id)')
      .eq('organization_id', org)
      .order('created_at'),
  ) as unknown as Tarefa[]
  return (r ?? []).map((t) => ({ ...t, checklist: t.checklist ?? [], etiquetas: t.etiquetas ?? [] }))
}

export async function detalheTarefa(id: string) {
  const [itens, historico] = await Promise.all([
    supabase.from('task_checklist_items').select('id,text,done,position').eq('task_id', id).order('position').order('created_at'),
    supabase.from('task_history').select('id,actor_name,text,created_at').eq('task_id', id).order('id', { ascending: false }).limit(50),
  ])
  return {
    itens: (verificar(itens) ?? []) as ItemChecklist[],
    historico: (verificar(historico) ?? []) as { id: number; actor_name: string; text: string; created_at: string }[],
  }
}

/** Cria a tarefa (com itens de checklist iniciais) ou atualiza os dados. */
export async function salvarTarefa(org: string, dados: DadosTarefa, id?: string, checklistInicial: string[] = []): Promise<string> {
  if (id) {
    const r = verificar(await supabase.from('tasks').update(dados).eq('id', id).select('id'))
    if (!r?.length) throw new Error('Você não tem permissão para alterar esta tarefa.')
    return id
  }
  const nova = verificar(await supabase.from('tasks').insert({ ...dados, organization_id: org }).select('id').single()) as { id: string }
  if (checklistInicial.length)
    verificar(await supabase.from('task_checklist_items').insert(checklistInicial.map((text, position) => ({ organization_id: org, task_id: nova.id, text, position }))))
  return nova.id
}

export async function mudarEtapa(id: string, stage: EtapaTarefa) {
  const r = verificar(await supabase.from('tasks').update({ stage }).eq('id', id).select('id'))
  if (!r?.length) throw new Error('Só editores ou o responsável mudam a etapa desta tarefa.')
}

export async function excluirTarefa(id: string) {
  const r = verificar(await supabase.from('tasks').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Somente editores excluem tarefas.')
}

export async function adicionarItem(org: string, tarefa: string, text: string, position: number) {
  verificar(await supabase.from('task_checklist_items').insert({ organization_id: org, task_id: tarefa, text, position }))
}
export async function marcarItem(id: string, done: boolean) {
  const r = verificar(await supabase.from('task_checklist_items').update({ done }).eq('id', id).select('id'))
  if (!r?.length) throw new Error('Só editores ou o responsável marcam o checklist.')
}
export async function removerItem(id: string) {
  verificar(await supabase.from('task_checklist_items').delete().eq('id', id))
}

/* ------------------------------------------------------------------ Etiquetas, refação, quadro, fases e modelos */

export async function listarEtiquetas(org: string): Promise<Etiqueta[]> {
  return (verificar(await supabase.from('task_labels').select('id,name,color').eq('organization_id', org).order('name')) ?? []) as Etiqueta[]
}
export async function salvarEtiqueta(org: string, dados: { name: string; color: CorEtiqueta }, id?: string): Promise<string> {
  if (id) {
    verificar(await supabase.from('task_labels').update({ name: dados.name.trim(), color: dados.color }).eq('id', id))
    return id
  }
  return (verificar(await supabase.from('task_labels').insert({ organization_id: org, name: dados.name.trim(), color: dados.color }).select('id').single()) as { id: string }).id
}
export async function excluirEtiqueta(id: string) {
  verificar(await supabase.from('task_labels').delete().eq('id', id))
}
/** Deixa a tarefa exatamente com estas etiquetas. */
export async function definirEtiquetas(org: string, tarefa: string, atuais: string[], novas: string[]) {
  const sair = atuais.filter((x) => !novas.includes(x))
  const entrar = novas.filter((x) => !atuais.includes(x))
  if (sair.length) verificar(await supabase.from('task_label_links').delete().eq('task_id', tarefa).in('label_id', sair))
  if (entrar.length) verificar(await supabase.from('task_label_links').insert(entrar.map((label_id) => ({ organization_id: org, task_id: tarefa, label_id }))))
}
export async function pedirRefacao(tarefa: string, motivo: string) {
  return verificar(await supabase.rpc('request_rework', { _task: tarefa, _reason: motivo })) as number
}

export async function listarFases(projeto: string): Promise<Fase[]> {
  return (verificar(await supabase.from('project_phases').select('id,project_id,name,position,start_date,due_date').eq('project_id', projeto).order('position').order('created_at')) ?? []) as Fase[]
}
export async function salvarFase(org: string, projeto: string, dados: Pick<Fase, 'name' | 'position' | 'start_date' | 'due_date'>, id?: string) {
  if (id) verificar(await supabase.from('project_phases').update({ ...dados, name: dados.name.trim() }).eq('id', id))
  else verificar(await supabase.from('project_phases').insert({ ...dados, name: dados.name.trim(), organization_id: org, project_id: projeto }))
}
export async function excluirFase(id: string) {
  verificar(await supabase.from('project_phases').delete().eq('id', id))
}

export async function listarColunas(projeto: string): Promise<Coluna[]> {
  return (verificar(await supabase.from('task_columns').select('id,project_id,name,stage,position,wip_limit').eq('project_id', projeto).order('position').order('created_at')) ?? []) as Coluna[]
}
export async function iniciarQuadro(projeto: string) {
  verificar(await supabase.rpc('init_project_board', { _project: projeto }))
}
export async function salvarColuna(org: string, projeto: string, dados: Pick<Coluna, 'name' | 'stage' | 'position' | 'wip_limit'>, id?: string) {
  if (id) verificar(await supabase.from('task_columns').update({ ...dados, name: dados.name.trim() }).eq('id', id))
  else verificar(await supabase.from('task_columns').insert({ ...dados, name: dados.name.trim(), organization_id: org, project_id: projeto }))
}
export async function excluirColuna(id: string) {
  verificar(await supabase.from('task_columns').delete().eq('id', id))
}
/** Move o cartão para a coluna (a etapa acompanha a coluna) e posição. */
export async function moverCartao(tarefa: string, coluna: string, posicao: number) {
  const r = verificar(await supabase.from('tasks').update({ column_id: coluna, position: posicao }).eq('id', tarefa).select('id'))
  if (!r?.length) throw new Error('Só editores ou o responsável movem esta tarefa.')
}

export async function listarModelos(org: string): Promise<Modelo[]> {
  const r = verificar(
    await supabase.from('service_templates')
      .select('id,name,kind,scope,default_budget,active,template_phases(name,position,offset_days,duration_days),template_tasks(title,description,position,phase_position,offset_days,duration_days,priority,checklist)')
      .eq('organization_id', org).order('name'),
  ) as unknown as Modelo[]
  return (r ?? []).map((m) => ({
    ...m,
    default_budget: Number(m.default_budget),
    template_phases: [...(m.template_phases ?? [])].sort((a, b) => a.position - b.position),
    template_tasks: [...(m.template_tasks ?? [])].sort((a, b) => a.position - b.position),
  }))
}
export async function salvarModelo(org: string, m: Omit<Modelo, 'id'> & { id?: string }) {
  const { template_phases, template_tasks, ...dados } = m
  return verificar(await supabase.rpc('save_service_template', { _org: org, _template: dados, _phases: template_phases, _tasks: template_tasks })) as string
}
export async function excluirModelo(id: string) {
  verificar(await supabase.from('service_templates').delete().eq('id', id))
}
export async function aplicarModelo(projeto: string, modelo: string, inicio: string) {
  return verificar(await supabase.rpc('apply_service_template', { _project: projeto, _template: modelo, _start: inicio })) as number
}

/* ------------------------------------------------------------------ Convidados (freelancers) por projeto */

export async function listarConvidadosProjeto(projeto: string) {
  return ((verificar(await supabase.from('project_guests').select('user_id').eq('project_id', projeto)) ?? []) as { user_id: string }[]).map((x) => x.user_id)
}
export async function liberarConvidado(org: string, projeto: string, usuario: string) {
  verificar(await supabase.from('project_guests').insert({ organization_id: org, project_id: projeto, user_id: usuario }))
}
export async function removerConvidado(projeto: string, usuario: string) {
  verificar(await supabase.from('project_guests').delete().eq('project_id', projeto).eq('user_id', usuario))
}

/* ------------------------------------------------------------------ Agenda */

/** Intervalo amplo (mês ± 1 semana) para cobrir a grade do calendário. */
function janela(mes: string) {
  const [a, m] = mes.split('-').map(Number)
  return { de: new Date(Date.UTC(a, m - 1, -7)).toISOString(), ate: new Date(Date.UTC(a, m, 8)).toISOString() }
}

export async function listarEventos(org: string, mes: string): Promise<Evento[]> {
  const { de, ate } = janela(mes)
  return (verificar(
    await supabase
      .from('events')
      .select('id,title,kind,starts_at,ends_at,all_day,location,client_id,project_id,description,created_by,event_attendees(user_id)')
      .eq('organization_id', org)
      .lt('starts_at', ate)
      .gte('ends_at', de)
      .order('starts_at'),
  ) ?? []) as Evento[]
}

export async function listarAtividadesCrm(org: string, mes: string) {
  const { de, ate } = janela(mes)
  return (verificar(
    await supabase.from('crm_activities').select('id,deal_id,type,description,due_at,done_at').eq('organization_id', org).gte('due_at', de).lt('due_at', ate),
  ) ?? []) as { id: string; deal_id: string; type: string; description: string; due_at: string | null; done_at: string | null }[]
}

export async function salvarEvento(org: string, dados: DadosEvento, participantes: string[]) {
  return verificar(await supabase.rpc('save_event', { _org: org, _event: dados, _attendees: participantes })) as string
}

export async function excluirEvento(id: string) {
  const r = verificar(await supabase.from('events').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Só quem criou o evento ou um editor pode excluí-lo.')
}
