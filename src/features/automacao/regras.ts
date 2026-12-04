/** Regras de Automação (puras, testadas em regras.test.ts). Espelham o motor do banco. */

export type Gatilho = 'tarefa_criada' | 'tarefa_etapa' | 'tarefa_atrasada' | 'negocio_etapa' | 'criativo_etapa' | 'demanda_recebida' | 'proposta_aceita'
export type TipoAcao = 'criar_tarefa' | 'atribuir' | 'mover_etapa' | 'etiquetar' | 'notificar' | 'mensagem_canal' | 'criar_projeto'

export interface ConfigGatilho { etapa?: string; project_id?: string; department_id?: string; form_id?: string }
export interface Acao {
  tipo: TipoAcao
  titulo?: string
  descricao?: string
  mensagem?: string
  nome?: string
  owner_id?: string
  project_id?: string
  department_id?: string
  label_id?: string
  channel_id?: string
  template_id?: string
  etapa?: string
  prioridade?: string
  prazo_dias?: number
  checklist?: string[]
  user_ids?: string[]
}
export interface Regra {
  id?: string
  name: string
  active: boolean
  trigger_type: Gatilho
  trigger_config: ConfigGatilho
  actions: Acao[]
}

export const GATILHOS: Record<Gatilho, { nome: string; etapas?: { id: string; nome: string }[]; tarefa: boolean }> = {
  tarefa_criada: { nome: 'Quando uma tarefa for criada', tarefa: true },
  tarefa_etapa: { nome: 'Quando uma tarefa mudar de etapa', tarefa: true, etapas: [
    { id: 'a_fazer', nome: 'A fazer' }, { id: 'em_andamento', nome: 'Em andamento' }, { id: 'em_revisao', nome: 'Em revisão' }, { id: 'concluida', nome: 'Concluída' }] },
  tarefa_atrasada: { nome: 'Quando uma tarefa estiver atrasada (verificação diária)', tarefa: true },
  negocio_etapa: { nome: 'Quando um negócio do CRM mudar de etapa', tarefa: false, etapas: [
    { id: 'contato', nome: 'Primeiro contato' }, { id: 'qualificado', nome: 'Reunião agendada' }, { id: 'proposta', nome: 'Proposta enviada' },
    { id: 'negociacao', nome: 'Em negociação' }, { id: 'ganho', nome: 'Ganho' }, { id: 'perdido', nome: 'Perdido' }] },
  criativo_etapa: { nome: 'Quando um criativo mudar de etapa', tarefa: false, etapas: [
    { id: 'revisao_interna', nome: 'Revisão interna' }, { id: 'aguardando_cliente', nome: 'Aguardando cliente' }, { id: 'ajustes', nome: 'Ajustes' },
    { id: 'aprovado', nome: 'Aprovado' }, { id: 'agendado', nome: 'Agendado' }, { id: 'publicado', nome: 'Publicado' }, { id: 'reprovado', nome: 'Reprovado' }] },
  demanda_recebida: { nome: 'Quando chegar uma demanda (formulário respondido)', tarefa: false },
  proposta_aceita: { nome: 'Quando uma proposta for aceita', tarefa: false },
}

export const ACOES: Record<TipoAcao, { nome: string; soTarefa?: boolean }> = {
  criar_tarefa: { nome: 'Criar uma tarefa' },
  atribuir: { nome: 'Atribuir a tarefa a alguém', soTarefa: true },
  mover_etapa: { nome: 'Mover a tarefa de etapa', soTarefa: true },
  etiquetar: { nome: 'Colocar uma etiqueta na tarefa', soTarefa: true },
  notificar: { nome: 'Avisar pessoas (notificação)' },
  mensagem_canal: { nome: 'Mandar mensagem num canal' },
  criar_projeto: { nome: 'Criar projeto do cliente (com modelo)' },
}

