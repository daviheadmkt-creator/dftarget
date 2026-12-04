import { supabase, verificar } from '@/lib/supabase'
import type { Canal, Cobranca, Etapa, PassoCadencia, PassoModelo, TipoAtividade } from './regras'

export interface Negocio {
  id: string
  title: string
  company: string
  contact_name: string
  phone: string
  email: string
  service: string
  source: string
  value: number
  billing: Cobranca
  stage: Etapa
  probability: number
  expected_close: string | null
  owner_id: string | null
  client_id: string | null
  cadence_start: string
  description: string
  notes: string
  lost_reason: string
  won_at: string | null
  created_at: string
  qual_budget?: boolean | null
  qual_authority?: boolean | null
  qual_need?: boolean | null
  qual_timing?: boolean | null
  temperature?: 'frio' | 'morno' | 'quente' | null
  diagnostic?: Record<string, string>
  diagnostic_score?: number | null
  diagnostic_at?: string | null
  steps: PassoCadencia[]
  pendentes: number
}

export interface Atividade {
  id: string
  type: TipoAtividade
  description: string
  owner_id: string | null
  due_at: string | null
  done_at: string | null
  created_at: string
}
export interface Comentario {
  id: string
  author_id: string
  body: string
  created_at: string
}
export interface Historico {
  id: number
  actor_name: string
  text: string
  created_at: string
}

export interface Cliente {
  id: string
  origin_deal_id: string | null
  company: string
  document: string
  contact_name: string
  email: string
  phone: string
  service: string
  monthly_fee: number
  active: boolean
  since: string
  notes: string
}

export const chavesCrm = {
  negocios: (org: string) => ['crm', 'negocios', org] as const,
  detalhe: (id: string) => ['crm', 'detalhe', id] as const,
  clientes: (org: string) => ['clientes', org] as const,
}

const CAMPOS_NEGOCIO =
  'id,title,company,contact_name,phone,email,service,source,value,billing,stage,probability,expected_close,owner_id,client_id,cadence_start,description,notes,lost_reason,won_at,created_at,qual_budget,qual_authority,qual_need,qual_timing,temperature,diagnostic,diagnostic_score,diagnostic_at,crm_cadence_steps(id,day,channel,title,done_at),crm_activities(done_at)'

type LinhaNegocio = Omit<Negocio, 'steps' | 'pendentes'> & {
  crm_cadence_steps: PassoCadencia[]
  crm_activities: { done_at: string | null }[]
}

export async function listarNegocios(org: string): Promise<Negocio[]> {
  const linhas = verificar(await supabase.from('crm_deals').select(CAMPOS_NEGOCIO).eq('organization_id', org).order('created_at')) as unknown as LinhaNegocio[]
  return (linhas ?? []).map(({ crm_cadence_steps, crm_activities, ...n }) => ({
    ...n,
    value: Number(n.value),
    steps: [...(crm_cadence_steps ?? [])].sort((a, b) => a.day - b.day),
    pendentes: (crm_activities ?? []).filter((a) => !a.done_at).length,
  }))
}

export async function detalheNegocio(id: string) {
  const [atividades, comentarios, historico] = await Promise.all([
    supabase.from('crm_activities').select('id,type,description,owner_id,due_at,done_at,created_at').eq('deal_id', id).order('due_at', { nullsFirst: false }),
    supabase.from('crm_comments').select('id,author_id,body,created_at').eq('deal_id', id).order('created_at', { ascending: false }),
    supabase.from('crm_deal_history').select('id,actor_name,text,created_at').eq('deal_id', id).order('id', { ascending: false }),
  ])
  return {
    atividades: (verificar(atividades) ?? []) as Atividade[],
    comentarios: (verificar(comentarios) ?? []) as Comentario[],
    historico: (verificar(historico) ?? []) as Historico[],
  }
}

export type DadosNegocio = Pick<
  Negocio,
  'title' | 'company' | 'contact_name' | 'phone' | 'email' | 'service' | 'source' | 'value' | 'billing' | 'stage' | 'probability' | 'expected_close' | 'owner_id' | 'client_id' | 'description' | 'notes' | 'lost_reason'
