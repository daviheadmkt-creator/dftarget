import { supabase, verificar } from '@/lib/supabase'
import type { Papel } from '@/features/auth/papeis'

export interface Membro {
  user_id: string
  email: string | null
  role: Papel
  active: boolean
  display_name: string
  job_title: string
  created_at: string
}
export interface Convite {
  id: string
  email: string
  role: Papel
  created_at: string
}
export interface Agencia {
  id: string
  name: string
  document: string
  email: string
  phone: string
  monthly_revenue_goal: number
}

export const chaves = {
  equipe: (org: string) => ['equipe', org] as const,
  convites: (org: string) => ['convites', org] as const,
  agencia: (org: string) => ['agencia', org] as const,
}

export async function listarEquipe(org: string): Promise<Membro[]> {
  return verificar(await supabase.rpc('organization_team', { _org: org })) as Membro[]
}

export async function listarConvites(org: string): Promise<Convite[]> {
  return verificar(
    await supabase
      .from('organization_invites')
      .select('id,email,role,created_at')
      .eq('organization_id', org)
      .is('accepted_at', null)
      .is('cancelled_at', null)
      .order('created_at', { ascending: false }),
  ) as Convite[]
}

export async function convidar(org: string, email: string, papel: Papel): Promise<'adicionado' | 'convidado'> {
  return verificar(await supabase.rpc('invite_member', { _org: org, _email: email, _role: papel })) as 'adicionado' | 'convidado'
}

export async function cancelarConvite(id: string) {
  verificar(await supabase.rpc('cancel_invite', { _invite: id }))
}

export async function atualizarMembro(org: string, usuario: string, papel: Papel, ativo: boolean) {
  verificar(await supabase.rpc('update_member', { _org: org, _user: usuario, _role: papel, _active: ativo }))
}

export async function removerMembro(org: string, usuario: string) {
  verificar(await supabase.rpc('remove_member', { _org: org, _user: usuario }))
}

export async function carregarAgencia(org: string): Promise<Agencia> {
  return verificar(
    await supabase.from('organizations').select('id,name,document,email,phone,monthly_revenue_goal').eq('id', org).single(),
  ) as Agencia
}

export async function salvarAgencia(a: Agencia) {
  const linhas = verificar(
    await supabase
      .from('organizations')
      .update({ name: a.name.trim(), document: a.document.trim(), email: a.email.trim(), phone: a.phone.trim(), monthly_revenue_goal: a.monthly_revenue_goal })
      .eq('id', a.id)
      .select('id'),
  )
  if (!linhas?.length) throw new Error('Somente administradores alteram os dados da agência.')
}

export async function salvarPerfil(id: string, nome: string, cargo: string) {
  verificar(await supabase.from('profiles').update({ display_name: nome.trim(), job_title: cargo.trim() }).eq('id', id))
}
