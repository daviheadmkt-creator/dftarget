import { modoVisualizacao, supabase, verificar } from '@/lib/supabase'
import type { SituacaoProposta } from './regras'

export interface Proposta {
  id: string
  number: number
  title: string
  client_id: string | null
  deal_id: string | null
  status: SituacaoProposta
  intro: string
  terms: string
  discount_pct: number
  valid_until: string | null
  first_due_date: string | null
  create_project: boolean
  total_once: number
  total_monthly: number
  sent_at: string | null
  first_viewed_at: string | null
  views: number
  accepted_at: string | null
  accepted_name: string | null
  accepted_document: string | null
  accepted_ip: string | null
  accepted_hash: string | null
  rejected_at: string | null
  rejected_reason: string | null
  owner_id: string | null
  created_at: string
  updated_at: string
}
export type DadosProposta = Pick<Proposta, 'title' | 'client_id' | 'deal_id' | 'intro' | 'terms' | 'discount_pct' | 'valid_until' | 'first_due_date' | 'create_project' | 'owner_id'>
export interface ItemProposta {
  id?: string
  position: number
  description: string
  details: string
  quantity: number
  unit_price: number
  billing: 'pontual' | 'mensal'
  template_id: string | null
}
export interface Meta {
  id: string
  user_id: string | null
  target_value: number
  target_deals: number
  target_leads: number
  valor: number
  ganhos: number
  leads: number
}
export interface DocumentoProposta {
  numero: number
  titulo: string
  introducao: string
  termos: string
  desconto: number
  validade: string | null
  primeiro_vencimento: string | null
  total_pontual: number
  total_mensal: number
  agencia: string
  cliente: string
  contato: string | null
  itens: { descricao: string; detalhes: string; quantidade: number; valor_unitario: number; cobranca: 'pontual' | 'mensal'; total: number }[]
  situacao: 'aberta' | 'expirada' | 'aceita' | 'recusada'
  aceite: { nome: string; em: string } | null
  recusa: { motivo: string; em: string } | null
}

export const chavesProp = {
  lista: (org: string) => ['propostas', org] as const,
  itens: (id: string) => ['proposta-itens', id] as const,
  historico: (id: string) => ['proposta-historico', id] as const,
  metas: (org: string, mes: string) => ['metas', org, mes] as const,
}

const CAMPOS = 'id,number,title,client_id,deal_id,status,intro,terms,discount_pct,valid_until,first_due_date,create_project,total_once,total_monthly,sent_at,first_viewed_at,views,accepted_at,accepted_name,accepted_document,accepted_ip,accepted_hash,rejected_at,rejected_reason,owner_id,created_at,updated_at'
const num = (p: Proposta): Proposta => ({ ...p, discount_pct: Number(p.discount_pct), total_once: Number(p.total_once), total_monthly: Number(p.total_monthly) })

export async function listarPropostas(org: string): Promise<Proposta[]> {
  return ((verificar(await supabase.from('proposals').select(CAMPOS).eq('organization_id', org).order('number', { ascending: false })) ?? []) as Proposta[]).map(num)
}
export async function listarItens(id: string): Promise<ItemProposta[]> {
  return ((verificar(await supabase.from('proposal_items').select('id,position,description,details,quantity,unit_price,billing,template_id').eq('proposal_id', id).order('position')) ?? []) as ItemProposta[])
    .map((i) => ({ ...i, quantity: Number(i.quantity), unit_price: Number(i.unit_price) }))
}
export async function historicoProposta(id: string) {
  return (verificar(await supabase.from('proposal_history').select('id,actor_name,text,created_at').eq('proposal_id', id).order('id', { ascending: false })) ?? []) as { id: number; actor_name: string; text: string; created_at: string }[]
}

/** Salva os dados e substitui os itens (só em rascunho). */
export async function salvarProposta(org: string, dados: DadosProposta, itens: ItemProposta[], id?: string): Promise<string> {
  let pid = id
  if (pid) verificar(await supabase.from('proposals').update(dados).eq('id', pid))
  else pid = (verificar(await supabase.from('proposals').insert({ ...dados, organization_id: org }).select('id').single()) as { id: string }).id
  verificar(await supabase.from('proposal_items').delete().eq('proposal_id', pid))
  if (itens.length)
    verificar(await supabase.from('proposal_items').insert(itens.map(({ id: _i, ...it }, position) => ({ ...it, position, organization_id: org, proposal_id: pid }))))
  return pid!
}
export async function enviarProposta(id: string, dias: number) {
  return (verificar(await supabase.rpc('proposal_send', { _id: id, _valid_days: dias })) as { token: string }).token
}
export async function mudarSituacao(id: string, status: 'rascunho' | 'cancelada') {
  verificar(await supabase.rpc('proposal_set_status', { _id: id, _status: status }))
}
export async function excluirProposta(id: string) {
  const r = verificar(await supabase.from('proposals').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Só rascunhos ou propostas canceladas podem ser excluídos.')
}

/* ------------------------------------------------------------------ Público */

export async function abrirProposta(token: string): Promise<DocumentoProposta | null> {
  return verificar(await supabase.rpc('proposal_open', { _token: token })) as DocumentoProposta | null
}
export async function aceitarProposta(token: string, nome: string, documento: string) {
  verificar(await supabase.rpc('proposal_accept', { _token: token, _name: nome, _document: documento }))
}
export async function recusarProposta(token: string, motivo: string) {
  verificar(await supabase.rpc('proposal_reject', { _token: token, _reason: motivo }))
}

/* ------------------------------------------------------------------ Metas */

export async function progressoMetas(org: string, mes: string): Promise<Meta[]> {
  if (modoVisualizacao) return []
  return ((verificar(await supabase.rpc('sales_goal_progress', { _org: org, _month: `${mes}-01` })) ?? []) as Meta[])
    .map((m) => ({ ...m, target_value: Number(m.target_value), valor: Number(m.valor) }))
}
export async function salvarMeta(org: string, mes: string, d: { user_id: string | null; target_value: number; target_deals: number; target_leads: number }, id?: string) {
  if (id) verificar(await supabase.from('sales_goals').update({ target_value: d.target_value, target_deals: d.target_deals, target_leads: d.target_leads }).eq('id', id))
  else verificar(await supabase.from('sales_goals').insert({ ...d, organization_id: org, month: `${mes}-01` }))
}
export async function excluirMeta(id: string) {
  verificar(await supabase.from('sales_goals').delete().eq('id', id))
}

/* ------------------------------------------------------------------ Qualificação */

export async function salvarQualificacao(deal: string, d: Record<string, unknown>) {
  verificar(await supabase.from('crm_deals').update(d).eq('id', deal))
}
