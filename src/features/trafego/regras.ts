/** Regras do Tráfego pago (puras, testadas em regras.test.ts). Dinheiro em centavos. */
import { paraCentavos } from '@/lib/format'

export type PlataformaAds = 'meta' | 'google'
export type StatusCampanha = 'rascunho' | 'em_revisao' | 'aprovada' | 'no_ar' | 'pausada' | 'encerrada'

export const PLATAFORMAS_ADS: Record<PlataformaAds, { nome: string; descricao: string }> = {
  meta: { nome: 'Meta Ads', descricao: 'Facebook · Instagram · Messenger · WhatsApp' },
  google: { nome: 'Google Ads', descricao: 'Pesquisa · Display · YouTube · Performance Max · Shopping' },
}

export const STATUS_CAMPANHA: { id: StatusCampanha; nome: string; variante: 'neutral' | 'info' | 'default' | 'success' | 'danger' }[] = [
  { id: 'rascunho', nome: 'Rascunho', variante: 'neutral' },
  { id: 'em_revisao', nome: 'Em revisão', variante: 'info' },
  { id: 'aprovada', nome: 'Aprovada', variante: 'default' },
  { id: 'no_ar', nome: 'No ar', variante: 'success' },
  { id: 'pausada', nome: 'Pausada', variante: 'info' },
  { id: 'encerrada', nome: 'Encerrada', variante: 'neutral' },
]
export const statusCampanha = (s: string) => STATUS_CAMPANHA.find((x) => x.id === s) ?? STATUS_CAMPANHA[0]

export const OBJETIVOS: Record<PlataformaAds, string[]> = {
  meta: ['Reconhecimento', 'Tráfego', 'Engajamento', 'Leads', 'Promoção do app', 'Vendas'],
  google: ['Vendas', 'Leads', 'Tráfego do site', 'Consideração de marca', 'Alcance e reconhecimento', 'Promoção de app', 'Visitas à loja'],
}
export const TIPOS_GOOGLE = ['Pesquisa', 'Display', 'Vídeo', 'Performance Max', 'Shopping', 'Demand Gen']

/* ------------------------------------------------------------------ Campos do rascunho */

export interface Campo {
  chave: string
  rotulo: string
  tipo?: 'texto' | 'longo' | 'opcoes' | 'url' | 'numero'
  opcoes?: string[]
  limite?: number
  dica?: string
  largo?: boolean
}
export interface Secao {
  titulo: string
  campos: Campo[]
}

