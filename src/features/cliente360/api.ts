import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { modoVisualizacao, supabase, verificar } from '@/lib/supabase'
import type { Campo } from '@/features/briefings/regras'

export interface VisaoCliente {
  projetos: number
  tarefas_abertas: number
  tarefas_atrasadas: number
  criativos_cliente: number
  aprovados_primeira: number
  decididos: number
  horas_mes: number
  portal_usuarios: number
  financeiro: null | { mrr: number; recebido_12m: number; em_aberto: number; vencido: number }
  linha_do_tempo: { em: string; tipo: string; texto: string }[]
}
export interface Credencial {
  id: string
  client_id: string
  service: string
  url: string
  username: string
  notes: string
  restricted: boolean
  updated_at: string
  last_revealed_at: string | null
}
export interface UsuarioPortal { client_id: string; user_id: string; name: string; email: string; active: boolean; created_at: string }
export interface ConvitePortal { id: string; client_id: string; email: string; name: string; created_at: string }
export interface MensagemPortal { id: string; client_id: string; author_kind: 'cliente' | 'equipe'; author_name: string; body: string; form_id: string | null; created_at: string; read_by_team_at: string | null; read_by_client_at: string | null }
export interface CaixaPortal { client_id: string; company: string; ultima_cliente: string | null; ultima_equipe: string | null; nao_lidas: number; aguardando_horas: number | null; atrasada: boolean }

export interface PortalCliente {
  client_id: string
  org_id: string
  empresa: string
  agencia: string
  prazo_resposta_horas: number
  projetos: { id: string; nome: string; situacao: string; entrega: string | null; progresso: number; fases: { nome: string; inicio: string | null; fim: string | null }[] }[]
  aprovacoes: { id: string; nome: string; formato: string; plataforma: string; publicacao: string | null; prazo: string | null
    versao: { id: string; numero: number; legenda: string; titulo: string; cta: string; link: string; arquivos: { id: string; nome: string; tipo: string; caminho: string }[] } | null }[]
  entregas: { nome: string; situacao: string; publicado_em: string | null; link: string | null }[]
  propostas: { id: string; numero: number; titulo: string; situacao: string; validade: string | null; total_pontual: number; total_mensal: number; documento: import('@/features/propostas/api').DocumentoProposta }[]
  formularios: { id: string; nome: string; descricao: string; campos: Campo[] }[]
  financeiro: { descricao: string; valor: number; vencimento: string; pago_em: string | null }[] | null
  nao_lidas: number
}

export const chaves360 = {
  visao: (id: string) => ['cliente360', id] as const,
  credenciais: (id: string) => ['credenciais', id] as const,
  portalUsuarios: (id: string) => ['portal-usuarios', id] as const,
  mensagens: (id: string) => ['portal-mensagens', id] as const,
  caixa: (org: string) => ['portal-caixa', org] as const,
  portal: () => ['portal-visao'] as const,
}

export async function visaoCliente(id: string): Promise<VisaoCliente | null> {
  if (modoVisualizacao) return null
  return verificar(await supabase.rpc('client_overview', { _client: id })) as VisaoCliente
}

/* ------------------------------------------------------------------ Cofre */

export async function listarCredenciais(cliente: string): Promise<Credencial[]> {
  return (verificar(await supabase.from('client_credentials').select('id,client_id,service,url,username,notes,restricted,updated_at,last_revealed_at').eq('client_id', cliente).order('service')) ?? []) as Credencial[]
}
export async function salvarCredencial(org: string, cliente: string, d: { service: string; url: string; username: string; notes: string; restricted: boolean }, segredo: string | null, id?: string) {
  return verificar(await supabase.rpc('credential_save', { _org: org, _client: cliente, _id: id ?? null, _service: d.service, _url: d.url, _username: d.username, _secret: segredo, _notes: d.notes, _restricted: d.restricted })) as string
}
export async function revelarCredencial(id: string) {
  return verificar(await supabase.rpc('credential_reveal', { _id: id })) as string
}
export async function excluirCredencial(id: string) {
  verificar(await supabase.rpc('credential_delete', { _id: id }))
}

/* ------------------------------------------------------------------ Portal (lado da agência) */