/** Ações que fazem sentido para o gatilho escolhido. */
export const acoesPermitidas = (g: Gatilho) =>
  (Object.keys(ACOES) as TipoAcao[]).filter((a) => (!ACOES[a].soTarefa || GATILHOS[g].tarefa) && (a !== 'criar_projeto' || ['negocio_etapa', 'proposta_aceita'].includes(g)))

export const VARIAVEIS = ['{{titulo}}', '{{cliente}}', '{{responsavel}}', '{{projeto}}', '{{etapa}}']

/** Mesma substituição do banco (para pré-visualizar). */
export function aplicarTexto(t: string, ctx: Partial<Record<'titulo' | 'cliente' | 'responsavel' | 'projeto' | 'etapa', string>>) {
  return t.replaceAll('{{titulo}}', ctx.titulo ?? '').replaceAll('{{cliente}}', ctx.cliente ?? '').replaceAll('{{responsavel}}', ctx.responsavel ?? '')
    .replaceAll('{{projeto}}', ctx.projeto ?? '').replaceAll('{{etapa}}', ctx.etapa ?? '')
}

/** Frase da regra ("Quando… então…"). */
export function descrever(r: Regra, nomes: { pessoa?: (id: string) => string; projeto?: (id: string) => string } = {}) {
  const g = GATILHOS[r.trigger_type]
  const etapa = g.etapas?.find((e) => e.id === r.trigger_config.etapa)?.nome
  let q = g.nome.replace(/^Quando /, 'quando ')
  if (etapa) q += ` para "${etapa}"`
  if (r.trigger_config.project_id && nomes.projeto) q += ` no projeto ${nomes.projeto(r.trigger_config.project_id)}`
  const quem = (id?: string) => (id === 'responsavel' ? 'o responsável' : id === 'gerente' ? 'o gerente do projeto' : id && nomes.pessoa ? nomes.pessoa(id) : 'alguém')
  const partes = r.actions.map((a) => {
    switch (a.tipo) {
      case 'criar_tarefa': return `criar a tarefa "${a.titulo ?? ''}"${a.prazo_dias !== undefined ? ` (prazo em ${a.prazo_dias} dia(s))` : ''}${a.owner_id ? ` para ${quem(a.owner_id)}` : ''}`
      case 'atribuir': return `atribuir a ${quem(a.owner_id)}`
      case 'mover_etapa': return `mover para "${GATILHOS.tarefa_etapa.etapas!.find((e) => e.id === a.etapa)?.nome ?? a.etapa}"`
      case 'etiquetar': return 'colocar etiqueta'
      case 'notificar': return `avisar ${(a.user_ids ?? []).map(quem).join(', ') || 'ninguém'}`
      case 'mensagem_canal': return 'mandar mensagem no canal'
      case 'criar_projeto': return 'criar o projeto do cliente'
    }
  })
  return `${q[0].toUpperCase()}${q.slice(1)}, ${partes.join(' e ')}.`
}

/** Problemas antes de salvar (o banco valida de novo). */
export function validarRegra(r: Regra): string[] {
  const e: string[] = []
  if (!r.name.trim()) e.push('Dê um nome à regra.')
  if (!r.actions.length) e.push('Inclua ao menos uma ação.')
  if (r.actions.length > 10) e.push('No máximo 10 ações por regra.')
  for (const a of r.actions) {
    if (!acoesPermitidas(r.trigger_type).includes(a.tipo)) e.push(`"${ACOES[a.tipo].nome}" não combina com este gatilho.`)
    if (a.tipo === 'criar_tarefa' && !a.titulo?.trim()) e.push('Informe o título da tarefa a criar.')
    if (a.tipo === 'notificar' && !a.user_ids?.length) e.push('Escolha quem será avisado.')
    if (a.tipo === 'mensagem_canal' && (!a.channel_id || !a.mensagem?.trim())) e.push('Escolha o canal e escreva a mensagem.')
    if (a.tipo === 'mover_etapa' && !a.etapa) e.push('Escolha a etapa de destino.')
    if (a.tipo === 'atribuir' && !a.owner_id) e.push('Escolha a quem atribuir.')
    if (a.tipo === 'etiquetar' && !a.label_id) e.push('Escolha a etiqueta.')
  }
  return [...new Set(e)]
}

