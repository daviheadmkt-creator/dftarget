/**
 * Assistente de IA sem gastar tokens: a API da Anthropic é simulada por um fetch falso que devolve
 * respostas roteirizadas, e o banco é um objeto falso que registra as chamadas.
 */
import { describe, expect, it } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import type { Banco, Filtro } from '../../api/_lib/banco'
import { criarFerramentas, termoBusca, resultado, type Acao } from '../../api/_lib/ferramentas'
import { analisarRelatorio, hojeSP, paraApi, responderConversa, validarMensagens } from '../../api/_lib/assistente'

const ORG = '11111111-1111-4111-8111-111111111111'
const T1 = '22222222-2222-4222-8222-222222222222'
const U1 = '33333333-3333-4333-8333-333333333333'

type Chamada = { tipo: string; args: unknown[] }
function bancoFalso(dados: Record<string, unknown[]> = {}) {
  const chamadas: Chamada[] = []
  const banco: Banco = {
    async rpc(fn, args) {
      chamadas.push({ tipo: 'rpc', args: [fn, args] })
      if (fn === 'notify_team') return (args._users as string[]).length as never
      return (dados[fn] ?? {}) as never
    },
    async listar(tabela, colunas, opcoes) {
      chamadas.push({ tipo: 'listar', args: [tabela, colunas, opcoes] })
      return (dados[tabela] ?? []) as never[]
    },
    async inserir(tabela, linha) {
      chamadas.push({ tipo: 'inserir', args: [tabela, linha] })
      return { id: T1, title: linha.title } as never
    },
    async atualizar(tabela, id, campos) {
      chamadas.push({ tipo: 'atualizar', args: [tabela, id, campos] })
      return (id === T1 ? { id, title: 'Layout' } : null) as never
    },
  }
  return { banco, chamadas }
}

const ctx = { org: ORG, hoje: '2026-11-30' }
/** ferramenta pelo nome, com entrada livre (os testes também mandam entradas inválidas) */
const ferramenta = (nome: string, banco: Banco, acoes: Acao[] = []) => {
  const f = criarFerramentas(banco, ctx, acoes).find((x) => x.name === nome)!
  return { run: (e: Record<string, unknown>) => f.run(e as never), parse: (e: unknown) => f.parse(e) }
}

describe('validação e formato', () => {
  it('histórico: começa e termina no usuário, limita tamanho, junta papéis repetidos', () => {
    expect(validarMensagens([])).toMatch(/ao menos/)
    expect(validarMensagens([{ papel: 'sistema', texto: 'x' }])).toMatch(/inválida/)
    expect(validarMensagens([{ papel: 'usuario', texto: 'x'.repeat(8001) }])).toMatch(/longa/)
    expect(validarMensagens([{ papel: 'usuario', texto: 'oi' }, { papel: 'assistente', texto: 'olá' }])).toMatch(/última/)
    const ok = validarMensagens([{ papel: 'assistente', texto: 'Bem-vindo' }, { papel: 'usuario', texto: ' a ' }, { papel: 'usuario', texto: 'b' }])
    expect(ok).toEqual([{ papel: 'usuario', texto: 'a' }, { papel: 'usuario', texto: 'b' }])
    expect(paraApi(ok as never)).toEqual([{ role: 'user', content: 'a\n\nb' }])
  })

  it('data de São Paulo, busca sem curingas, resultado cortado', () => {
    expect(hojeSP(new Date('2026-12-01T02:00:00Z'))).toBe('2026-11-30') // 23h em SP
    expect(termoBusca(' 50%_off ')).toBe('%50\\%\\_off%')
    expect(resultado({ a: 'x'.repeat(30000) })).toMatch(/cortado/)
  })
})

describe('ferramentas', () => {
  it('buscar_tarefas: filtros de situação e escopo da agência', async () => {
    const { banco, chamadas } = bancoFalso()
    await ferramenta('buscar_tarefas', banco).run({ situacao: 'atrasadas', responsavel_id: U1 })
    const [, , op] = chamadas[0].args as [string, string, { filtros: Filtro[]; limite: number }]
    expect(op.filtros).toEqual([['eq', 'organization_id', ORG], ['neq', 'stage', 'concluida'], ['lt', 'due_date', '2026-11-30'], ['eq', 'owner_id', U1]])
    expect(op.limite).toBe(25)
  })

  it('entrada inválida é recusada pelo esquema', () => {
    const { banco } = bancoFalso()
    expect(() => ferramenta('atualizar_tarefa', banco).parse({ id: 'nao-e-uuid' })).toThrow()
    expect(() => ferramenta('criar_tarefa', banco).parse({ titulo: 'x', prazo: '30/11/2026' })).toThrow()
    expect(() => ferramenta('avisar_equipe', banco).parse({ pessoas: [U1], titulo: 'x', link: 'https://mal.com' })).toThrow()
  })

  it('ações registram o que foi feito; atualização sem acesso vira erro', async () => {
    const { banco, chamadas } = bancoFalso()
    const acoes: Acao[] = []
    await ferramenta('criar_tarefa', banco, acoes).run({ titulo: ' Post de Natal ', prazo: '2026-12-10', responsavel_id: U1 })
    expect(chamadas[0].args[1]).toMatchObject({ organization_id: ORG, title: 'Post de Natal', due_date: '2026-12-10', owner_id: U1, priority: 'normal' })
    await ferramenta('atualizar_tarefa', banco, acoes).run({ id: T1, etapa: 'em_revisao', prazo: null })
    expect(chamadas[1].args[2]).toEqual({ stage: 'em_revisao', due_date: null })
    await expect(ferramenta('atualizar_tarefa', banco, acoes).run({ id: U1, etapa: 'concluida' })).rejects.toThrow(/sem permissão/)
    await expect(ferramenta('atualizar_tarefa', banco, acoes).run({ id: T1 })).rejects.toThrow(/Nada para alterar/)
    await ferramenta('avisar_equipe', banco, acoes).run({ pessoas: [U1], titulo: 'Reunião' })
    expect(acoes.map((a) => a.resumo)).toEqual(['Tarefa criada: Post de Natal', 'Tarefa atualizada: Layout', 'Aviso "Reunião" enviado para 1 pessoa(s)'])
  })
})

