import { supabase, verificar } from '@/lib/supabase'
import { nomeSeguro, type Decisao, type EtapaCriativo, type Formato, type Plataforma } from './regras'

export interface Criativo {
  id: string
  client_id: string
  project_id: string | null
  name: string
  format: Formato
  platform: Plataforma
  status: EtapaCriativo
  owner_id: string | null
  publish_at: string | null
  approval_due: string | null
  client_approval: boolean
  internal_notes: string
  current_version: number
  published_url: string | null
  published_at: string | null
  created_at: string
  updated_at: string
}
export type DadosCriativo = Pick<Criativo, 'client_id' | 'project_id' | 'name' | 'format' | 'platform' | 'owner_id' | 'publish_at' | 'approval_due' | 'client_approval' | 'internal_notes'>

export interface Arquivo {
  id: string
  version_id: string
  storage_path: string
  name: string
  mime_type: string
  size_bytes: number
  position: number
}
export interface Versao {
  id: string
  number: number
  caption: string
  headline: string
  cta: string
  link_url: string
  change_note: string
  created_by_name: string
  created_at: string
  creative_files: Arquivo[]
}
export type DadosVersao = Pick<Versao, 'caption' | 'headline' | 'cta' | 'link_url' | 'change_note'>
export interface Revisao {
  id: string
  version_id: string
  stage: 'interna' | 'cliente'
  decision: Decisao
  comment: string
  reviewer_name: string
  created_at: string
}
export interface Comentario {
  id: string
  version_id: string
  file_id: string | null
  x: number | null
  y: number | null
  body: string
  internal: boolean
  author_name: string
  approver_id: string | null
  resolved: boolean
  created_at: string
}
export interface Aprovador {
  id: string
  client_id: string
  name: string
  email: string
  phone: string
  role_title: string
  active: boolean
}
export type DadosAprovador = Pick<Aprovador, 'name' | 'email' | 'phone' | 'role_title' | 'active'>
export interface LinkEnviado {
  id: string
  client_id: string
  approver_id: string
  expires_at: string
  revoked_at: string | null
  created_at: string
  first_viewed_at: string | null
  last_viewed_at: string | null
  views: number
  creative_link_items: { creative_id: string; version_id: string }[]
}
export interface ArquivoEnviado {
  storage_path: string
  name: string
  mime_type: string
  size_bytes: number
}

export const chavesCri = {
  lista: (org: string) => ['criativos', org] as const,
  detalhe: (id: string) => ['criativo', id] as const,
  aprovadores: (org: string) => ['criativos-aprovadores', org] as const,
  links: (org: string) => ['criativos-links', org] as const,
  urls: (paths: string[]) => ['criativos-urls', ...paths] as const,
}

const CAMPOS = 'id,client_id,project_id,name,format,platform,status,owner_id,publish_at,approval_due,client_approval,internal_notes,current_version,published_url,published_at,created_at,updated_at'

export async function listarCriativos(org: string): Promise<Criativo[]> {
  return (verificar(await supabase.from('creatives').select(CAMPOS).eq('organization_id', org).order('updated_at', { ascending: false })) ?? []) as Criativo[]
}

export async function detalheCriativo(id: string) {
  const [v, r, c, h] = await Promise.all([
    supabase.from('creative_versions').select('id,number,caption,headline,cta,link_url,change_note,created_by_name,created_at,creative_files(id,version_id,storage_path,name,mime_type,size_bytes,position)').eq('creative_id', id).order('number', { ascending: false }),
    supabase.from('creative_reviews').select('id,version_id,stage,decision,comment,reviewer_name,created_at').eq('creative_id', id).order('created_at', { ascending: false }),
    supabase.from('creative_comments').select('id,version_id,file_id,x,y,body,internal,author_name,approver_id,resolved,created_at').eq('creative_id', id).order('created_at'),
    supabase.from('creative_history').select('id,actor_name,text,created_at').eq('creative_id', id).order('id', { ascending: false }).limit(100),
  ])
  const versoes = ((verificar(v) ?? []) as Versao[]).map((x) => ({ ...x, creative_files: [...(x.creative_files ?? [])].sort((a, b) => a.position - b.position).map((f) => ({ ...f, size_bytes: Number(f.size_bytes) })) }))
  return {
    versoes,
    revisoes: (verificar(r) ?? []) as Revisao[],
    comentarios: ((verificar(c) ?? []) as Comentario[]).map((x) => ({ ...x, x: x.x === null ? null : Number(x.x), y: x.y === null ? null : Number(x.y) })),
    historico: (verificar(h) ?? []) as { id: number; actor_name: string; text: string; created_at: string }[],
  }
}
export type DetalheCriativo = Awaited<ReturnType<typeof detalheCriativo>>

/** URLs temporárias (1 h) para a equipe ver os arquivos privados. */
export async function urlsAssinadas(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {}
  const r = await supabase.storage.from('criativos').createSignedUrls(paths, 3600)
  if (r.error) throw r.error
  return Object.fromEntries(r.data.flatMap((x) => (x.signedUrl && x.path ? [[x.path, x.signedUrl] as const] : [])))
}

/** Envia o arquivo para a pasta da agência no bucket privado. */
export async function enviarArquivo(org: string, arquivo: File): Promise<ArquivoEnviado> {
  const caminho = `${org}/${crypto.randomUUID()}/${nomeSeguro(arquivo.name)}`
  const r = await supabase.storage.from('criativos').upload(caminho, arquivo, { contentType: arquivo.type, upsert: false, cacheControl: '3600' })
  if (r.error) throw r.error
  return { storage_path: caminho, name: arquivo.name.slice(0, 255), mime_type: arquivo.type, size_bytes: arquivo.size }
}

