/**
 * Servidor MCP (Model Context Protocol) mínimo, sem estado, por HTTP (Streamable HTTP com respostas JSON).
 * Implementa initialize, ping, tools/list e tools/call; as ferramentas são as mesmas do Assistente DFTARGET.
 */
import { FERRAMENTAS_QUE_ALTERAM } from './ferramentas'

export const VERSOES = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

export type FerramentaMcp = {
  name: string
  description?: string
  input_schema: unknown
  parse: (e: unknown) => unknown
  run: (e: never) => unknown
}
type Requisicao = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: Record<string, unknown> }
export type RespostaRpc = { jsonrpc: '2.0'; id: unknown; result?: unknown; error?: { code: number; message: string } }

const erro = (id: unknown, code: number, message: string): RespostaRpc => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
const ok = (id: unknown, result: unknown): RespostaRpc => ({ jsonrpc: '2.0', id, result })

/** devolve null para notificações (sem resposta) */
export async function processarMcp(msg: unknown, ferramentas: FerramentaMcp[], escrita: boolean): Promise<RespostaRpc | null> {
  const m = msg as Requisicao
  if (!m || typeof m !== 'object' || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return erro(m?.id, -32600, 'Requisição JSON-RPC inválida.')
  const notificacao = !('id' in m)
  if (notificacao) return null
  const disponiveis = ferramentas.filter((f) => escrita || !FERRAMENTAS_QUE_ALTERAM.includes(f.name))

  switch (m.method) {
    case 'initialize': {
      const pedida = typeof m.params?.protocolVersion === 'string' ? m.params.protocolVersion : ''
      return ok(m.id, {
        protocolVersion: VERSOES.includes(pedida) ? pedida : VERSOES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'dftarget-erp', title: 'DFTARGET ERP', version: '1.0.0' },
        instructions: 'ERP da agência DFTARGET. Valores monetários em centavos; datas AAAA-MM-DD. Consulte equipe para traduzir ids em nomes.'
          + (escrita ? ' Ferramentas que alteram dados só devem ser usadas quando o usuário pedir.' : ' Este token é somente leitura.'),
      })
    }
    case 'ping':
      return ok(m.id, {})
    case 'tools/list':
      return ok(m.id, {
        tools: disponiveis.map((f) => ({
          name: f.name,
          description: f.description ?? '',
          inputSchema: f.input_schema,
          annotations: { readOnlyHint: !FERRAMENTAS_QUE_ALTERAM.includes(f.name) },
        })),
      })
    case 'tools/call': {
      const nome = m.params?.name
      const f = disponiveis.find((x) => x.name === nome)
      if (!f) {
        const existe = ferramentas.some((x) => x.name === nome)
        return erro(m.id, -32602, existe ? 'Este token é somente leitura.' : `Ferramenta desconhecida: ${String(nome)}`)
      }
      let entrada: unknown
      try {
        entrada = f.parse(m.params?.arguments ?? {})
      } catch (e) {
        return ok(m.id, { content: [{ type: 'text', text: `Parâmetros inválidos: ${(e as Error).message.slice(0, 1000)}` }], isError: true })
      }
      try {
        const r = await f.run(entrada as never)
        return ok(m.id, { content: [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r) }], isError: false })
      } catch (e) {
        return ok(m.id, { content: [{ type: 'text', text: `Erro: ${(e as Error).message}` }], isError: true })
      }
    }
    default:
      return erro(m.id, -32601, `Método não suportado: ${m.method}`)
  }
}