/** fetch falso: devolve as respostas na ordem e guarda os pedidos */
function apiFalsa(respostas: unknown[]) {
  const pedidos: { url: string; corpo: Record<string, unknown>; headers: Headers }[] = []
  let i = 0
  const fetch = async (url: string | URL | Request, init?: RequestInit) => {
    pedidos.push({ url: String(url), corpo: JSON.parse(String(init?.body ?? '{}')), headers: new Headers(init?.headers) })
    const r = respostas[Math.min(i++, respostas.length - 1)]
    return new Response(JSON.stringify(r), { status: 200, headers: { 'content-type': 'application/json', 'request-id': `req_${i}` } })
  }
  const cliente = new Anthropic({ apiKey: 'teste', fetch: fetch as never, maxRetries: 0 })
  return { cliente, pedidos }
}
const msg = (id: string, content: unknown[], stop: string, uso = { input_tokens: 100, output_tokens: 20 }) =>
  ({ id, type: 'message', role: 'assistant', model: 'claude-opus-5-5', content, stop_reason: stop, stop_sequence: null, usage: uso })

describe('laço do assistente (API simulada)', () => {
  it('consulta ferramenta, devolve resultado e responde; soma tokens; manda fallback/raciocínio', async () => {
    const { banco, chamadas } = bancoFalso({ tasks: [{ id: T1, title: 'Layout', stage: 'a_fazer', due_date: '2026-11-20' }] })
    const { cliente, pedidos } = apiFalsa([
      msg('msg_1', [{ type: 'tool_use', id: 'tu_1', name: 'buscar_tarefas', input: { situacao: 'atrasadas' } }], 'tool_use'),
      msg('msg_2', [{ type: 'text', text: 'Há **1** tarefa atrasada: Layout (20/11/2026).' }], 'end_turn', { input_tokens: 300, output_tokens: 40 }),
    ])
    const r = await responderConversa(cliente, banco, ORG, { nome: 'Davi', papel: 'Administrador' }, [{ papel: 'usuario', texto: 'O que está atrasado?' }], new Date('2026-11-30T15:00:00Z'))
    expect(r.texto).toBe('Há **1** tarefa atrasada: Layout (20/11/2026).')
    expect(r.consumo).toEqual({ entrada: 400, saida: 60 })
    expect(r.acoes).toEqual([])
    expect(chamadas[0].args[0]).toBe('tasks')

    expect(pedidos).toHaveLength(2)
    const p1 = pedidos[0]
    expect(p1.corpo).toMatchObject({ model: 'claude-opus-5-5', thinking: { type: 'adaptive' }, output_config: { effort: 'medium' }, fallbacks: 'default' })
    expect(p1.headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01')
    expect(String(p1.corpo.system)).toContain('Davi')
    expect(String(p1.corpo.system)).toContain('2026-11-30')
    // o resultado da ferramenta volta no segundo pedido
    expect(JSON.stringify(pedidos[1].corpo.messages)).toContain('tool_result')
    expect(JSON.stringify(pedidos[1].corpo.messages)).toContain('Layout')
  })

  it('erro de ferramenta volta ao modelo como erro (não derruba a conversa)', async () => {
    const { banco } = bancoFalso()
    const { cliente, pedidos } = apiFalsa([
      msg('msg_1', [{ type: 'tool_use', id: 'tu_1', name: 'atualizar_tarefa', input: { id: U1, etapa: 'concluida' } }], 'tool_use'),
      msg('msg_2', [{ type: 'text', text: 'Não tenho permissão para alterar essa tarefa.' }], 'end_turn'),
    ])
    const r = await responderConversa(cliente, banco, ORG, { nome: 'Rui', papel: 'Revisor' }, [{ papel: 'usuario', texto: 'Conclua a tarefa' }])
    expect(r.texto).toMatch(/permissão/)
    expect(JSON.stringify(pedidos[1].corpo.messages)).toMatch(/"is_error":true/)
  })

  it('recusa vira mensagem amigável; relatório manda os dados e não usa ferramentas', async () => {
    const { banco } = bancoFalso()
    const a = apiFalsa([msg('msg_1', [], 'refusal')])
    expect((await responderConversa(a.cliente, banco, ORG, { nome: 'D', papel: 'x' }, [{ papel: 'usuario', texto: '?' }])).texto).toBe('Não posso ajudar com esse pedido.')

    const b = apiFalsa([msg('msg_1', [{ type: 'text', text: '**Resumo** ok' }], 'end_turn')])
    const r = await analisarRelatorio(b.cliente, { nome: 'D', papel: 'x' }, { de: '2026-11-01', ate: '2026-11-30', cliente: 'Padaria Sol' }, { entregas: { concluidas: 12 } })
    expect(r.texto).toBe('**Resumo** ok')
    expect(b.pedidos[0].corpo.tools).toBeUndefined()
    expect(JSON.stringify(b.pedidos[0].corpo.messages)).toContain('Padaria Sol')
    expect(JSON.stringify(b.pedidos[0].corpo.messages)).toContain('concluidas')
  })
})
