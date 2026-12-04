/** Regras de Briefings e demandas (puras, testadas em regras.test.ts). Espelham a validação do banco. */

export type TipoCampo = 'texto' | 'paragrafo' | 'opcao' | 'multipla' | 'data' | 'numero' | 'email' | 'telefone' | 'link' | 'sim_nao' | 'secao'
export type TipoFormulario = 'briefing' | 'solicitacao' | 'onboarding' | 'pesquisa'

export interface Campo {
  id: string
  type: TipoCampo
  label: string
  help?: string
  required?: boolean
  options?: string[]
}

export const TIPOS_CAMPO: { id: TipoCampo; nome: string }[] = [
  { id: 'texto', nome: 'Texto curto' }, { id: 'paragrafo', nome: 'Texto longo' }, { id: 'opcao', nome: 'Escolha única' }, { id: 'multipla', nome: 'Múltipla escolha' },
  { id: 'sim_nao', nome: 'Sim ou não' }, { id: 'data', nome: 'Data' }, { id: 'numero', nome: 'Número' }, { id: 'email', nome: 'E-mail' },
  { id: 'telefone', nome: 'Telefone' }, { id: 'link', nome: 'Link (URL)' }, { id: 'secao', nome: 'Título de seção' },
]
export const TIPOS_FORMULARIO: Record<TipoFormulario, string> = { briefing: 'Briefing', solicitacao: 'Solicitação de demanda', onboarding: 'Onboarding de cliente', pesquisa: 'Pesquisa' }
export const SITUACOES_DEMANDA = {
  nova: { nome: 'Nova', variante: 'info' as const },
  em_analise: { nome: 'Em análise', variante: 'default' as const },
  convertida: { nome: 'Virou tarefa', variante: 'success' as const },
  arquivada: { nome: 'Arquivada', variante: 'neutral' as const },
}

/** Identificador do campo a partir da pergunta (único no formulário). */
export function idCampo(label: string, existentes: string[]) {
  const base = (label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'campo').slice(0, 34)
  let id = base, n = 2
  while (existentes.includes(id)) id = `${base}_${n++}`
  return id
}

export type Respostas = Record<string, string | string[] | boolean>

const vazio = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)

/** Erros por campo (mesmas regras do banco). */
export function validar(campos: Campo[], r: Respostas): Record<string, string> {
  const erros: Record<string, string> = {}
  for (const c of campos) {
    if (c.type === 'secao') continue
    const v = r[c.id]
    if (vazio(v)) { if (c.required) erros[c.id] = 'Obrigatório'; continue }
    const s = typeof v === 'string' ? v.trim() : ''
    if (c.type === 'multipla' && (!Array.isArray(v) || v.some((x) => !c.options?.includes(x)))) erros[c.id] = 'Opção inválida'
    else if (c.type === 'sim_nao' && typeof v !== 'boolean') erros[c.id] = 'Responda sim ou não'
    else if (c.type === 'opcao' && !c.options?.includes(s)) erros[c.id] = 'Opção inválida'
    else if (c.type === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s)) erros[c.id] = 'E-mail inválido'
    else if (c.type === 'numero' && !/^-?\d+([.,]\d+)?$/.test(s)) erros[c.id] = 'Número inválido'
    else if (c.type === 'data' && !/^\d{4}-\d{2}-\d{2}$/.test(s)) erros[c.id] = 'Data inválida'
    else if (c.type === 'link' && !/^https?:\/\/\S+$/.test(s)) erros[c.id] = 'Comece com https://'
    else if (typeof v === 'string' && s.length > (c.type === 'paragrafo' ? 10000 : 1000)) erros[c.id] = 'Resposta longa demais'
  }
  return erros
}