/** Seções do rascunho por plataforma (e tipo, no Google). Os campos principais (nome, orçamento, datas) ficam fora de `fields`. */
export function secoes(p: PlataformaAds, tipoGoogle: string): Secao[] {
  if (p === 'meta')
    return [
      { titulo: 'Público e entrega', campos: [
        { chave: 'adset', rotulo: 'Nome do conjunto de anúncios', largo: true },
        { chave: 'location', rotulo: 'Localização', dica: 'Ex.: São Paulo + 20 km' },
        { chave: 'age', rotulo: 'Faixa etária', dica: 'Ex.: 25-45' },
        { chave: 'gender', rotulo: 'Gênero', tipo: 'opcoes', opcoes: ['Todos', 'Mulheres', 'Homens'] },
        { chave: 'placements', rotulo: 'Posicionamentos', tipo: 'opcoes', opcoes: ['Automáticos (Advantage+)', 'Feed', 'Stories e Reels', 'Manual'] },
        { chave: 'interests', rotulo: 'Interesses / comportamentos', tipo: 'longo', largo: true },
        { chave: 'customAudience', rotulo: 'Públicos personalizados / semelhantes', largo: true },
        { chave: 'excludedAudience', rotulo: 'Públicos excluídos', largo: true },
      ] },
      { titulo: 'Destino e mensuração', campos: [
        { chave: 'page', rotulo: 'Página do Facebook' },
        { chave: 'instagram', rotulo: 'Conta do Instagram' },
        { chave: 'destination', rotulo: 'Destino', tipo: 'opcoes', opcoes: ['Site', 'WhatsApp', 'Formulário instantâneo', 'Direct do Instagram', 'Ligação'] },
        { chave: 'url', rotulo: 'URL de destino', tipo: 'url' },
        { chave: 'whatsapp', rotulo: 'WhatsApp' },
        { chave: 'formId', rotulo: 'Formulário instantâneo' },
        { chave: 'pixel', rotulo: 'Pixel / conjunto de dados' },
        { chave: 'event', rotulo: 'Evento de conversão', tipo: 'opcoes', opcoes: ['Lead', 'Compra', 'Contato', 'Cadastro', 'Adicionar ao carrinho', 'Visualização de conteúdo'] },
        { chave: 'utm', rotulo: 'Parâmetros UTM', largo: true, dica: 'utm_source=meta&utm_medium=cpc&utm_campaign=…' },
      ] },
      { titulo: 'Anúncio', campos: [
        { chave: 'format', rotulo: 'Formato', tipo: 'opcoes', opcoes: ['Imagem única', 'Vídeo', 'Carrossel', 'Coleção'] },
        { chave: 'cta', rotulo: 'Botão (CTA)', tipo: 'opcoes', opcoes: ['Saiba mais', 'Enviar mensagem', 'Cadastre-se', 'Comprar agora', 'Fale conosco', 'Obter oferta', 'Agendar'] },
        { chave: 'primaryText', rotulo: 'Texto principal', tipo: 'longo', limite: 2200, largo: true },
        { chave: 'headline', rotulo: 'Título', limite: 40 },
        { chave: 'description', rotulo: 'Descrição', limite: 30 },
      ] },
    ]
  const base: Secao[] = [
    { titulo: 'Segmentação', campos: [
      { chave: 'location', rotulo: 'Localização' },
      { chave: 'language', rotulo: 'Idioma', tipo: 'opcoes', opcoes: ['Português', 'Inglês', 'Espanhol', 'Todos'] },
      { chave: 'network', rotulo: 'Redes', tipo: 'opcoes', opcoes: ['Somente Pesquisa Google', 'Pesquisa + parceiros', 'Rede de Display', 'YouTube'] },
      { chave: 'devices', rotulo: 'Dispositivos', tipo: 'opcoes', opcoes: ['Todos', 'Celulares', 'Computadores', 'Tablets'] },
      { chave: 'schedule', rotulo: 'Programação de anúncios', largo: true, dica: 'Ex.: seg-sex 8h-20h' },
      { chave: 'conversion', rotulo: 'Ação de conversão', largo: true },
    ] },
  ]
  const anuncio: Record<string, Campo[]> = {
    Pesquisa: [
      { chave: 'adgroup', rotulo: 'Grupo de anúncios', largo: true },
      { chave: 'keywords', rotulo: 'Palavras-chave (uma por linha)', tipo: 'longo', largo: true },
      { chave: 'negativeKeywords', rotulo: 'Palavras negativas', tipo: 'longo', largo: true },
      { chave: 'headline', rotulo: 'Título 1', limite: 30 }, { chave: 'headline2', rotulo: 'Título 2', limite: 30 }, { chave: 'headline3', rotulo: 'Título 3', limite: 30 },
      { chave: 'description', rotulo: 'Descrição 1', limite: 90, largo: true }, { chave: 'description2', rotulo: 'Descrição 2', limite: 90, largo: true },
      { chave: 'path1', rotulo: 'Caminho 1', limite: 15 }, { chave: 'path2', rotulo: 'Caminho 2', limite: 15 },
      { chave: 'sitelinks', rotulo: 'Sitelinks', tipo: 'longo', largo: true }, { chave: 'callouts', rotulo: 'Frases de destaque', tipo: 'longo', largo: true },
    ],
    Display: [
      { chave: 'headline', rotulo: 'Título curto', limite: 30 }, { chave: 'longHeadline', rotulo: 'Título longo', limite: 90 },
      { chave: 'description', rotulo: 'Descrição', limite: 90, largo: true }, { chave: 'businessName', rotulo: 'Nome da empresa', limite: 25 },
      { chave: 'media', rotulo: 'Imagens (links ou criativo)', largo: true },
    ],
    Vídeo: [{ chave: 'youtube', rotulo: 'Vídeo do YouTube (URL)', tipo: 'url', largo: true }, { chave: 'headline', rotulo: 'Título', limite: 30 }, { chave: 'cta', rotulo: 'Chamada', limite: 10 }],
    'Performance Max': [
      { chave: 'assetGroup', rotulo: 'Grupo de recursos', largo: true }, { chave: 'headline', rotulo: 'Títulos (até 15, um por linha)', tipo: 'longo', largo: true },
      { chave: 'longHeadline', rotulo: 'Título longo', limite: 90, largo: true }, { chave: 'description', rotulo: 'Descrições (um por linha)', tipo: 'longo', largo: true },
      { chave: 'businessName', rotulo: 'Nome da empresa', limite: 25 }, { chave: 'logo', rotulo: 'Logotipo' }, { chave: 'media', rotulo: 'Imagens / vídeos', largo: true },
    ],
    Shopping: [{ chave: 'merchant', rotulo: 'ID do Merchant Center' }, { chave: 'feed', rotulo: 'Feed de produtos' }],
    'Demand Gen': [{ chave: 'headline', rotulo: 'Título', limite: 40 }, { chave: 'description', rotulo: 'Descrição', limite: 90, largo: true }, { chave: 'businessName', rotulo: 'Nome da empresa', limite: 25 }, { chave: 'media', rotulo: 'Imagens / vídeos', largo: true }],
  }
  return [...base, { titulo: 'Anúncio', campos: [{ chave: 'url', rotulo: 'URL final', tipo: 'url', largo: true }, ...(anuncio[tipoGoogle] ?? anuncio.Pesquisa)] }]
}