export async function criarCriativo(org: string, dados: DadosCriativo & { status: 'briefing' | 'criacao' }, versao: DadosVersao, arquivos: ArquivoEnviado[]) {
  return verificar(await supabase.rpc('create_creative', { _org: org, _data: dados, _version: versao, _files: arquivos })) as string
}

export async function atualizarCriativo(id: string, dados: Omit<DadosCriativo, 'client_id'>) {
  verificar(await supabase.from('creatives').update(dados).eq('id', id))
}

export async function novaVersao(id: string, esperada: number, versao: DadosVersao, arquivos: ArquivoEnviado[], manterArquivos: boolean) {
  return verificar(await supabase.rpc('new_creative_version', { _creative: id, _expected: esperada, _version: versao, _files: arquivos, _keep_files: manterArquivos })) as number
}

export async function moverCriativo(id: string, etapa: EtapaCriativo, url?: string) {
  verificar(await supabase.rpc('move_creative', { _creative: id, _status: etapa, _url: url ?? null }))
}

export async function revisarInterno(id: string, versao: number, decisao: Decisao, comentario: string) {
  return verificar(await supabase.rpc('review_creative_internal', { _creative: id, _version: versao, _decision: decisao, _comment: comentario })) as EtapaCriativo
}

export async function excluirCriativo(id: string) {
  const r = verificar(await supabase.from('creatives').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Só o administrador pode excluir criativos.')
}

export async function comentar(org: string, c: { creative_id: string; version_id: string; body: string; internal: boolean; file_id?: string | null; x?: number | null; y?: number | null }) {
  verificar(await supabase.from('creative_comments').insert({ organization_id: org, ...c }))
}

export async function resolverComentario(id: string, resolvido: boolean) {
  verificar(await supabase.from('creative_comments').update({ resolved: resolvido }).eq('id', id))
}

/* ------------------------------------------------------------------ Aprovadores e links */

export async function listarAprovadores(org: string): Promise<Aprovador[]> {
  return (verificar(await supabase.from('creative_approvers').select('id,client_id,name,email,phone,role_title,active').eq('organization_id', org).order('name')) ?? []) as Aprovador[]
}

export async function salvarAprovador(org: string, clientId: string, dados: DadosAprovador, id?: string) {
  const d = { ...dados, name: dados.name.trim(), email: dados.email.trim().toLowerCase(), phone: dados.phone.trim(), role_title: dados.role_title.trim() }
  if (id) verificar(await supabase.from('creative_approvers').update(d).eq('id', id))
  else verificar(await supabase.from('creative_approvers').insert({ ...d, organization_id: org, client_id: clientId }))
}

export async function excluirAprovador(id: string) {
  verificar(await supabase.from('creative_approvers').delete().eq('id', id))
}

export async function listarLinks(org: string): Promise<LinkEnviado[]> {
  return (verificar(
    await supabase
      .from('creative_links')
      .select('id,client_id,approver_id,expires_at,revoked_at,created_at,first_viewed_at,last_viewed_at,views,creative_link_items(creative_id,version_id)')
      .eq('organization_id', org)
      .order('created_at', { ascending: false })
      .limit(200),
  ) ?? []) as LinkEnviado[]
}

export async function criarLink(aprovador: string, criativos: string[], dias: number) {
  return verificar(await supabase.rpc('create_review_link', { _approver: aprovador, _creatives: criativos, _days: dias })) as { id: string; token: string; expires_at: string }
}

export async function revogarLink(id: string) {
  verificar(await supabase.rpc('revoke_review_link', { _link: id }))
}

/* ------------------------------------------------------------------ Público (sem login) */

export interface PacoteAprovacao {
  agencia: string
  cliente: string
  aprovador: string
  expira_em: string
  itens: {
    creative_id: string
    nome: string
    formato: Formato
    plataforma: Plataforma
    publicacao: string | null
    prazo: string | null
    versao: { id: string; numero: number; legenda: string; titulo: string; cta: string; link: string }
    situacao: 'pendente' | 'substituido' | 'indisponivel' | Decisao
    decisao: { decisao: Decisao; comentario: string; em: string } | null
    arquivos: { id: string; nome: string; tipo: string }[]
    comentarios: { id: string; autor: string; texto: string; arquivo: string | null; x: number | null; y: number | null; em: string; resolvido: boolean; cliente: boolean }[]
  }[]
}

export async function abrirPacote(token: string): Promise<PacoteAprovacao | null> {
  return verificar(await supabase.rpc('review_open', { _token: token })) as PacoteAprovacao | null
}

export async function urlsDoPacote(token: string): Promise<Record<string, string>> {
  const r = await fetch('/api/revisao-arquivos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) })
  const corpo = (await r.json().catch(() => ({}))) as { urls?: Record<string, string>; erro?: string }
  if (!r.ok) throw new Error(corpo.erro ?? 'Não foi possível carregar os arquivos.')
  return corpo.urls ?? {}
}

export async function decidirPublico(token: string, criativo: string, decisao: Decisao, comentario: string) {
  verificar(await supabase.rpc('review_decide', { _token: token, _creative: criativo, _decision: decisao, _comment: comentario }))
}

export async function comentarPublico(token: string, criativo: string, texto: string, arquivo: string | null, x: number | null, y: number | null) {
  verificar(await supabase.rpc('review_comment', { _token: token, _creative: criativo, _body: texto, _file: arquivo, _x: x, _y: y }))
}
