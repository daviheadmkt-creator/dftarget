import { describe, expect, it } from 'vitest'
import { createHmac } from 'node:crypto'
import { clienteAsaas, ErroAsaas } from '../../api/_lib/asaas'
import { normalizarLead, ehRobo } from '../../api/_lib/leads'
import { processarMcp, type FerramentaMcp } from '../../api/_lib/mcp'
import { jwtUsuario } from '../../api/_lib/servidor'
import { criarFerramentas } from '../../api/_lib/ferramentas'
import type { Banco } from '../../api/_lib/banco'

describe('Asaas (API simulada)', () => {
  const dados = { id: 'e1', descricao: 'Mensalidade', valor: 150050, vencimento: '2026-11-20', cliente: { nome: 'Padaria Sol', documento: '12345678000190', email: 'ana@sol.com', telefone: '11999990000' } }
  function api(respostas: [number, unknown][]) {
    const pedidos: { url: string; metodo: string; corpo: unknown; headers: Headers }[] = []
    let i = 0
    const f = (async (url: string, init?: RequestInit) => {
      pedidos.push({ url, metodo: init?.method ?? 'GET', corpo: init?.body ? JSON.parse(String(init.body)) : undefined, headers: new Headers(init?.headers) })
      const [st, corpo] = respostas[i++]
      return new Response(JSON.stringify(corpo), { status: st })
    }) as typeof fetch
    return { f, pedidos }
  }

  it('reaproveita cliente pelo CPF/CNPJ e cria a cobrança em reais, com vencimento não retroativo', async () => {
    const { f, pedidos } = api([[200, { data: [{ id: 'cus_1' }] }], [200, { id: 'pay_9', status: 'PENDING', invoiceUrl: 'https://sandbox.asaas.com/i/9' }]])
    const r = await clienteAsaas('sandbox', 'chave', f).criarCobranca(dados, '2026-11-30')
    expect(r).toEqual({ id: 'pay_9', status: 'PENDING', url: 'https://sandbox.asaas.com/i/9' })
    expect(pedidos[0].url).toBe('https://api-sandbox.asaas.com/v3/customers?cpfCnpj=12345678000190&limit=1')
    expect(pedidos[0].headers.get('access_token')).toBe('chave')
    expect(pedidos[1]).toMatchObject({ metodo: 'POST', url: 'https://api-sandbox.asaas.com/v3/payments' })
    expect(pedidos[1].corpo).toEqual({ customer: 'cus_1', billingType: 'UNDEFINED', value: 1500.5, dueDate: '2026-11-30', description: 'Mensalidade', externalReference: 'e1' })
  })

  it('cria o cliente quando não existe; erros do Asaas viram mensagem legível', async () => {
    const a = api([[200, { data: [] }], [200, { id: 'cus_2' }], [200, { id: 'pay_1', status: 'PENDING' }]])
    await clienteAsaas('producao', 'k', a.f).criarCobranca({ ...dados, vencimento: '2026-12-10' }, '2026-11-30')
    expect(a.pedidos[1]).toMatchObject({ metodo: 'POST', url: 'https://api.asaas.com/v3/customers', corpo: { name: 'Padaria Sol', cpfCnpj: '12345678000190' } })
    expect((a.pedidos[2].corpo as { dueDate: string }).dueDate).toBe('2026-12-10')
    const b = api([[400, { errors: [{ code: 'invalid_value', description: 'O valor deve ser maior que 0.' }] }]])
    await expect(clienteAsaas('sandbox', 'k', b.f).cancelarCobranca('pay_1')).rejects.toThrow('O valor deve ser maior que 0.')
    const c = api([[401, {}]])
    const e = await clienteAsaas('sandbox', 'k', c.f).cancelarCobranca('pay_1').catch((x) => x)
    expect(e).toBeInstanceOf(ErroAsaas)
    expect(e.message).toMatch(/ambiente errado/)
  })
})

describe('entrada de leads', () => {
  it('aceita nomes em inglês, junta campos extras na mensagem e detecta robôs', () => {
    expect(normalizarLead({ Name: 'Bruno', company: 'Ótica', Phone: 11999, message: 'Oi', utm_campaign: 'natal', vazio: '' })).toEqual({
      nome: 'Bruno', empresa: 'Ótica', telefone: '11999', mensagem: 'Oi\n\nutm_campaign: natal',
    })
    expect(ehRobo({ nome: 'x', _gotcha: 'spam' })).toBe(true)
    expect(ehRobo({ nome: 'x', _gotcha: '' })).toBe(false)
  })
})

