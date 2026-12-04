import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/AuthProvider'
import { chamarApi } from '@/lib/servidor'
import { modoVisualizacao, supabase, verificar } from '@/lib/supabase'
import type { Conversa, Mensagem, Modelo, RespostaRapida } from './regras'

export const chavesWa = {
  status: (org: string) => ['wa-status', org] as const,
  conversas: (org: string) => ['wa-conversas', org] as const,
  mensagens: (contato: string) => ['wa-msgs', contato] as const,
  doCliente: (cliente: string) => ['wa-cliente', cliente] as const,
  modelos: (org: string) => ['wa-modelos', org] as const,
  rapidas: (org: string) => ['wa-rapidas', org] as const,
}

export type StatusWa = { conectado: boolean; numero: string; phone_number_id: string; waba_id: string; versao: string; nao_lidas: number }
export const lerStatusWa = async (org: string) => verificar(await supabase.rpc('wa_status', { _org: org })) as StatusWa

export function useStatusWa() {
  const { org, pode } = useAuth()
  return useQuery({ queryKey: chavesWa.status(org), queryFn: () => lerStatusWa(org), enabled: Boolean(org) && pode.interno && !modoVisualizacao, staleTime: 30_000 })
}

const COLS_CONV = 'id,wa_id,name,client_id,deal_id,assigned_to,status,unread,last_inbound_at,last_message_at,last_preview'
const COLS_MSG = 'id,contact_id,direction,type,body,media_id,media_mime,file_name,template_name,status,error,sent_by,sent_at'
export const listarConversas = async (org: string) =>
  (verificar(await supabase.from('whatsapp_contacts').select(COLS_CONV).eq('organization_id', org).order('last_message_at', { ascending: false, nullsFirst: false }).limit(500)) ?? []) as Conversa[]
export const listarMensagens = async (contato: string) =>
  (verificar(await supabase.from('whatsapp_messages').select(COLS_MSG).eq('contact_id', contato).order('sent_at').limit(500)) ?? []) as Mensagem[]
export async function historicoDoCliente(cliente: string) {
  const contatos = (verificar(await supabase.from('whatsapp_contacts').select(COLS_CONV).eq('client_id', cliente)) ?? []) as Conversa[]
  if (!contatos.length) return { contatos, mensagens: [] as Mensagem[] }
  const mensagens = (verificar(await supabase.from('whatsapp_messages').select(COLS_MSG).in('contact_id', contatos.map((c) => c.id)).order('sent_at', { ascending: false }).limit(100)) ?? []) as Mensagem[]
  return { contatos, mensagens: mensagens.reverse() }
}

export const listarModelos = async (org: string) =>
  (verificar(await supabase.from('whatsapp_templates').select('id,name,language,body').eq('organization_id', org).order('name')) ?? []) as Modelo[]
export const salvarModelo = async (org: string, m: Omit<Modelo, 'id'>) => verificar(await supabase.from('whatsapp_templates').insert({ ...m, organization_id: org }))
export const excluirModelo = async (id: string) => verificar(await supabase.from('whatsapp_templates').delete().eq('id', id))
export const listarRapidas = async (org: string) =>
  (verificar(await supabase.from('whatsapp_quick_replies').select('id,shortcut,body').eq('organization_id', org).order('shortcut')) ?? []) as RespostaRapida[]
export const salvarRapida = async (org: string, r: Omit<RespostaRapida, 'id'>) => verificar(await supabase.from('whatsapp_quick_replies').insert({ ...r, organization_id: org }))
export const excluirRapida = async (id: string) => verificar(await supabase.from('whatsapp_quick_replies').delete().eq('id', id))

export const configurarWa = async (org: string, d: { phone_number_id: string; waba_id: string; numero: string; versao: string; token: string; app_secret: string; novo_verify: boolean }) =>
  verificar(await supabase.rpc('wa_configure', { _org: org, _phone_number_id: d.phone_number_id, _waba_id: d.waba_id, _display: d.numero, _version: d.versao,
    _token: d.token || null, _app_secret: d.app_secret || null, _new_verify: d.novo_verify })) as string | null
export const desconectarWa = async (org: string) => verificar(await supabase.rpc('wa_disconnect', { _org: org }))

export const enviarTexto = (conversa: string, texto: string) => chamarApi<{ id: string }>('whatsapp-enviar', { conversa, texto })
export const enviarModelo = (conversa: string, modelo: string, parametros: string[]) => chamarApi<{ id: string }>('whatsapp-enviar', { conversa, modelo, parametros })
export const marcarLida = async (contato: string) => verificar(await supabase.rpc('wa_mark_read', { _contact: contato }))
export const atualizarConversa = async (contato: string, mudancas: Record<string, unknown>) => verificar(await supabase.rpc('wa_update_contact', { _contact: contato, _changes: mudancas }))
export const criarNegocio = async (contato: string) => verificar(await supabase.rpc('wa_create_deal', { _contact: contato })) as string
export const abrirConversa = async (org: string, telefone: string, nome: string, cliente: string | null) =>
  verificar(await supabase.rpc('wa_contact_open', { _org: org, _phone: telefone, _name: nome, _client: cliente })) as string

/** baixa a mídia pelo servidor (com o login) e abre numa aba */
export async function abrirMidia(mensagem: string) {
  const { data } = await supabase.auth.getSession()
  const r = await fetch('/api/whatsapp-midia', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token ?? ''}` },
    body: JSON.stringify({ mensagem }),
  })
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { erro?: string }).erro ?? 'Não foi possível abrir o arquivo.')
  const blob = await r.blob()
  const url = URL.createObjectURL(blob)
  if (blob.type === 'application/octet-stream') {
    // tipo que não abre com segurança no navegador: só baixa
    const a = document.createElement('a')
    a.href = url
    a.download = /filename="([^"]+)"/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? 'arquivo'
    a.click()
  } else window.open(url, '_blank', 'noopener')
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/** atualiza a caixa em tempo real */
export function useTempoRealWa() {
  const { org } = useAuth()
  const qc = useQueryClient()
  useEffect(() => {
    if (!org || modoVisualizacao) return
    const ch = supabase
      .channel(`wa-${org}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_messages', filter: `organization_id=eq.${org}` }, () => {
        void qc.invalidateQueries({ queryKey: ['wa-msgs'] })
        void qc.invalidateQueries({ queryKey: chavesWa.conversas(org) })
        void qc.invalidateQueries({ queryKey: chavesWa.status(org) })
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_contacts', filter: `organization_id=eq.${org}` }, () => {
        void qc.invalidateQueries({ queryKey: chavesWa.conversas(org) })
        void qc.invalidateQueries({ queryKey: chavesWa.status(org) })
      })
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [org, qc])
}
