/**
 * Núcleo do assistente de IA: monta o pedido ao Claude, roda o laço de ferramentas e devolve
 * a resposta, as ações executadas e o consumo de tokens. Independente de HTTP para ser testável.
 */
import Anthropic from '@anthropic-ai/sdk'
import type { BetaMessage, BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages'
import type { Banco } from './banco'
import { criarFerramentas, resultado, type Acao } from './ferramentas'

export const MODELO = 'claude-opus-5-5'
/** fallback no servidor: se o modelo recusar por política, a API tenta o modelo reserva na mesma chamada */
const BETAS = ['server-side-fallback-2026-07-01']
const MAX_MENSAGENS = 30
const MAX_TEXTO = 8000

export type Mensagem = { papel: 'usuario' | 'assistente'; texto: string }
export type Pessoa = { nome: string; papel: string }
export type Consumo = { entrada: number; saida: number }
export type Resposta = { texto: string; acoes: Acao[]; consumo: Consumo }

/** data de hoje no fuso de São Paulo (AAAA-MM-DD) */
export const hojeSP = (agora = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(agora)

/** valida e normaliza o histórico vindo do navegador */
export function validarMensagens(bruto: unknown): Mensagem[] | string {
  if (!Array.isArray(bruto) || bruto.length === 0) return 'Envie ao menos uma mensagem.'
  const msgs = bruto.slice(-MAX_MENSAGENS)
  const saida: Mensagem[] = []
  for (const m of msgs) {
    const papel = (m as Mensagem)?.papel
    const texto = (m as Mensagem)?.texto
    if ((papel !== 'usuario' && papel !== 'assistente') || typeof texto !== 'string' || !texto.trim()) return 'Mensagem inválida.'
    if (texto.length > MAX_TEXTO) return `Mensagem longa demais (máx. ${MAX_TEXTO} caracteres).`
    saida.push({ papel, texto: texto.trim() })
  }
  while (saida.length && saida[0].papel !== 'usuario') saida.shift() // a conversa começa pelo usuário
  if (!saida.length || saida[saida.length - 1].papel !== 'usuario') return 'A última mensagem deve ser sua.'
  return saida
}

/** junta mensagens seguidas do mesmo papel (a API alterna usuário/assistente) */
export function paraApi(msgs: Mensagem[]): BetaMessageParam[] {
  const out: BetaMessageParam[] = []
  for (const m of msgs) {
    const role = m.papel === 'usuario' ? 'user' : 'assistant'
    const ultimo = out[out.length - 1]
    if (ultimo && ultimo.role === role) ultimo.content = `${ultimo.content as string}\n\n${m.texto}`
    else out.push({ role, content: m.texto })
  }
  return out
}

export function instrucoes(pessoa: Pessoa, hoje: string): string {
  return `Você é o Assistente DFTARGET, o assistente de IA do ERP da agência de marketing DFTARGET.
Você conversa com ${pessoa.nome} (papel: ${pessoa.papel}). Hoje é ${hoje} (fuso de São Paulo).

Como trabalhar:
- Responda sempre em português do Brasil, de forma direta e curta. Use listas e negrito com moderação (markdown simples).
- Baseie números e fatos SOMENTE no que as ferramentas devolverem. Se não houver dado, diga que não encontrou; nunca invente.
- Valores monetários vêm em centavos: mostre em reais (ex.: 150000 → R$ 1.500,00). Datas no formato dd/mm/aaaa.
- Mostre nomes em vez de ids (use a ferramenta equipe para pessoas e as buscas para projetos/clientes). Não mostre ids, a não ser que peçam.
- Etapas de tarefa: a_fazer = A fazer, em_andamento = Em andamento, em_revisao = Em revisão, concluida = Concluída.
- Você enxerga apenas o que ${pessoa.nome} tem permissão de ver; se uma ferramenta negar acesso, explique isso com naturalidade.

Ações que alteram dados (criar_tarefa, atualizar_tarefa, avisar_equipe):
- Execute apenas quando a pessoa pedir claramente. Pedidos de análise ou sugestão não autorizam alterações: proponha e pergunte.
- Antes de alterar mais de 5 itens de uma vez, liste o que pretende fazer e peça confirmação.
- Se faltar algo essencial (por exemplo, qual pessoa ou qual tarefa), pergunte em vez de adivinhar.
- Depois de agir, confirme em uma frase o que foi feito.

Para "gargalos", combine produtividade (horas x capacidade), tarefas atrasadas por responsável e tarefas paradas em revisão.`
}

const somar = (c: Consumo, m: BetaMessage) => {
  const u = m.usage
  c.entrada += (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0)
  c.saida += u.output_tokens ?? 0
}

const textoFinal = (m: BetaMessage | undefined) => {
  if (!m) return ''
  if (m.stop_reason === 'refusal') return 'Não posso ajudar com esse pedido.'
  const t = m.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n').trim()
  if (m.stop_reason === 'max_tokens') return `${t}\n\n(resposta interrompida por tamanho; peça para continuar)`.trim()
  return t
}

/** Conversa com ferramentas (laço gerenciado pelo SDK). */
export async function responderConversa(cliente: Anthropic, banco: Banco, org: string, pessoa: Pessoa, mensagens: Mensagem[], agora = new Date()): Promise<Resposta> {
  const hoje = hojeSP(agora)
  const acoes: Acao[] = []
  const consumo: Consumo = { entrada: 0, saida: 0 }
  const runner = cliente.beta.messages.toolRunner({
    model: MODELO,
    max_tokens: 8000,
    max_iterations: 12,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    betas: BETAS,
    fallbacks: 'default',
    system: instrucoes(pessoa, hoje),
    tools: criarFerramentas(banco, { org, hoje }, acoes),
    messages: paraApi(mensagens),
  })
  let ultima: BetaMessage | undefined
  for await (const msg of runner) {
    somar(consumo, msg)
    ultima = msg
  }
  let texto = textoFinal(ultima)
  if (!texto && ultima?.stop_reason === 'tool_use') texto = 'Precisei de muitas consultas e parei aqui. Pode detalhar um pouco mais o pedido?'
  return { texto: texto || 'Não consegui gerar uma resposta.', acoes, consumo }
}

/** Análise executiva de um relatório (sem ferramentas: os dados vão junto do pedido). */
export async function analisarRelatorio(cliente: Anthropic, pessoa: Pessoa, periodo: { de: string; ate: string; cliente?: string }, dados: unknown, agora = new Date()): Promise<Resposta> {
  const consumo: Consumo = { entrada: 0, saida: 0 }
  const msg = await cliente.beta.messages.create({
    model: MODELO,
    max_tokens: 6000,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    betas: BETAS,
    fallbacks: 'default',
    system: `${instrucoes(pessoa, hojeSP(agora))}

Agora sua tarefa é escrever uma análise executiva do relatório abaixo, para a liderança da agência${periodo.cliente ? ' e para apresentar ao cliente' : ''}.
Estrutura: **Resumo** (3 a 5 linhas), **Destaques**, **Pontos de atenção**, **Recomendações** (ações concretas para o próximo período).
Compare com metas ou períodos anteriores apenas se esses dados estiverem no relatório. Seja específico com números.`,
    messages: [{
      role: 'user',
      content: `Período: ${periodo.de} a ${periodo.ate}${periodo.cliente ? ` · Cliente: ${periodo.cliente}` : ' · Toda a agência'}\n\n<relatorio>\n${resultado(dados)}\n</relatorio>`,
    }],
  })
  somar(consumo, msg)
  return { texto: textoFinal(msg) || 'Não consegui gerar a análise.', acoes: [], consumo }
}