/** Modelos de processo prontos (o usuário ajusta pessoas e canais). */
export const MODELOS_PROCESSO: { nome: string; descricao: string; regra: Omit<Regra, 'active'> }[] = [
  { nome: 'Revisão avisa o gerente', descricao: 'Quando a tarefa vai para revisão, o gerente do projeto é avisado.',
    regra: { name: 'Revisão avisa o gerente', trigger_type: 'tarefa_etapa', trigger_config: { etapa: 'em_revisao' }, actions: [{ tipo: 'notificar', user_ids: ['gerente'], titulo: 'Para revisar: {{titulo}}', mensagem: 'Projeto {{projeto}}' }] } },
  { nome: 'Atraso avisa o responsável', descricao: 'Todo dia, quem tem tarefa atrasada recebe um aviso.',
    regra: { name: 'Atraso avisa o responsável', trigger_type: 'tarefa_atrasada', trigger_config: {}, actions: [{ tipo: 'notificar', user_ids: ['responsavel'], titulo: 'Tarefa atrasada: {{titulo}}', mensagem: 'Projeto {{projeto}}' }] } },
  { nome: 'Criativo aprovado → agendar', descricao: 'Peça aprovada gera a tarefa de agendar a publicação para o responsável.',
    regra: { name: 'Criativo aprovado → agendar', trigger_type: 'criativo_etapa', trigger_config: { etapa: 'aprovado' }, actions: [{ tipo: 'criar_tarefa', titulo: 'Agendar publicação: {{titulo}}', owner_id: 'responsavel', project_id: 'mesmo', prazo_dias: 1, prioridade: 'alta' }] } },
  { nome: 'Cliente pediu ajustes', descricao: 'Ajuste do cliente vira tarefa urgente para o responsável.',
    regra: { name: 'Cliente pediu ajustes', trigger_type: 'criativo_etapa', trigger_config: { etapa: 'ajustes' }, actions: [{ tipo: 'criar_tarefa', titulo: 'Ajustes pedidos: {{titulo}}', owner_id: 'responsavel', project_id: 'mesmo', prazo_dias: 1, prioridade: 'urgente' }] } },
  { nome: 'Venda ganha → onboarding', descricao: 'Negócio ganho cria o projeto de onboarding do cliente (escolha o modelo de escopo).',
    regra: { name: 'Venda ganha → onboarding', trigger_type: 'negocio_etapa', trigger_config: { etapa: 'ganho' }, actions: [{ tipo: 'criar_projeto', nome: 'Onboarding — {{cliente}}' }, { tipo: 'notificar', user_ids: ['responsavel'], titulo: 'Venda ganha: {{cliente}}' }] } },
  { nome: 'Proposta aceita → kickoff', descricao: 'Aceite da proposta cria a tarefa de agendar a reunião de kickoff.',
    regra: { name: 'Proposta aceita → kickoff', trigger_type: 'proposta_aceita', trigger_config: {}, actions: [{ tipo: 'criar_tarefa', titulo: 'Agendar kickoff com {{cliente}}', owner_id: 'responsavel', prazo_dias: 2, checklist: ['Marcar data com o cliente', 'Enviar pauta', 'Pedir acessos'] }] } },
  { nome: 'Demanda recebida → triagem', descricao: 'Cada formulário respondido vira tarefa de triagem.',
    regra: { name: 'Demanda recebida → triagem', trigger_type: 'demanda_recebida', trigger_config: {}, actions: [{ tipo: 'criar_tarefa', titulo: 'Triar demanda: {{titulo}} — {{cliente}}', prazo_dias: 1 }] } },
]
