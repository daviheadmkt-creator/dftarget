/** Regras de Projetos, Tarefas e Agenda (puras, testadas em regras.test.ts). */

export type EtapaTarefa = 'a_fazer' | 'em_andamento' | 'em_revisao' | 'concluida'
export type Prioridade = 'baixa' | 'normal' | 'alta' | 'urgente'
export type SituacaoProjeto = 'planejamento' | 'em_andamento' | 'pausado' | 'concluido' | 'cancelado'
export type TipoProjeto = 'site' | 'landing_page' | 'trafego' | 'social_media' | 'identidade_visual' | 'video' | 'consultoria' | 'outro'
export type TipoEvento = 'reuniao' | 'gravacao' | 'entrega' | 'evento' | 'pessoal' | 'outro'

export const ETAPAS_TAREFA: { id: EtapaTarefa; nome: string; cor: string }[] = [
  { id: 'a_fazer', nome: 'A fazer', cor: 'text-muted-foreground' },
  { id: 'em_andamento', nome: 'Em andamento', cor: 'text-primary' },
  { id: 'em_revisao', nome: 'Em revisão', cor: 'text-warning' },
  { id: 'concluida', nome: 'Concluída', cor: 'text-success' },
]
export const nomeEtapaTarefa = (e: string) => ETAPAS_TAREFA.find((x) => x.id === e)?.nome ?? e

export const PRIORIDADES: { id: Prioridade; nome: string }[] = [
  { id: 'baixa', nome: 'Baixa' },
  { id: 'normal', nome: 'Normal' },
  { id: 'alta', nome: 'Alta' },
  { id: 'urgente', nome: 'Urgente' },
]
export const nomePrioridade = (p: string) => PRIORIDADES.find((x) => x.id === p)?.nome ?? p
const PESO_PRIORIDADE: Record<Prioridade, number> = { urgente: 0, alta: 1, normal: 2, baixa: 3 }

export const SITUACOES_PROJETO: { id: SituacaoProjeto; nome: string; variante: 'default' | 'success' | 'neutral' | 'danger' | 'info' }[] = [
  { id: 'planejamento', nome: 'Planejamento', variante: 'neutral' },
  { id: 'em_andamento', nome: 'Em andamento', variante: 'default' },
  { id: 'pausado', nome: 'Pausado', variante: 'info' },
  { id: 'concluido', nome: 'Concluído', variante: 'success' },
  { id: 'cancelado', nome: 'Cancelado', variante: 'danger' },
]
export const TIPOS_PROJETO: { id: TipoProjeto; nome: string }[] = [
  { id: 'site', nome: 'Site' },
  { id: 'landing_page', nome: 'Landing page' },
  { id: 'trafego', nome: 'Tráfego pago' },
  { id: 'social_media', nome: 'Social media' },
  { id: 'identidade_visual', nome: 'Identidade visual' },
  { id: 'video', nome: 'Vídeo' },
  { id: 'consultoria', nome: 'Consultoria' },
  { id: 'outro', nome: 'Outro' },
]
export const TIPOS_EVENTO: { id: TipoEvento; nome: string; cor: string }[] = [
  { id: 'reuniao', nome: 'Reunião', cor: 'bg-tile-1' },
  { id: 'gravacao', nome: 'Gravação', cor: 'bg-tile-4' },
  { id: 'entrega', nome: 'Entrega', cor: 'bg-success' },
  { id: 'evento', nome: 'Evento', cor: 'bg-tile-3' },
  { id: 'pessoal', nome: 'Pessoal', cor: 'bg-muted-foreground' },
  { id: 'outro', nome: 'Outro', cor: 'bg-tile-2' },
]

export interface TarefaBase {
  stage: EtapaTarefa
  due_date: string | null
  priority: Prioridade
}

export const atrasada = (t: TarefaBase, hoje: string) => Boolean(t.due_date && t.due_date < hoje && t.stage !== 'concluida')

export function contagemTarefas(ts: TarefaBase[], hoje: string) {
  return {
    abertas: ts.filter((t) => t.stage !== 'concluida').length,
    andamento: ts.filter((t) => t.stage === 'em_andamento').length,
    atrasadas: ts.filter((t) => atrasada(t, hoje)).length,
    concluidas: ts.filter((t) => t.stage === 'concluida').length,
  }
}

