/** Regras de Propostas e da qualificação comercial (puras, testadas em regras.test.ts). */

export type SituacaoProposta = 'rascunho' | 'enviada' | 'visualizada' | 'aceita' | 'recusada' | 'cancelada'
export const SITUACOES_PROPOSTA: Record<SituacaoProposta | 'expirada', { nome: string; variante: 'neutral' | 'info' | 'default' | 'success' | 'danger' }> = {
  rascunho: { nome: 'Rascunho', variante: 'neutral' },
  enviada: { nome: 'Enviada', variante: 'info' },
  visualizada: { nome: 'Visualizada', variante: 'default' },
  aceita: { nome: 'Aceita', variante: 'success' },
  recusada: { nome: 'Recusada', variante: 'danger' },
  cancelada: { nome: 'Cancelada', variante: 'neutral' },
  expirada: { nome: 'Expirada', variante: 'danger' },
}

/** Situação exibida: enviada/visualizada com validade vencida aparece como expirada. */
export const situacaoExibida = (p: { status: SituacaoProposta; valid_until: string | null }, hoje: string): SituacaoProposta | 'expirada' =>
  (p.status === 'enviada' || p.status === 'visualizada') && p.valid_until && p.valid_until < hoje ? 'expirada' : p.status

export const numeroProposta = (n: number) => `#${String(n).padStart(4, '0')}`

export interface ItemBase {
  quantity: number
  unit_price: number
  billing: 'pontual' | 'mensal'
}

/** Totais iguais aos do banco: soma por tipo de cobrança com desconto (%), arredondado ao centavo. */
export function totais(itens: ItemBase[], descontoPct: number) {
  const f = 1 - Math.min(100, Math.max(0, descontoPct)) / 100
  const bruto = (b: ItemBase['billing']) => itens.filter((i) => i.billing === b).reduce((s, i) => s + i.quantity * i.unit_price, 0)
  const pontualBruto = bruto('pontual'), mensalBruto = bruto('mensal')
  return {
    pontualBruto, mensalBruto,
    pontual: Math.round(pontualBruto * f),
    mensal: Math.round(mensalBruto * f),
    desconto: Math.round((pontualBruto + mensalBruto) * (1 - f)),
  }
}

/** Valor do primeiro ano do contrato (pontual + 12 meses do recorrente). */
export const valorPrimeiroAno = (t: { pontual: number; mensal: number }) => t.pontual + 12 * t.mensal

export const urlProposta = (origem: string, token: string) => `${origem}/proposta#${token}`

/* ------------------------------------------------------------------ Qualificação (BANT) */

export const BANT = [
  { chave: 'qual_budget', nome: 'Orçamento', pergunta: 'Tem verba para o investimento?' },
  { chave: 'qual_authority', nome: 'Autoridade', pergunta: 'Falamos com quem decide?' },
  { chave: 'qual_need', nome: 'Necessidade', pergunta: 'A dor/necessidade está clara?' },
  { chave: 'qual_timing', nome: 'Momento', pergunta: 'Quer começar nos próximos 90 dias?' },
] as const
export type ChaveBant = (typeof BANT)[number]['chave']

/** 0–100: 25 pontos por critério confirmado; null se nada respondido. */
export function pontuacaoBant(d: Partial<Record<ChaveBant, boolean | null>>) {
  const r = BANT.map((b) => d[b.chave])
  if (r.every((x) => x === null || x === undefined)) return null
  return r.filter((x) => x === true).length * 25
}

/* ------------------------------------------------------------------ Diagnóstico do lead */

export interface PerguntaDiagnostico {
  chave: string
  pergunta: string
  opcoes: { texto: string; pontos: number }[]
}

/** Diagnóstico de marketing para agência (pontos somam no máximo 100). */
export const DIAGNOSTICO: PerguntaDiagnostico[] = [
  { chave: 'faturamento', pergunta: 'Faturamento mensal da empresa', opcoes: [{ texto: 'Até R$ 30 mil', pontos: 5 }, { texto: 'R$ 30 a 100 mil', pontos: 12 }, { texto: 'R$ 100 a 500 mil', pontos: 18 }, { texto: 'Acima de R$ 500 mil', pontos: 20 }] },
  { chave: 'verba', pergunta: 'Verba mensal para marketing (agência + mídia)', opcoes: [{ texto: 'Até R$ 2 mil', pontos: 4 }, { texto: 'R$ 2 a 5 mil', pontos: 10 }, { texto: 'R$ 5 a 15 mil', pontos: 16 }, { texto: 'Acima de R$ 15 mil', pontos: 20 }] },
  { chave: 'maturidade', pergunta: 'Como está o marketing hoje', opcoes: [{ texto: 'Não faz', pontos: 6 }, { texto: 'Faz sozinho/sem processo', pontos: 10 }, { texto: 'Tem agência/freelancer insatisfatório', pontos: 15 }, { texto: 'Tem time interno e quer escalar', pontos: 12 }] },
  { chave: 'objetivo', pergunta: 'Principal objetivo para os próximos 6 meses', opcoes: [{ texto: 'Gerar mais leads/vendas', pontos: 15 }, { texto: 'Lançar produto/marca', pontos: 12 }, { texto: 'Presença e reconhecimento', pontos: 8 }, { texto: 'Ainda não sabe', pontos: 2 }] },
  { chave: 'prazo', pergunta: 'Quando quer começar', opcoes: [{ texto: 'Imediatamente', pontos: 15 }, { texto: 'Em até 1 mês', pontos: 12 }, { texto: 'Em até 3 meses', pontos: 6 }, { texto: 'Sem previsão', pontos: 1 }] },
  { chave: 'decisor', pergunta: 'Quem decide a contratação', opcoes: [{ texto: 'A pessoa com quem falamos', pontos: 10 }, { texto: 'Sócio/diretoria junto', pontos: 7 }, { texto: 'Outra área, sem contato ainda', pontos: 2 }] },
]

/** Pontuação 0–100 das respostas (texto da opção escolhida por pergunta) e temperatura sugerida. */
export function avaliarDiagnostico(respostas: Record<string, string>) {
  const max = DIAGNOSTICO.reduce((s, p) => s + Math.max(...p.opcoes.map((o) => o.pontos)), 0)
  let pts = 0
  let respondidas = 0
  for (const p of DIAGNOSTICO) {
    const o = p.opcoes.find((x) => x.texto === respostas[p.chave])
    if (o) { pts += o.pontos; respondidas++ }
  }
  if (!respondidas) return null
  const score = Math.round((pts / max) * 100)
  return { score, respondidas, total: DIAGNOSTICO.length, temperatura: (score >= 70 ? 'quente' : score >= 40 ? 'morno' : 'frio') as 'quente' | 'morno' | 'frio' }
}

/** Progresso da meta (0–100+). */
export const progressoMeta = (realizado: number, meta: number) => (meta > 0 ? Math.round((realizado / meta) * 100) : null)