describe('JWT para o MCP', () => {
  it('HS256 válido com sub, papel e validade curta', () => {
    const t = jwtUsuario('segredo', 'u1', 300, 1000)
    const [c, p, a] = t.split('.')
    expect(createHmac('sha256', 'segredo').update(`${c}.${p}`).digest('base64url')).toBe(a)
    expect(JSON.parse(Buffer.from(p, 'base64url').toString())).toMatchObject({ sub: 'u1', role: 'authenticated', aud: 'authenticated', iat: 1000, exp: 1300 })
  })
})

describe('servidor MCP', () => {
  const banco: Banco = {
    rpc: async () => [] as never,
    listar: async () => [{ id: 't1', title: 'Layout' }] as never[],
    inserir: async (_t, linha) => ({ id: 't2', title: linha.title }) as never,
    atualizar: async () => null,
  }
  const fs = () => criarFerramentas(banco, { org: 'o', hoje: '2026-11-30' }, []) as unknown as FerramentaMcp[]
  const rpc = (method: string, params?: unknown, id: unknown = 1) => ({ jsonrpc: '2.0', id, method, params })

  it('initialize negocia versão; notificação não tem resposta', async () => {
    const r = await processarMcp(rpc('initialize', { protocolVersion: '2025-06-18' }), fs(), false)
    expect(r?.result).toMatchObject({ protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'dftarget-erp' } })
    expect(((await processarMcp(rpc('initialize', { protocolVersion: '1999-01-01' }), fs(), false))?.result as { protocolVersion: string }).protocolVersion).toBe('2025-11-25')
    expect(await processarMcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, fs(), false)).toBeNull()
    expect((await processarMcp({ id: 1, method: 'x' }, fs(), false))?.error?.code).toBe(-32600)
    expect((await processarMcp(rpc('resources/list'), fs(), false))?.error?.code).toBe(-32601)
  })

  it('token somente leitura não lista nem executa ações', async () => {
    const leitura = (await processarMcp(rpc('tools/list'), fs(), false))?.result as { tools: { name: string; inputSchema: { type: string }; annotations: { readOnlyHint: boolean } }[] }
    expect(leitura.tools.map((t) => t.name)).not.toContain('criar_tarefa')
    expect(leitura.tools.find((t) => t.name === 'buscar_tarefas')).toMatchObject({ inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } })
    const escrita = (await processarMcp(rpc('tools/list'), fs(), true))?.result as { tools: { name: string; annotations: { readOnlyHint: boolean } }[] }
    expect(escrita.tools.find((t) => t.name === 'criar_tarefa')?.annotations.readOnlyHint).toBe(false)
    expect((await processarMcp(rpc('tools/call', { name: 'criar_tarefa', arguments: { titulo: 'x' } }), fs(), false))?.error?.message).toMatch(/somente leitura/)
  })

  it('tools/call valida, executa e devolve erros como isError', async () => {
    const r = (await processarMcp(rpc('tools/call', { name: 'buscar_tarefas', arguments: {} }), fs(), false))?.result as { content: { text: string }[]; isError: boolean }
    expect(r.isError).toBe(false)
    expect(r.content[0].text).toContain('Layout')
    const inval = (await processarMcp(rpc('tools/call', { name: 'ver_tarefa', arguments: { id: 'x' } }), fs(), false))?.result as { isError: boolean; content: { text: string }[] }
    expect(inval.isError).toBe(true)
    expect(inval.content[0].text).toMatch(/Parâmetros inválidos/)
    const falhou = (await processarMcp(rpc('tools/call', { name: 'atualizar_tarefa', arguments: { id: '22222222-2222-4222-8222-222222222222', etapa: 'concluida' } }), fs(), true))?.result as { isError: boolean; content: { text: string }[] }
    expect(falhou).toMatchObject({ isError: true })
    expect(falhou.content[0].text).toMatch(/sem permissão/)
    expect((await processarMcp(rpc('tools/call', { name: 'nao_existe' }), fs(), true))?.error?.code).toBe(-32602)
  })
})
