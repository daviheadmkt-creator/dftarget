import { useEffect } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/AuthProvider'
import { modoVisualizacao, supabase, verificar } from '@/lib/supabase'
import { nomeSeguro } from '@/features/criativos/regras'

export interface Canal {
  id: string
  kind: 'canal' | 'direto'
  name: string
  topic: string
  archived_at: string | null
  created_by: string | null
  client_id: string | null
  chat_members: { user_id: string }[]
}
export interface Mensagem {
  id: string
  channel_id: string
  author_id: string | null
  body: string
  mentions: string[]
  attachment_path: string | null
  attachment_name: string | null
  attachment_mime: string | null
  attachment_size: number | null
  edited_at: string | null
  deleted_at: string | null
  created_at: string
}
export interface NaoLidas {
  channel_id: string
  unread: number
  mentions: number
}

export const chavesChat = {
  canais: (org: string) => ['chat-canais', org] as const,
  mensagens: (canal: string, limite: number) => ['chat-msgs', canal, limite] as const,
  naoLidas: (org: string) => ['chat-nao-lidas', org] as const,
}

export const TIPOS_ANEXO = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf', 'video/mp4', 'text/plain', 'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/zip']
export const ANEXO_MAX = 20 * 1024 * 1024

export async function listarCanais(org: string): Promise<Canal[]> {
  return (verificar(await supabase.from('chat_channels').select('id,kind,name,topic,archived_at,created_by,client_id,chat_members(user_id)').eq('organization_id', org).order('name')) ?? []) as Canal[]
}

export async function listarMensagens(canal: string, limite: number): Promise<Mensagem[]> {
  const r = verificar(
    await supabase.from('chat_messages').select('id,channel_id,author_id,body,mentions,attachment_path,attachment_name,attachment_mime,attachment_size,edited_at,deleted_at,created_at')
      .eq('channel_id', canal).order('created_at', { ascending: false }).limit(limite),
  ) as Mensagem[]
  return (r ?? []).reverse()
}

export async function naoLidas(org: string): Promise<NaoLidas[]> {
  return (verificar(await supabase.rpc('chat_unread', { _org: org })) ?? []) as NaoLidas[]
}

export async function enviarMensagem(org: string, canal: string, texto: string, mencoes: string[], anexo?: File) {
  let a: Record<string, unknown> = {}
  if (anexo) {
    const caminho = `${org}/${crypto.randomUUID()}/${nomeSeguro(anexo.name)}`
    const up = await supabase.storage.from('chat').upload(caminho, anexo, { contentType: anexo.type, upsert: false })
    if (up.error) throw up.error
    a = { attachment_path: caminho, attachment_name: anexo.name.slice(0, 255), attachment_mime: anexo.type, attachment_size: anexo.size }
  }
  verificar(await supabase.from('chat_messages').insert({ organization_id: org, channel_id: canal, body: texto, mentions: mencoes, ...a }))
}

export async function editarMensagem(id: string, texto: string) {
  verificar(await supabase.from('chat_messages').update({ body: texto }).eq('id', id))
}
export async function apagarMensagem(id: string) {
  verificar(await supabase.from('chat_messages').update({ deleted_at: new Date().toISOString() }).eq('id', id))
}
export async function marcarLida(canal: string) {
  verificar(await supabase.rpc('chat_mark_read', { _ch: canal }))
}
export async function criarCanal(org: string, nome: string, topico: string) {
  return verificar(await supabase.rpc('chat_create_channel', { _org: org, _name: nome, _topic: topico })) as string
}
export async function abrirDireta(org: string, pessoa: string) {
  return verificar(await supabase.rpc('chat_open_direct', { _org: org, _user: pessoa })) as string
}
export async function mensagemParaTarefa(id: string, titulo: string, dono: string | null, prazo: string | null, projeto: string | null) {
  return verificar(await supabase.rpc('chat_message_to_task', { _message: id, _title: titulo, _owner: dono, _due: prazo, _project: projeto })) as string
}
export async function canalDoCliente(cliente: string) {
  return verificar(await supabase.rpc('chat_client_channel', { _client: cliente })) as string
}
export async function arquivarCanal(canal: string) {
  verificar(await supabase.rpc('chat_archive_channel', { _ch: canal, _archived: true }))
}
export async function mudarTopico(canal: string, topico: string) {
  verificar(await supabase.from('chat_channels').update({ topic: topico }).eq('id', canal))
}
export async function urlsAnexos(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {}
  const r = await supabase.storage.from('chat').createSignedUrls(paths, 3600)
  if (r.error) throw r.error
  return Object.fromEntries(r.data.flatMap((x) => (x.signedUrl && x.path ? [[x.path, x.signedUrl] as const] : [])))
}

/** Total de não lidas/menções (contador no menu); atualiza a cada minuto e pelo tempo real (useTempoReal no AppLayout). */
export function useNaoLidas() {
  const { org } = useAuth()
  const q = useQuery({ queryKey: chavesChat.naoLidas(org), queryFn: () => naoLidas(org), enabled: !!org && !modoVisualizacao, refetchInterval: 60_000 })
  const lista = q.data ?? []
  return { porCanal: lista, total: lista.reduce((s, x) => s + x.unread, 0), mencoes: lista.reduce((s, x) => s + x.mentions, 0) }
}

/** Assina as novas mensagens da agência (Supabase Realtime respeita o RLS). Montar uma vez só (AppLayout). */
export function useTempoReal() {
  const { org } = useAuth()
  const qc = useQueryClient()
  useEffect(() => {
    if (!org || modoVisualizacao) return
    const ch = supabase
      .channel(`chat-${org}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages', filter: `organization_id=eq.${org}` }, () => {
        void qc.invalidateQueries({ queryKey: ['chat-msgs'] })
        void qc.invalidateQueries({ queryKey: chavesChat.naoLidas(org) })
      })
      .subscribe()
    return () => { void supabase.removeChannel(ch) }
  }, [org, qc])
}