/** Ordem de trabalho: abertas primeiro, depois prioridade, depois prazo (sem prazo por último). */
export function ordenarTarefas<T extends TarefaBase>(ts: T[]): T[] {
  return [...ts].sort(
    (a, b) =>
      Number(a.stage === 'concluida') - Number(b.stage === 'concluida') ||
      PESO_PRIORIDADE[a.priority] - PESO_PRIORIDADE[b.priority] ||
      (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'),
  )
}

/** Progresso do projeto (0–100) pelas tarefas concluídas. */
export function progresso(ts: { stage: EtapaTarefa }[]) {
  if (!ts.length) return 0
  return Math.round((ts.filter((t) => t.stage === 'concluida').length / ts.length) * 100)
}

/** Projeto atrasado: prazo vencido e ainda não concluído/cancelado. */
export const projetoAtrasado = (p: { status: SituacaoProjeto; due_date: string | null }, hoje: string) =>
  Boolean(p.due_date && p.due_date < hoje && p.status !== 'concluido' && p.status !== 'cancelado')

/* ------------------------------------------------------------------ Agenda */

export type OrigemItem = 'evento' | 'tarefa' | 'projeto' | 'crm'
export interface ItemAgenda {
  id: string
  origem: OrigemItem
  titulo: string
  /** AAAA-MM-DD (dia local) */
  dia: string
  /** HH:MM (vazio = dia inteiro / prazo) */
  hora: string
  cor: string
  concluido: boolean
  refId: string
}

/** Converte instante ISO em dia/hora de São Paulo. */
export function diaHoraSP(iso: string) {
  const d = new Date(iso)
  const dia = d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  const hora = d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo', hourCycle: 'h23' })
  return { dia, hora }
}

export function montarAgenda(fontes: {
  eventos: { id: string; title: string; kind: TipoEvento; starts_at: string; all_day: boolean }[]
  tarefas: { id: string; title: string; due_date: string | null; stage: EtapaTarefa }[]
  projetos: { id: string; name: string; due_date: string | null; status: SituacaoProjeto }[]
  atividades: { id: string; deal_id: string; type: string; description: string; due_at: string | null; done_at: string | null }[]
}): ItemAgenda[] {
  const itens: ItemAgenda[] = []
  for (const e of fontes.eventos) {
    const { dia, hora } = diaHoraSP(e.starts_at)
    itens.push({ id: `e-${e.id}`, origem: 'evento', titulo: e.title, dia, hora: e.all_day ? '' : hora, cor: TIPOS_EVENTO.find((t) => t.id === e.kind)?.cor ?? 'bg-tile-1', concluido: false, refId: e.id })
  }
  for (const t of fontes.tarefas)
    if (t.due_date) itens.push({ id: `t-${t.id}`, origem: 'tarefa', titulo: t.title, dia: t.due_date, hora: '', cor: 'bg-warning', concluido: t.stage === 'concluida', refId: t.id })
  for (const p of fontes.projetos)
    if (p.due_date && p.status !== 'cancelado')
      itens.push({ id: `p-${p.id}`, origem: 'projeto', titulo: `Entrega: ${p.name}`, dia: p.due_date, hora: '', cor: 'bg-success', concluido: p.status === 'concluido', refId: p.id })
  for (const a of fontes.atividades)
    if (a.due_at) {
      const { dia, hora } = diaHoraSP(a.due_at)
      itens.push({ id: `c-${a.id}`, origem: 'crm', titulo: `${a.type}: ${a.description}`, dia, hora, cor: 'bg-tile-3', concluido: Boolean(a.done_at), refId: a.deal_id })
    }
  return itens.sort((a, b) => a.dia.localeCompare(b.dia) || (a.hora || '00:00').localeCompare(b.hora || '00:00'))
}

/** Grade do mês (semanas começando no domingo), com dias de fora do mês para completar. */
export function gradeMes(mes: string): { dia: string; doMes: boolean }[][] {
  const [a, m] = mes.split('-').map(Number)
  const primeiro = new Date(Date.UTC(a, m - 1, 1))
  const inicio = new Date(primeiro)
  inicio.setUTCDate(1 - primeiro.getUTCDay())
  const semanas: { dia: string; doMes: boolean }[][] = []
  const cursor = new Date(inicio)
  do {
    const semana = []
    for (let i = 0; i < 7; i++) {
      semana.push({ dia: cursor.toISOString().slice(0, 10), doMes: cursor.getUTCMonth() === m - 1 })
      cursor.setUTCDate(cursor.getUTCDate() + 1)
    }
    semanas.push(semana)
  } while (cursor.getUTCMonth() === m - 1)
  return semanas
}

export function somarMes(mes: string, n: number) {
  const [a, m] = mes.split('-').map(Number)
  const d = new Date(Date.UTC(a, m - 1 + n, 1))
  return d.toISOString().slice(0, 7)
}

/* ------------------------------------------------------------------ Etiquetas, capas e Gantt */

export type CorEtiqueta = 'primary' | 'success' | 'warning' | 'destructive' | 'info' | 'tile-1' | 'tile-2' | 'tile-3' | 'tile-4' | 'muted'
/** Paleta da própria identidade do sistema (classes Tailwind fixas para o build encontrar). */
export const CORES: { id: CorEtiqueta; nome: string; fundo: string; suave: string }[] = [
  { id: 'primary', nome: 'Azul', fundo: 'bg-primary', suave: 'bg-primary/15 text-primary' },
  { id: 'success', nome: 'Verde', fundo: 'bg-success', suave: 'bg-success/15 text-success' },
  { id: 'warning', nome: 'Amarelo', fundo: 'bg-warning', suave: 'bg-warning/20 text-foreground' },
  { id: 'destructive', nome: 'Vermelho', fundo: 'bg-destructive', suave: 'bg-destructive/15 text-destructive' },
  { id: 'info', nome: 'Ciano', fundo: 'bg-info', suave: 'bg-info/15 text-info' },
  { id: 'tile-1', nome: 'Índigo', fundo: 'bg-tile-1', suave: 'bg-tile-1/15 text-foreground' },
  { id: 'tile-2', nome: 'Laranja', fundo: 'bg-tile-2', suave: 'bg-tile-2/15 text-foreground' },
  { id: 'tile-3', nome: 'Roxo', fundo: 'bg-tile-3', suave: 'bg-tile-3/15 text-foreground' },
  { id: 'tile-4', nome: 'Rosa', fundo: 'bg-tile-4', suave: 'bg-tile-4/15 text-foreground' },
  { id: 'muted', nome: 'Cinza', fundo: 'bg-muted-foreground', suave: 'bg-muted text-muted-foreground' },
]
export const cor = (id: string | null | undefined) => CORES.find((c) => c.id === id) ?? CORES[0]

const DIA_MS = 86_400_000
const t0 = (iso: string) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)))
export const diasEntre = (de: string, ate: string) => Math.round((t0(ate) - t0(de)) / DIA_MS)
export const somarDiasIso = (iso: string, n: number) => new Date(t0(iso) + n * DIA_MS).toISOString().slice(0, 10)

