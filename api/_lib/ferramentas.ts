/**
 * Ferramentas que o assistente pode usar. Cada uma roda com o login de quem pergunta (ver banco.ts):
 * o assistente nunca enxerga nem altera nada que a pessoa não pudesse ver ou alterar pelas telas.
 * As ações que mudam dados ficam registradas em `acoes` (mostradas na conversa e gravadas no uso).
 */
import { betaZodTool } from '@anthropic-ai/sdk/helpers/beta/zod'
import { z } from 'zod/v4'
import type { Banco, Filtro } from './banco'

export type Acao = { ferramenta: string; resumo: string; link: string }
export type Contexto = { org: string; hoje: string }

const ETAPAS_TAREFA = ['a_fazer', 'em_andamento', 'em_revisao', 'concluida'] as const
const PRIORIDADES = ['baixa', 'normal', 'alta', 'urgente'] as const
const ETAPAS_NEGOCIO = ['prospeccao', 'contato', 'qualificado', 'proposta', 'negociacao', 'ganho', 'perdido'] as const
const STATUS_PROJETO = ['planejamento', 'em_andamento', 'pausado', 'concluido', 'cancelado'] as const

const uuid = () => z.string().uuid()
const data = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use o formato AAAA-MM-DD')
const limite = () => z.number().int().min(1).max(50).optional().describe('Máximo de itens (padrão 25)')

/** texto de busca seguro para ilike (sem curingas do usuário) */
export const termoBusca = (t: string) => `%${t.trim().replace(/[\\%_]/g, (c) => `\\${c}`).slice(0, 100)}%`

const MAX_RESULTADO = 20_000
/** resultado das ferramentas em JSON, cortado para não estourar o contexto */
export function resultado(valor: unknown): string {
  const s = JSON.stringify(valor ?? null)
  return s.length > MAX_RESULTADO ? `${s.slice(0, MAX_RESULTADO)}… (resultado cortado; refine a busca)` : s
}

const COLS_TAREFA = 'id, title, stage, priority, due_date, owner_id, project_id, department_id, completed_at'