export async function listarAcessosPortal(cliente: string) {
  const [u, c] = await Promise.all([
    supabase.from('client_portal_users').select('client_id,user_id,name,email,active,created_at').eq('client_id', cliente).order('created_at'),
    supabase.from('client_portal_invites').select('id,client_id,email,name,created_at').eq('client_id', cliente).order('created_at'),
  ])
  return { usuarios: (verificar(u) ?? []) as UsuarioPortal[], convites: (verificar(c) ?? []) as ConvitePortal[] }
}
export async function convidarPortal(cliente: string, email: string, nome: string) {
  return verificar(await supabase.rpc('portal_invite', { _client: cliente, _email: email, _name: nome })) as 'adicionado' | 'convidado'
}
export async function alternarAcessoPortal(cliente: string, usuario: string, ativo: boolean) {
  verificar(await supabase.from('client_portal_users').update({ active: ativo }).eq('client_id', cliente).eq('user_id', usuario))
}
export async function cancelarConvitePortal(id: string) {
  verificar(await supabase.from('client_portal_invites').delete().eq('id', id))
}
export async function caixaPortal(org: string): Promise<CaixaPortal[]> {
  if (modoVisualizacao) return []
  return ((verificar(await supabase.rpc('portal_inbox', { _org: org })) ?? []) as CaixaPortal[]).map((x) => ({ ...x, aguardando_horas: x.aguardando_horas === null ? null : Number(x.aguardando_horas) }))
}

/* ------------------------------------------------------------------ Conversa (equipe e cliente usam a mesma tabela) */

export async function listarMensagensPortal(cliente: string): Promise<MensagemPortal[]> {
  return (verificar(await supabase.from('portal_messages').select('id,client_id,author_kind,author_name,body,form_id,created_at,read_by_team_at,read_by_client_at').eq('client_id', cliente).order('created_at').limit(500)) ?? []) as MensagemPortal[]
}
export async function enviarMensagemPortal(org: string, cliente: string, texto: string, form: string | null = null) {
  verificar(await supabase.from('portal_messages').insert({ organization_id: org, client_id: cliente, body: texto, ...(form ? { form_id: form } : {}) }))
}
export async function marcarLidoPortal(cliente: string) {
  if (modoVisualizacao) return
  verificar(await supabase.rpc('portal_mark_read', { _client: cliente }))
}
export function useMensagensTempoReal(cliente: string | null) {
  const qc = useQueryClient()
  useEffect(() => {
    if (!cliente || modoVisualizacao) return
    const ch = supabase.channel(`portal-${cliente}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'portal_messages', filter: `client_id=eq.${cliente}` }, () => {
        void qc.invalidateQueries({ queryKey: chaves360.mensagens(cliente) })
      })
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [cliente, qc])
}

/* ------------------------------------------------------------------ Portal (lado do cliente) */

export async function visaoPortal(): Promise<PortalCliente[]> {
  return (verificar(await supabase.rpc('portal_overview')) ?? []) as PortalCliente[]
}
export async function decidirPortal(criativo: string, decisao: 'aprovado' | 'ajustes' | 'reprovado', comentario: string) {
  verificar(await supabase.rpc('portal_creative_decide', { _creative: criativo, _decision: decisao, _comment: comentario }))
}
export async function aceitarPropostaPortal(proposta: string, documento: string) {
  verificar(await supabase.rpc('portal_proposal_accept', { _proposal: proposta, _document: documento }))
}
export async function formularioPortal(cliente: string, form: string) {
  return verificar(await supabase.rpc('portal_form', { _client: cliente, _form: form })) as { id: string; nome: string; descricao: string; campos: Campo[] } | null
}
export async function enviarFormularioPortal(cliente: string, form: string, respostas: Record<string, unknown>) {
  return (verificar(await supabase.rpc('portal_form_submit', { _client: cliente, _form: form, _answers: respostas })) as { mensagem: string }).mensagem
}

/* ------------------------------------------------------------------ Configuração do portal */

export async function lerConfigPortal(org: string) {
  return verificar(await supabase.from('organizations').select('portal_show_member_names,portal_response_hours,portal_show_finance').eq('id', org).single()) as {
    portal_show_member_names: boolean; portal_response_hours: number; portal_show_finance: boolean
  }
}
export async function salvarConfigPortal(org: string, d: { portal_show_member_names: boolean; portal_response_hours: number; portal_show_finance: boolean }) {
  verificar(await supabase.from('organizations').update(d).eq('id', org))
}
