/** Regras do CRM independentes de tela/banco (testadas em regras.test.ts). */

export type Etapa = 'prospeccao' | 'contato' | 'qualificado' | 'proposta' | 'negociacao' | 'ganho' | 'perdido'
export type Canal = 'E-mail' | 'WhatsApp' | 'Ligação' | 'LinkedIn' | 'Reunião'
export type TipoAtividade = 'Tarefa' | 'Reunião' | 'Ligação' | 'Contato realizado' | 'Lembrete'
export type Cobranca = 'mensal' | 'pontual'

export const ETAPAS: { id: Etapa; nome: string; cor: string }[] = [
  { id: 'prospeccao', nome: 'Novo lead', cor: 'bg-tile-3' },
  { id: 'contato', nome: 'Primeiro contato', cor: 'bg-tile-1' },
  { id: 'qualificado', nome: 'Reunião agendada', cor: 'bg-tile-4' },
  { id: 'proposta', nome: 'Proposta enviada', cor: 'bg-tile-2' },
  { id: 'negociacao', nome: 'Em negociação', cor: 'bg-warning' },
  { id: 'ganho', nome: 'Fechado — ganho', cor: 'bg-success' },
  { id: 'perdido', nome: 'Fechado — perdido', cor: 'bg-destructive' },
]
export const ETAPAS_ABERTAS = ETAPAS.filter((e) => e.id !== 'ganho' && e.id !== 'perdido')
export const nomeEtapa = (e: string) => ETAPAS.find((x) => x.id === e)?.nome ?? e

export const CANAIS: Canal[] = ['E-mail', 'WhatsApp', 'Ligação', 'LinkedIn', 'Reunião']
export const TIPOS_ATIVIDADE: TipoAtividade[] = ['Tarefa', 'Reunião', 'Ligação', 'Contato realizado', 'Lembrete']
export const ORIGENS = ['Indicação', 'Instagram', 'Google', 'Site', 'LinkedIn', 'Evento', 'Prospecção ativa', 'Outros']

export interface PassoModelo {
  day: number
  channel: Canal
  title: string
}

export const MODELOS_CADENCIA: { id: string; nome: string; passos: PassoModelo[] }[] = [
  {
    id: 'padrao',
    nome: 'Padrão — 14 dias',
    passos: [
      { day: 0, channel: 'E-mail', title: 'E-mail de apresentação da agência' },
      { day: 1, channel: 'LinkedIn', title: 'Conexão e mensagem no LinkedIn' },
      { day: 2, channel: 'WhatsApp', title: 'Mensagem de follow-up no WhatsApp' },
      { day: 4, channel: 'Ligação', title: 'Ligação de qualificação' },
      { day: 7, channel: 'E-mail', title: 'Enviar case de sucesso do segmento' },
      { day: 10, channel: 'Reunião', title: 'Agendar diagnóstico gratuito' },
      { day: 14, channel: 'Ligação', title: 'Ligação de última tentativa' },
    ],
  },
  {
    id: 'curta',
    nome: 'Curta — 5 dias',
    passos: [
      { day: 0, channel: 'WhatsApp', title: 'Mensagem de apresentação no WhatsApp' },
      { day: 1, channel: 'Ligação', title: 'Ligação de qualificação' },
      { day: 3, channel: 'E-mail', title: 'Enviar proposta resumida' },
      { day: 5, channel: 'Reunião', title: 'Agendar reunião de fechamento' },
    ],
  },
  {
    id: 'indicacao',
    nome: 'Indicação — contato quente',
    passos: [
      { day: 0, channel: 'Ligação', title: 'Ligar citando quem indicou' },
      { day: 1, channel: 'Reunião', title: 'Reunião de diagnóstico' },
      { day: 3, channel: 'E-mail', title: 'Enviar proposta' },
    ],
  },
  { id: 'nenhuma', nome: 'Sem cadência', passos: [] },
]

/** AAAA-MM-DD + n dias (sem fuso). */
export function somarDias(iso: string, dias: number): string {
  const [a, m, d] = iso.split('-').map(Number)
  const dt = new Date(Date.UTC(a, m - 1, d + dias))
  return dt.toISOString().slice(0, 10)
}

export interface PassoCadencia {
  id: string
  day: number
  channel: Canal
  title: string
  done_at: string | null
}

/** Próximo passo pendente, com a data em que vence. */
export function proximoPasso(inicio: string, passos: PassoCadencia[]) {
  const p = [...passos].sort((a, b) => a.day - b.day).find((x) => !x.done_at)
  return p ? { ...p, vence: somarDias(inicio, p.day) } : null
}

export type SituacaoPasso = 'feito' | 'atrasado' | 'hoje' | 'futuro'
export function situacaoPasso(inicio: string, passo: PassoCadencia, hoje: string): SituacaoPasso {
  if (passo.done_at) return 'feito'
  const vence = somarDias(inicio, passo.day)
  return vence < hoje ? 'atrasado' : vence === hoje ? 'hoje' : 'futuro'
}

export interface NegocioResumo {
  stage: Etapa
  value: number
  billing: Cobranca
  probability: number
  cadence_start: string
  won_at: string | null
  steps: PassoCadencia[]
}

/** Indicadores do funil. */
export function indicadores(negocios: NegocioResumo[], hoje: string) {
  const abertos = negocios.filter((n) => n.stage !== 'ganho' && n.stage !== 'perdido')
  const mes = hoje.slice(0, 7)
  const ganhosMes = negocios.filter((n) => n.stage === 'ganho' && n.won_at?.slice(0, 7) === mes)
  const fechados = negocios.filter((n) => n.stage === 'ganho' || n.stage === 'perdido')
  return {
    abertos: abertos.length,
    valorFunil: abertos.reduce((s, n) => s + n.value, 0),
    /** valor ponderado pela probabilidade */
    previsao: Math.round(abertos.reduce((s, n) => s + (n.value * n.probability) / 100, 0)),
    ganhosMes: ganhosMes.length,
    mrrGanhoMes: ganhosMes.filter((n) => n.billing === 'mensal').reduce((s, n) => s + n.value, 0),
    taxaConversao: fechados.length ? Math.round((negocios.filter((n) => n.stage === 'ganho').length / fechados.length) * 100) : 0,
    cadenciasHoje: abertos.filter((n) => {
      const p = proximoPasso(n.cadence_start, n.steps)
      return p !== null && p.vence <= hoje
    }).length,
  }
}