/** Texto da resposta para exibir. */
export function textoResposta(c: Campo, v: unknown) {
  if (vazio(v)) return '—'
  if (Array.isArray(v)) return v.join(', ')
  if (typeof v === 'boolean') return v ? 'Sim' : 'Não'
  if (c.type === 'data' && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return `${v.slice(8)}/${v.slice(5, 7)}/${v.slice(0, 4)}`
  return String(v)
}

export const urlFormulario = (origem: string, token: string) => `${origem}/formulario#${token}`

/* ------------------------------------------------------------------ Modelos prontos */

const c = (type: TipoCampo, label: string, extra: Partial<Campo> = {}): Omit<Campo, 'id'> => ({ type, label, ...extra })
export const MODELOS: { nome: string; kind: TipoFormulario; descricao: string; campos: Omit<Campo, 'id'>[] }[] = [
  { nome: 'Briefing de social media', kind: 'briefing', descricao: 'Para entender a marca e planejar o conteúdo.', campos: [
    c('secao', 'Sobre a marca'), c('texto', 'Nome da empresa', { required: true }), c('paragrafo', 'O que a empresa vende e para quem?', { required: true }),
    c('paragrafo', 'Diferenciais em relação aos concorrentes'), c('texto', 'Concorrentes que admira'),
    c('secao', 'Redes sociais'), c('multipla', 'Em quais redes quer estar?', { options: ['Instagram', 'Facebook', 'TikTok', 'LinkedIn', 'YouTube'], required: true }),
    c('opcao', 'Tom de voz', { options: ['Descontraído', 'Profissional', 'Técnico', 'Inspirador'] }), c('paragrafo', 'Assuntos que NÃO devem ser abordados'),
    c('sim_nao', 'Já tem identidade visual (logo, cores, fontes)?'), c('link', 'Link da pasta com logos e fotos'),
  ] },
  { nome: 'Briefing de site', kind: 'briefing', descricao: 'Escopo, páginas e referências do site.', campos: [
    c('texto', 'Nome da empresa', { required: true }), c('opcao', 'Objetivo principal do site', { options: ['Gerar contatos', 'Vender online', 'Apresentar a empresa', 'Portfólio'], required: true }),
    c('multipla', 'Páginas necessárias', { options: ['Home', 'Sobre', 'Serviços', 'Blog', 'Contato', 'Loja', 'Portfólio'] }),
    c('link', 'Site atual (se houver)'), c('paragrafo', 'Sites de referência (cole os links e diga o que gosta)'), c('sim_nao', 'Já tem domínio e hospedagem?'), c('data', 'Prazo desejado'),
  ] },
  { nome: 'Solicitação de demanda', kind: 'solicitacao', descricao: 'Para o cliente pedir uma peça ou ajuste.', campos: [
    c('opcao', 'Tipo de pedido', { options: ['Post/arte', 'Vídeo', 'Ajuste em peça', 'Campanha de anúncio', 'Outro'], required: true }),
    c('paragrafo', 'Descreva o que precisa', { required: true }), c('data', 'Para quando?'), c('link', 'Link de referência ou arquivos'),
  ] },
  { nome: 'Onboarding de cliente', kind: 'onboarding', descricao: 'Dados e acessos para começar o trabalho.', campos: [
    c('secao', 'Dados da empresa'), c('texto', 'Razão social', { required: true }), c('texto', 'CNPJ'), c('texto', 'Responsável pelas aprovações', { required: true }),
    c('email', 'E-mail do responsável', { required: true }), c('telefone', 'WhatsApp do responsável', { required: true }),
    c('secao', 'Acessos'), c('sim_nao', 'Já liberou o acesso ao Gerenciador de Negócios da Meta?'), c('sim_nao', 'Já liberou o acesso ao Google Ads/Analytics?'),
    c('paragrafo', 'Observações sobre acessos', { help: 'Não escreva senhas aqui: elas são combinadas pelo cofre de senhas do sistema.' }),
  ] },
]

export function camposDoModelo(m: (typeof MODELOS)[number]): Campo[] {
  const ids: string[] = []
  return m.campos.map((x) => { const id = idCampo(x.label, ids); ids.push(id); return { ...x, id } })
}