>

export async function criarNegocio(org: string, dados: DadosNegocio, cadencia: PassoModelo[]): Promise<string> {
  return verificar(await supabase.rpc('create_deal', { _org: org, _deal: dados, _cadence: cadencia })) as string
}

export async function atualizarNegocio(id: string, dados: Partial<DadosNegocio>) {
  const r = verificar(await supabase.from('crm_deals').update(dados).eq('id', id).select('id'))
  if (!r?.length) throw new Error('Você não tem permissão para alterar este negócio.')
}

export async function excluirNegocio(id: string) {
  const r = verificar(await supabase.from('crm_deals').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Somente administradores excluem negócios em aberto (vendas ganhas ficam no histórico).')
}

export async function marcarPasso(id: string, feito: boolean) {
  verificar(await supabase.from('crm_cadence_steps').update({ done_at: feito ? new Date().toISOString() : null }).eq('id', id))
}
export async function adicionarPasso(org: string, deal: string, p: PassoModelo) {
  verificar(await supabase.from('crm_cadence_steps').insert({ organization_id: org, deal_id: deal, ...p }))
}
export async function editarPasso(id: string, title: string) {
  verificar(await supabase.from('crm_cadence_steps').update({ title }).eq('id', id))
}
export async function removerPasso(id: string) {
  verificar(await supabase.from('crm_cadence_steps').delete().eq('id', id))
}
/** Troca a cadência inteira por um modelo e reinicia a contagem a partir de hoje. */
export async function aplicarModelo(org: string, deal: string, passos: PassoModelo[], hoje: string) {
  verificar(await supabase.from('crm_cadence_steps').delete().eq('deal_id', deal).is('done_at', null))
  if (passos.length) verificar(await supabase.from('crm_cadence_steps').insert(passos.map((p) => ({ organization_id: org, deal_id: deal, ...p }))))
  verificar(await supabase.from('crm_deals').update({ cadence_start: hoje }).eq('id', deal))
}

export async function adicionarAtividade(org: string, deal: string, a: { type: TipoAtividade; description: string; owner_id: string | null; due_at: string | null }) {
  verificar(await supabase.from('crm_activities').insert({ organization_id: org, deal_id: deal, ...a }))
}
export async function marcarAtividade(id: string, feita: boolean) {
  verificar(await supabase.from('crm_activities').update({ done_at: feita ? new Date().toISOString() : null }).eq('id', id))
}
export async function excluirAtividade(id: string) {
  verificar(await supabase.from('crm_activities').delete().eq('id', id))
}

export async function comentar(org: string, deal: string, autor: string, body: string) {
  verificar(await supabase.from('crm_comments').insert({ organization_id: org, deal_id: deal, author_id: autor, body }))
}
export async function excluirComentario(id: string) {
  const r = verificar(await supabase.from('crm_comments').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Só o autor ou um administrador apaga o comentário.')
}

/* ------------------------------------------------------------------ Clientes */

export async function listarClientes(org: string): Promise<Cliente[]> {
  const r = verificar(
    await supabase
      .from('clients')
      .select('id,origin_deal_id,company,document,contact_name,email,phone,service,monthly_fee,active,since,notes')
      .eq('organization_id', org)
      .order('company'),
  ) as Cliente[]
  return (r ?? []).map((c) => ({ ...c, monthly_fee: Number(c.monthly_fee) }))
}

export type DadosCliente = Omit<Cliente, 'id' | 'origin_deal_id'>

export async function salvarCliente(org: string, dados: DadosCliente, id?: string) {
  if (id) {
    const r = verificar(await supabase.from('clients').update(dados).eq('id', id).select('id'))
    if (!r?.length) throw new Error('Você não tem permissão para alterar clientes.')
  } else {
    const { active: _a, ...novo } = dados
    verificar(await supabase.from('clients').insert({ ...novo, organization_id: org }))
  }
}

export type { Canal }
