/** Regras dos Criativos (puras, testadas em regras.test.ts). Espelham as funções do banco. */

export type EtapaCriativo = 'briefing' | 'criacao' | 'revisao_interna' | 'aguardando_cliente' | 'ajustes' | 'aprovado' | 'agendado' | 'publicado' | 'reprovado'
export type Formato = 'imagem' | 'carrossel' | 'video' | 'reels' | 'stories' | 'banner' | 'texto'
export type Plataforma = 'instagram' | 'facebook' | 'tiktok' | 'linkedin' | 'youtube' | 'google_ads' | 'site' | 'outro'
export type Decisao = 'aprovado' | 'ajustes' | 'reprovado'

export const ETAPAS: { id: EtapaCriativo; nome: string; variante: 'default' | 'success' | 'neutral' | 'danger' | 'info'; cor: string }[] = [
  { id: 'briefing', nome: 'Briefing', variante: 'neutral', cor: 'bg-muted-foreground' },
  { id: 'criacao', nome: 'Em criação', variante: 'default', cor: 'bg-primary' },
  { id: 'revisao_interna', nome: 'Revisão interna', variante: 'info', cor: 'bg-tile-1' },
  { id: 'aguardando_cliente', nome: 'Aguardando cliente', variante: 'info', cor: 'bg-warning' },
  { id: 'ajustes', nome: 'Ajustes', variante: 'danger', cor: 'bg-destructive' },
  { id: 'aprovado', nome: 'Aprovado', variante: 'success', cor: 'bg-success' },
  { id: 'agendado', nome: 'Agendado', variante: 'success', cor: 'bg-tile-3' },
  { id: 'publicado', nome: 'Publicado', variante: 'success', cor: 'bg-tile-4' },
  { id: 'reprovado', nome: 'Reprovado', variante: 'danger', cor: 'bg-destructive' },
]
export const etapa = (id: string) => ETAPAS.find((e) => e.id === id) ?? ETAPAS[0]

export const FORMATOS: { id: Formato; nome: string }[] = [
  { id: 'imagem', nome: 'Imagem' }, { id: 'carrossel', nome: 'Carrossel' }, { id: 'video', nome: 'Vídeo' }, { id: 'reels', nome: 'Reels' },
  { id: 'stories', nome: 'Stories' }, { id: 'banner', nome: 'Banner' }, { id: 'texto', nome: 'Texto' },
]
export const PLATAFORMAS: { id: Plataforma; nome: string }[] = [
  { id: 'instagram', nome: 'Instagram' }, { id: 'facebook', nome: 'Facebook' }, { id: 'tiktok', nome: 'TikTok' }, { id: 'linkedin', nome: 'LinkedIn' },
  { id: 'youtube', nome: 'YouTube' }, { id: 'google_ads', nome: 'Google Ads' }, { id: 'site', nome: 'Site' }, { id: 'outro', nome: 'Outro' },
]
export const nomeFormato = (f: string) => FORMATOS.find((x) => x.id === f)?.nome ?? f
export const nomePlataforma = (p: string) => PLATAFORMAS.find((x) => x.id === p)?.nome ?? p

export const DECISOES: Record<Decisao, { nome: string; variante: 'success' | 'danger' | 'info' }> = {
  aprovado: { nome: 'Aprovado', variante: 'success' },
  ajustes: { nome: 'Pediu ajustes', variante: 'info' },
  reprovado: { nome: 'Reprovado', variante: 'danger' },
}

/** Mudanças manuais permitidas (igual a move_creative no banco). */
const MOVIMENTOS: Partial<Record<EtapaCriativo, EtapaCriativo[]>> = {
  briefing: ['criacao', 'revisao_interna'],
  criacao: ['briefing', 'revisao_interna'],
  ajustes: ['briefing', 'criacao', 'revisao_interna'],
  revisao_interna: ['criacao'],
  aprovado: ['agendado', 'publicado'],
  agendado: ['aprovado', 'publicado'],
}
export const movimentosPermitidos = (s: EtapaCriativo) => MOVIMENTOS[s] ?? []

const EM_ABERTO: EtapaCriativo[] = ['briefing', 'criacao', 'revisao_interna', 'aguardando_cliente', 'ajustes']

/** Prazo de aprovação vencido sem decisão final. */
export const atrasado = (c: { status: EtapaCriativo; approval_due: string | null }, hoje: string) =>
  Boolean(c.approval_due && c.approval_due < hoje && EM_ABERTO.includes(c.status))

export function indicadores(cs: { status: EtapaCriativo; approval_due: string | null }[], hoje: string) {
  const n = (ids: EtapaCriativo[]) => cs.filter((c) => ids.includes(c.status)).length
  return {
    producao: n(['briefing', 'criacao', 'ajustes']),
    revisao: n(['revisao_interna']),
    cliente: n(['aguardando_cliente']),
    aprovados: n(['aprovado', 'agendado']),
    publicados: n(['publicado']),
    atrasados: cs.filter((c) => atrasado(c, hoje)).length,
  }
}

/* ------------------------------------------------------------------ Arquivos */

export const TIPOS_ACEITOS = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'video/mp4', 'video/quicktime', 'video/webm', 'application/pdf']
export const TAMANHO_MAX = 50 * 1024 * 1024

export function validarArquivo(f: { name: string; type: string; size: number }): string | null {
  if (!TIPOS_ACEITOS.includes(f.type)) return `"${f.name}": formato não aceito (use JPG, PNG, WEBP, GIF, MP4, MOV, WEBM ou PDF).`
  if (f.size <= 0) return `"${f.name}": arquivo vazio.`
  if (f.size > TAMANHO_MAX) return `"${f.name}": maior que 50 MB.`
  return null
}

/** Nome seguro para o caminho no armazenamento (sem acentos, espaços ou barras). */
export function nomeSeguro(nome: string) {
  const limpo = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '_').replace(/_+/g, '_').replace(/^[._]+/, '')
  return (limpo || 'arquivo').slice(-120)
}

export const tipoArquivo = (mime: string): 'imagem' | 'video' | 'pdf' => (mime.startsWith('image/') ? 'imagem' : mime.startsWith('video/') ? 'video' : 'pdf')

export function tamanho(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`
}

/* ------------------------------------------------------------------ Link do cliente */

/** O token vai no fragmento (#): não chega a servidores, logs nem cabeçalho Referer. */
export const urlAprovacao = (origem: string, token: string) => `${origem}/aprovacao#${token}`
export const tokenDaUrl = (hash: string) => {
  const t = hash.replace(/^#/, '').trim().toLowerCase()
  return /^[a-f0-9]{64}$/.test(t) ? t : null
}

export function mensagemCliente(p: { aprovador: string; agencia: string; quantidade: number; url: string; validade: string }) {
  const primeiro = p.aprovador.split(/[\s(]/)[0] || p.aprovador
  return (
    `Olá, ${primeiro}! Aqui é da ${p.agencia}. ` +
    `${p.quantidade === 1 ? 'Temos 1 material' : `Temos ${p.quantidade} materiais`} para a sua aprovação: ${p.url}\n` +
    `Você pode aprovar, pedir ajustes ou comentar direto na peça. O link vale até ${p.validade}.`
  )
}