export function criarFerramentas(banco: Banco, ctx: Contexto, acoes: Acao[]) {
  const registrar = (ferramenta: string, resumo: string, link: string) => acoes.push({ ferramenta, resumo, link })

  return [
    // ------------------------------------------------------------------ consultas
    betaZodTool({
      name: 'resumo_geral',
      description: 'Painel da agência: tarefas por etapa e atrasadas, projetos, funil comercial, financeiro do mês (se a pessoa tiver acesso), criativos e campanhas. Bom ponto de partida para perguntas gerais.',
      inputSchema: z.object({}),
      run: async () => resultado(await banco.rpc('dashboard_summary', { _org: ctx.org })),
    }),
    betaZodTool({
      name: 'buscar_tarefas',
      description: 'Lista tarefas com filtros. "atrasadas" = prazo antes de hoje e não concluída; "abertas" = não concluídas. Devolve ids de responsável e projeto (use equipe/buscar_projetos para nomes).',
      inputSchema: z.object({
        texto: z.string().max(100).optional().describe('Parte do título'),
        etapa: z.enum(ETAPAS_TAREFA).optional(),
        situacao: z.enum(['abertas', 'atrasadas', 'vencem_hoje', 'todas']).optional().describe('Padrão: abertas'),
        responsavel_id: uuid().optional(),
        projeto_id: uuid().optional(),
        limite: limite(),
      }),
      run: async (e) => {
        const f: Filtro[] = [['eq', 'organization_id', ctx.org]]
        const sit = e.situacao ?? 'abertas'
        if (sit !== 'todas') f.push(['neq', 'stage', 'concluida'])
        if (sit === 'atrasadas') f.push(['lt', 'due_date', ctx.hoje])
        if (sit === 'vencem_hoje') f.push(['eq', 'due_date', ctx.hoje])
        if (e.etapa) f.push(['eq', 'stage', e.etapa])
        if (e.texto) f.push(['ilike', 'title', termoBusca(e.texto)])
        if (e.responsavel_id) f.push(['eq', 'owner_id', e.responsavel_id])
        if (e.projeto_id) f.push(['eq', 'project_id', e.projeto_id])
        return resultado(await banco.listar('tasks', COLS_TAREFA, { filtros: f, ordem: ['due_date', true], limite: e.limite ?? 25 }))
      },
    }),
    betaZodTool({
      name: 'ver_tarefa',
      description: 'Detalhes de uma tarefa: descrição e checklist.',
      inputSchema: z.object({ id: uuid() }),
      run: async ({ id }) => {
        const [t] = await banco.listar('tasks', `${COLS_TAREFA}, description, start_date`, { filtros: [['eq', 'organization_id', ctx.org], ['eq', 'id', id]], limite: 1 })
        if (!t) throw new Error('Tarefa não encontrada (ou sem acesso).')
        const checklist = await banco.listar('task_checklist_items', 'text, done', { filtros: [['eq', 'task_id', id]], ordem: ['position', true] })
        return resultado({ ...t, checklist })
      },
    }),
    betaZodTool({
      name: 'buscar_projetos',
      description: 'Lista projetos (nome, status, cliente, gerente, prazos, orçamento em centavos).',
      inputSchema: z.object({ texto: z.string().max(100).optional(), status: z.enum(STATUS_PROJETO).optional(), limite: limite() }),
      run: async (e) => {
        const f: Filtro[] = [['eq', 'organization_id', ctx.org]]
        if (e.status) f.push(['eq', 'status', e.status])
        if (e.texto) f.push(['ilike', 'name', termoBusca(e.texto)])
        return resultado(await banco.listar('projects', 'id, name, kind, status, client_id, manager_id, start_date, due_date, budget', { filtros: f, ordem: ['name', true], limite: e.limite ?? 25 }))
      },
    }),
    betaZodTool({
      name: 'buscar_clientes',
      description: 'Lista clientes (empresa, contato, serviço, mensalidade em centavos, ativo).',
      inputSchema: z.object({ texto: z.string().max(100).optional().describe('Parte do nome da empresa'), ativos: z.boolean().optional(), limite: limite() }),
      run: async (e) => {
        const f: Filtro[] = [['eq', 'organization_id', ctx.org]]
        if (e.ativos !== undefined) f.push(['eq', 'active', e.ativos])
        if (e.texto) f.push(['ilike', 'company', termoBusca(e.texto)])
        return resultado(await banco.listar('clients', 'id, company, contact_name, service, monthly_fee, active, since', { filtros: f, ordem: ['company', true], limite: e.limite ?? 25 }))
      },
    }),
    betaZodTool({
      name: 'visao_cliente',
      description: 'Visão 360 de um cliente: projetos, tarefas, criativos, financeiro, propostas e contratos.',
      inputSchema: z.object({ cliente_id: uuid() }),
      run: async ({ cliente_id }) => resultado(await banco.rpc('client_overview', { _client: cliente_id })),
    }),
    betaZodTool({
      name: 'buscar_negocios',
      description: 'Funil comercial (CRM): negócios com etapa, valor em centavos, probabilidade e previsão de fechamento.',
      inputSchema: z.object({ etapa: z.enum(ETAPAS_NEGOCIO).optional(), texto: z.string().max(100).optional().describe('Título ou empresa'), limite: limite() }),
      run: async (e) => {
        const f: Filtro[] = [['eq', 'organization_id', ctx.org]]
        if (e.etapa) f.push(['eq', 'stage', e.etapa])
        if (e.texto) f.push(['ilike', 'company', termoBusca(e.texto)])
        return resultado(await banco.listar('crm_deals', 'id, title, company, stage, value, billing, probability, expected_close, owner_id', { filtros: f, ordem: ['expected_close', true], limite: e.limite ?? 25 }))
      },
    }),
    betaZodTool({
      name: 'equipe',
      description: 'Pessoas da agência: id, nome, cargo, papel e se está ativa. Use para traduzir ids em nomes e para achar o id de alguém.',
      inputSchema: z.object({}),
      run: async () => {
        const time = await banco.rpc<{ user_id: string; display_name: string; job_title: string; role: string; active: boolean }[]>('organization_team', { _org: ctx.org })
        return resultado((time ?? []).map((p) => ({ id: p.user_id, nome: p.display_name || 'Sem nome', cargo: p.job_title, papel: p.role, ativo: p.active })))
      },
    }),
    betaZodTool({
      name: 'relatorio_periodo',
      description: 'Relatório consolidado de um período (entregas, financeiro, criativos, tráfego, comercial), opcionalmente de um cliente. Valores em centavos.',
      inputSchema: z.object({ de: data(), ate: data(), cliente_id: uuid().optional() }),
      run: async (e) => resultado(await banco.rpc('report_data', { _org: ctx.org, _from: e.de, _to: e.ate, _client: e.cliente_id ?? null })),
    }),
    betaZodTool({
      name: 'produtividade',
      description: 'Horas apontadas, capacidade, custo e gargalos por pessoa no período (timesheet).',
      inputSchema: z.object({ de: data(), ate: data() }),
      run: async (e) => resultado(await banco.rpc('productivity_report', { _org: ctx.org, _from: e.de, _to: e.ate })),
    }),

    // ------------------------------------------------------------------ ações
    betaZodTool({
      name: 'criar_tarefa',
      description: 'Cria uma tarefa. Só use quando a pessoa pedir.',
      inputSchema: z.object({
        titulo: z.string().min(1).max(200),
        descricao: z.string().max(5000).optional(),
        projeto_id: uuid().optional(),
        responsavel_id: uuid().optional(),
        prazo: data().optional(),
        prioridade: z.enum(PRIORIDADES).optional(),
      }),
      run: async (e) => {
        const t = await banco.inserir<{ id: string; title: string }>('tasks', {
          organization_id: ctx.org, title: e.titulo.trim(), description: e.descricao ?? '', project_id: e.projeto_id ?? null,
          owner_id: e.responsavel_id ?? null, due_date: e.prazo ?? null, priority: e.prioridade ?? 'normal',
        }, 'id, title')
        registrar('criar_tarefa', `Tarefa criada: ${t.title}`, `/tarefas?tarefa=${t.id}`)
        return resultado({ criada: t })
      },
    }),
    betaZodTool({
      name: 'atualizar_tarefa',
      description: 'Muda etapa, responsável, prazo, prioridade ou título de uma tarefa. Envie só o que muda; null remove responsável ou prazo. Só use quando a pessoa pedir.',
      inputSchema: z.object({
        id: uuid(),
        etapa: z.enum(ETAPAS_TAREFA).optional(),
        responsavel_id: uuid().nullable().optional(),
        prazo: data().nullable().optional(),
        prioridade: z.enum(PRIORIDADES).optional(),
        titulo: z.string().min(1).max(200).optional(),
      }),
      run: async (e) => {
        const campos: Record<string, unknown> = {}
        if (e.etapa) campos.stage = e.etapa
        if (e.responsavel_id !== undefined) campos.owner_id = e.responsavel_id
        if (e.prazo !== undefined) campos.due_date = e.prazo
        if (e.prioridade) campos.priority = e.prioridade
        if (e.titulo) campos.title = e.titulo.trim()
        if (!Object.keys(campos).length) throw new Error('Nada para alterar.')
        const t = await banco.atualizar<{ id: string; title: string }>('tasks', e.id, campos, COLS_TAREFA)
        if (!t) throw new Error('Tarefa não encontrada ou sem permissão para alterá-la.')
        registrar('atualizar_tarefa', `Tarefa atualizada: ${t.title}`, `/tarefas?tarefa=${t.id}`)
        return resultado({ atualizada: t })
      },
    }),
    betaZodTool({
      name: 'avisar_equipe',
      description: 'Envia um aviso (sininho de notificações) para pessoas da equipe. Só use quando a pessoa pedir.',
      inputSchema: z.object({
        pessoas: z.array(uuid()).min(1).max(50).describe('ids das pessoas (use a ferramenta equipe)'),
        titulo: z.string().min(1).max(200),
        mensagem: z.string().max(900).optional(),
        link: z.string().regex(/^\/[a-z0-9/_?=&-]*$/).optional().describe('Tela do sistema, ex.: /tarefas'),
      }),
      run: async (e) => {
        const n = await banco.rpc<number>('notify_team', { _org: ctx.org, _users: e.pessoas, _title: e.titulo, _body: e.mensagem ?? '', _link: e.link ?? '' })
        registrar('avisar_equipe', `Aviso "${e.titulo}" enviado para ${n} pessoa(s)`, e.link ?? '')
        return resultado({ avisadas: n })
      },
    }),
  ]
}

export const FERRAMENTAS_QUE_ALTERAM = ['criar_tarefa', 'atualizar_tarefa', 'avisar_equipe']