export interface ItemGantt {
  id: string
  titulo: string
  inicio: string | null
  fim: string | null
}

/** Datas efetivas da barra: sem início usa o prazo (1 dia); sem prazo usa o início. null se não tiver datas. */
export function datasBarra(i: ItemGantt): { inicio: string; fim: string } | null {
  const inicio = i.inicio ?? i.fim
  const fim = i.fim ?? i.inicio
  if (!inicio || !fim) return null
  return inicio <= fim ? { inicio, fim } : { inicio: fim, fim: inicio }
}

/** Janela do gráfico: do primeiro ao último dia (com folga), sempre incluindo hoje. */
export function janelaGantt(itens: ItemGantt[], hoje: string, folga = 2) {
  const datas = itens.map(datasBarra).filter((d): d is { inicio: string; fim: string } => !!d)
  let de = datas.reduce((m, d) => (d.inicio < m ? d.inicio : m), hoje)
  let ate = datas.reduce((m, d) => (d.fim > m ? d.fim : m), hoje)
  de = somarDiasIso(de, -folga)
  ate = somarDiasIso(ate, folga)
  return { de, ate, dias: diasEntre(de, ate) + 1 }
}

/** Posição da barra em % da janela. */
export function posicaoBarra(d: { inicio: string; fim: string }, janela: { de: string; dias: number }) {
  const esquerda = (diasEntre(janela.de, d.inicio) / janela.dias) * 100
  const largura = ((diasEntre(d.inicio, d.fim) + 1) / janela.dias) * 100
  return { esquerda, largura }
}
