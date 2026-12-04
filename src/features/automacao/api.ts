import { useEffect } from 'react'
import { useAuth } from '@/features/auth/AuthProvider'
import { modoVisualizacao, supabase, verificar } from '@/lib/supabase'
import type { Regra } from './regras'

export interface RegraSalva extends Regra {
  id: string
  runs: number
  last_run_at: string | null
  created_at: string
}
export interface Execucao { id: number; rule_id: string; event: string; ok: boolean; message: string; created_at: string }
export interface Notificacao { id: string; title: string; body: string; link: string; read_at: string | null; created_at: string }

export const chavesAuto = {
  regras: (org: string) => ['automacoes', org] as const,
  execucoes: (org: string) => ['automacoes-exec', org] as const,
  notificacoes: (uid: string) => ['notificacoes', uid] as const,
}

export async function listarRegras(org: string): Promise<RegraSalva[]> {
  return (verificar(await supabase.from('automation_rules').select('id,name,active,trigger_type,trigger_config,actions,runs,last_run_at,created_at').eq('organization_id', org).order('created_at')) ?? []) as RegraSalva[]
}
export async function salvarRegra(org: string, r: Regra) {
  const { id, ...d } = r
  if (id) verificar(await supabase.from('automation_rules').update(d).eq('id', id))
  else verificar(await supabase.from('automation_rules').insert({ ...d, organization_id: org }))
}
export async function alternarRegra(id: string, active: boolean) {
  verificar(await supabase.from('automation_rules').update({ active }).eq('id', id))
}
export async function excluirRegra(id: string) {
  verificar(await supabase.from('automation_rules').delete().eq('id', id))
}
export async function listarExecucoes(org: string): Promise<Execucao[]> {
  return (verificar(await supabase.from('automation_runs').select('id,rule_id,event,ok,message,created_at').eq('organization_id', org).order('id', { ascending: false }).limit(200)) ?? []) as Execucao[]
}

export async function listarNotificacoes(): Promise<Notificacao[]> {
  if (modoVisualizacao) return []
  return (verificar(await supabase.from('notifications').select('id,title,body,link,read_at,created_at').order('created_at', { ascending: false }).limit(30)) ?? []) as Notificacao[]
}
export async function marcarNotificacoes(ids?: string[]) {
  verificar(await supabase.rpc('notifications_mark_read', { _ids: ids ?? null }))
}

/** Roda as regras diárias (tarefas atrasadas) uma vez por sessão; funciona mesmo sem o agendador do servidor. */
export function useRegrasDiarias() {
  const { org, pode } = useAuth()
  useEffect(() => {
    if (!org || !pode.interno || modoVisualizacao) return
    const chave = `dftarget.automacoes.${org}.${new Date().toISOString().slice(0, 10)}`
    try { if (sessionStorage.getItem(chave)) return; sessionStorage.setItem(chave, '1') } catch { /* sem storage: roda mesmo assim */ }
    void supabase.rpc('run_daily_automations', { _org: org })
  }, [org, pode.interno])
}