export interface RascunhoBase {
  platform: PlataformaAds
  name: string
  campaign_type: string
  budget: number
  start_date: string | null
  end_date: string | null
  ad_account: string
  client_id: string
  fields: Record<string, string>
}

/** O que falta para o rascunho estar completo (igual ao Lovable, mais as datas e a URL). */
export function pendencias(c: RascunhoBase): string[] {
  const f = c.fields
  const falta: string[] = []
  const exigir = (ok: unknown, rotulo: string) => { if (!ok || (typeof ok === 'string' && !ok.trim())) falta.push(rotulo) }
  exigir(c.name, 'Nome da campanha')
  exigir(c.client_id, 'Cliente')
  exigir(c.ad_account, 'ID da conta de anúncios')
  if (c.budget <= 0) falta.push('Orçamento maior que zero')
  exigir(c.start_date, 'Data de início')
  if (c.platform === 'meta') {
    for (const [k, r] of [['adset', 'Nome do conjunto'], ['page', 'Página do Facebook'], ['primaryText', 'Texto principal'], ['headline', 'Título']] as const) exigir(f[k], r)
    if ((f.destination ?? 'Site') === 'Site') exigir(f.url, 'URL de destino')
    if (f.destination === 'WhatsApp') exigir(f.whatsapp, 'WhatsApp')
    if (f.destination === 'Formulário instantâneo') exigir(f.formId, 'Formulário instantâneo')
  } else {
    exigir(f.url, 'URL final')
    const t = c.campaign_type || 'Pesquisa'
    const req: Record<string, [string, string][]> = {
      Pesquisa: [['adgroup', 'Grupo de anúncios'], ['keywords', 'Palavras-chave'], ['headline', 'Título 1'], ['headline2', 'Título 2'], ['headline3', 'Título 3'], ['description', 'Descrição 1'], ['description2', 'Descrição 2']],
      Display: [['headline', 'Título'], ['description', 'Descrição'], ['media', 'Imagem'], ['businessName', 'Nome da empresa']],
      Vídeo: [['youtube', 'Vídeo do YouTube'], ['headline', 'Título']],
      'Performance Max': [['assetGroup', 'Grupo de recursos'], ['headline', 'Títulos'], ['longHeadline', 'Título longo'], ['description', 'Descrições'], ['media', 'Imagens'], ['logo', 'Logotipo'], ['businessName', 'Nome da empresa']],
      Shopping: [['merchant', 'ID do Merchant Center'], ['feed', 'Feed de produtos']],
      'Demand Gen': [['headline', 'Título'], ['description', 'Descrição'], ['media', 'Imagens'], ['businessName', 'Nome da empresa']],
    }
    for (const [k, r] of req[t] ?? []) exigir(f[k], r)
  }
  if (c.end_date && c.start_date && c.end_date < c.start_date) falta.push('Término depois do início')
  for (const k of ['url', 'youtube']) if (f[k] && !/^https?:\/\/\S+$/.test(f[k])) falta.push(`${k === 'url' ? 'URL' : 'Vídeo'} deve começar com https://`)
  return falta
}

