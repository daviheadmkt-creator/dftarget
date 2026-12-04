import { supabase, verificar } from '@/lib/supabase'
import type { Campo, Respostas, TipoFormulario } from './regras'

export interface Formulario {
  id: string
  name: string
  kind: TipoFormulario
  description: string
  fields: Campo[]
  thank_you: string
  creates_task: boolean
  task_project_id: string | null
  task_owner_id: string | null
  task_due_days: number | null
  active: boolean
  created_at: string
}
export type DadosFormulario = Omit<Formulario, 'id' | 'created_at'>
export interface LinkFormulario {
  id: string
  form_id: string
  client_id: string | null
  label: string
  expires_at: string | null
  max_submissions: number | null
  submissions: number
  revoked_at: string | null
  created_at: string
}
export interface Demanda {
  id: string
  form_id: string
  client_id: string | null
  answers: Respostas
  form_snapshot: Campo[]
  submitter_name: string
  submitter_email: string
  status: 'nova' | 'em_analise' | 'convertida' | 'arquivada'
  task_id: string | null
  assigned_to: string | null
  internal_notes: string
  created_at: string
}
export interface FormularioPublico {
  nome: string
  tipo: TipoFormulario
  descricao: string
  campos: Campo[]
  agencia: string
  cliente: string | null
}

export const chavesBr = {
  formularios: (org: string) => ['formularios', org] as const,
  links: (org: string) => ['formularios-links', org] as const,
  demandas: (org: string) => ['demandas', org] as const,
}

export async function listarFormularios(org: string): Promise<Formulario[]> {
  return (verificar(await supabase.from('forms').select('id,name,kind,description,fields,thank_you,creates_task,task_project_id,task_owner_id,task_due_days,active,created_at').eq('organization_id', org).order('name')) ?? []) as Formulario[]
}
export async function salvarFormulario(org: string, d: DadosFormulario, id?: string): Promise<string> {
  if (id) {
    verificar(await supabase.from('forms').update(d).eq('id', id))
    return id
  }
  return (verificar(await supabase.from('forms').insert({ ...d, organization_id: org }).select('id').single()) as { id: string }).id
}
export async function excluirFormulario(id: string) {
  const r = verificar(await supabase.from('forms').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Formulário com respostas não pode ser excluído: desative-o.')
}
export async function listarLinks(org: string): Promise<LinkFormulario[]> {
  return (verificar(await supabase.from('form_links').select('id,form_id,client_id,label,expires_at,max_submissions,submissions,revoked_at,created_at').eq('organization_id', org).order('created_at', { ascending: false })) ?? []) as LinkFormulario[]
}
export async function criarLink(form: string, cliente: string | null, rotulo: string, dias: number | null, max: number | null) {
  return verificar(await supabase.rpc('form_create_link', { _form: form, _client: cliente, _label: rotulo, _days: dias, _max: max })) as { id: string; token: string }
}
export async function revogarLink(id: string) {
  verificar(await supabase.from('form_links').update({ revoked_at: new Date().toISOString() }).eq('id', id))
}
export async function listarDemandas(org: string): Promise<Demanda[]> {
  return (verificar(await supabase.from('form_submissions').select('id,form_id,client_id,answers,form_snapshot,submitter_name,submitter_email,status,task_id,assigned_to,internal_notes,created_at').eq('organization_id', org).order('created_at', { ascending: false }).limit(500)) ?? []) as Demanda[]
}
export async function atualizarDemanda(id: string, d: Partial<Pick<Demanda, 'status' | 'assigned_to' | 'internal_notes'>>) {
  verificar(await supabase.from('form_submissions').update(d).eq('id', id))
}
export async function demandaParaTarefa(id: string, projeto: string | null, dono: string | null, prazo: string | null, titulo: string) {
  return verificar(await supabase.rpc('submission_create_task', { _sub: id, _project: projeto, _owner: dono, _due: prazo, _title: titulo })) as string
}

/* ------------------------------------------------------------------ Público */

export async function abrirFormulario(token: string): Promise<FormularioPublico | null> {
  return verificar(await supabase.rpc('form_open', { _token: token })) as FormularioPublico | null
}
export async function enviarFormulario(token: string, respostas: Respostas, nome: string, email: string) {
  return (verificar(await supabase.rpc('form_submit', { _token: token, _answers: respostas, _name: nome, _email: email })) as { mensagem: string }).mensagem
}