/* ------------------------------------------------------------------ Métricas */

export interface Totais {
  spend: number
  impressions: number
  clicks: number
  leads: number
  sales: number
  revenue: number
}
export const somar = (rs: Partial<Totais>[]): Totais =>
  rs.reduce<Totais>((t, r) => ({
    spend: t.spend + Number(r.spend ?? 0), impressions: t.impressions + Number(r.impressions ?? 0), clicks: t.clicks + Number(r.clicks ?? 0),
    leads: t.leads + Number(r.leads ?? 0), sales: t.sales + Number(r.sales ?? 0), revenue: t.revenue + Number(r.revenue ?? 0),
  }), { spend: 0, impressions: 0, clicks: 0, leads: 0, sales: 0, revenue: 0 })

/** CTR (%), CPC, CPM e CPL em centavos, ROAS (x). null quando não dá para calcular (divisão por zero). */
export function metricas(t: Totais) {
  const div = (a: number, b: number) => (b > 0 ? a / b : null)
  return {
    ctr: div(t.clicks * 100, t.impressions),
    cpc: div(t.spend, t.clicks),
    cpm: div(t.spend * 1000, t.impressions),
    cpl: div(t.spend, t.leads),
    roas: div(t.revenue, t.spend),
    conversao: div(t.leads * 100, t.clicks),
  }
}

/**
 * Importa resultados colados da planilha/gerenciador: uma linha por dia,
 * "data; investimento; impressões; cliques; leads; vendas; receita" (separador ; ou tab; vendas e receita opcionais).
 * Data em DD/MM/AAAA ou AAAA-MM-DD. Valores em reais com vírgula. Linha de cabeçalho é ignorada.
 */
export function lerResultadosColados(texto: string): { linhas: ({ day: string } & Totais)[]; erros: string[] } {
  const linhas: ({ day: string } & Totais)[] = []
  const erros: string[] = []
  const inteiro = (s: string | undefined) => {
    const v = (s ?? '').replace(/\./g, '').trim()
    return v === '' ? 0 : /^\d+$/.test(v) ? Number(v) : NaN
  }
  texto.split(/\r?\n/).forEach((bruta, i) => {
    const l = bruta.trim()
    if (!l) return
    const c = l.split(/\t|;/).map((x) => x.trim())
    let day = c[0]
    const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(day)
    if (br) day = `${br[3]}-${br[2]}-${br[1]}`
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
      if (i === 0) return // cabeçalho
      erros.push(`Linha ${i + 1}: data inválida "${c[0]}".`)
      return
    }
    const spend = paraCentavos(c[1] || '0')
    const revenue = paraCentavos(c[6] || '0')
    const nums = [inteiro(c[2]), inteiro(c[3]), inteiro(c[4]), inteiro(c[5])]
    if (spend === null || revenue === null || nums.some(Number.isNaN)) {
      erros.push(`Linha ${i + 1}: números inválidos.`)
      return
    }
    const [impressions, clicks, leads, sales] = nums
    if (impressions > 0 && clicks > impressions) {
      erros.push(`Linha ${i + 1}: mais cliques que impressões.`)
      return
    }
    linhas.push({ day, spend, impressions, clicks, leads, sales, revenue })
  })
  return { linhas, erros }
}
