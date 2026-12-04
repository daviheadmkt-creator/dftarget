/** Regras puras das integrações (nomes de eventos, exportação contábil, exemplos de uso). */

export const EVENTOS_WEBHOOK: { id: string; nome: string }[] = [
  { id: 'tarefa_criada', nome: 'Tarefa criada' },
  { id: 'tarefa_etapa', nome: 'Tarefa mudou de etapa' },
  { id: 'negocio_etapa', nome: 'Negócio mudou de etapa (inclui ganho/perdido)' },
  { id: 'criativo_etapa', nome: 'Criativo mudou de etapa' },
  { id: 'demanda_recebida', nome: 'Demanda/briefing recebido' },
  { id: 'proposta_aceita', nome: 'Proposta aceita' },
  { id: 'lancamento_pago', nome: 'Pagamento registrado' },
  { id: 'contrato_assinado', nome: 'Contrato assinado' },
  { id: 'lead_recebido', nome: 'Lead recebido pela integração' },
  { id: 'whatsapp_recebido', nome: 'Mensagem recebida no WhatsApp' },
]
export const nomeEvento = (id: string) => (id === 'teste' ? 'Teste' : EVENTOS_WEBHOOK.find((e) => e.id === id)?.nome ?? id)

export const STATUS_ASAAS: Record<string, string> = {
  PENDING: 'Aguardando pagamento', RECEIVED: 'Recebida', CONFIRMED: 'Confirmada', OVERDUE: 'Vencida', REFUNDED: 'Estornada',
  RECEIVED_IN_CASH: 'Recebida em dinheiro', DELETED: 'Removida', REFUND_REQUESTED: 'Estorno solicitado', CHARGEBACK_REQUESTED: 'Chargeback',
  AWAITING_RISK_ANALYSIS: 'Em análise',
}
export const nomeStatusAsaas = (s: string | null | undefined) => (s ? STATUS_ASAAS[s] ?? s : '')

export const PAPEIS_ASSINATURA = [
  { id: 'contratante', nome: 'Contratante (cliente)' },
  { id: 'contratada', nome: 'Contratada (agência)' },
  { id: 'testemunha', nome: 'Testemunha' },
] as const
export type PapelAssinatura = (typeof PAPEIS_ASSINATURA)[number]['id']
export const nomePapelAssinatura = (p: string) => PAPEIS_ASSINATURA.find((x) => x.id === p)?.nome.split(' (')[0] ?? p

/** só dígitos; aceita CPF (11) ou CNPJ (14) */
export const soDigitos = (s: string) => s.replace(/\D/g, '')
export const documentoValido = (s: string) => [0, 11, 14].includes(soDigitos(s).length)
export function formatarDocumento(d: string) {
  const n = soDigitos(d)
  if (n.length === 11) return n.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4')
  if (n.length === 14) return n.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5')
  return d
}

// ------------------------------------------------------------------ exportação contábil
export type LinhaContabil = {
  kind: 'receita' | 'despesa'; description: string; category: string; amount: number; due_date: string
  paid_date: string | null; paid_amount: number | null; party: string; cliente: string | null; conta: string | null; notes: string
}
const celula = (v: string) => {
  const s = v.replace(/\r?\n/g, ' ').trim()
  const seguro = /^[=+\-@\t]/.test(s) ? `'${s}` : s // evita fórmula ao abrir na planilha
  return /[";]/.test(seguro) ? `"${seguro.replace(/"/g, '""')}"` : seguro
}
const dataBR = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '')
const valorBR = (c: number) => (c / 100).toFixed(2).replace('.', ',')

/**
 * Planilha para a contabilidade (Conta Azul e outros sistemas importam por planilha):
 * separador ";" e vírgula decimal, padrão das planilhas em português.
 */
export function csvContabil(linhas: LinhaContabil[]): string {
  const cab = ['Tipo', 'Vencimento', 'Data de pagamento', 'Descrição', 'Cliente/Fornecedor', 'Categoria', 'Valor', 'Valor pago', 'Conta', 'Situação', 'Observações']
  const corpo = linhas.map((l) => [
    l.kind === 'receita' ? 'Receita' : 'Despesa', dataBR(l.due_date), dataBR(l.paid_date), l.description, l.cliente || l.party, l.category,
    valorBR(l.amount), l.paid_date ? valorBR(l.paid_amount ?? l.amount) : '', l.conta ?? '', l.paid_date ? 'Pago' : 'Em aberto', l.notes,
  ].map((x) => celula(String(x))).join(';'))
  return '﻿' + [cab.join(';'), ...corpo].join('\r\n')
}

// ------------------------------------------------------------------ exemplos de uso
export const urlBase = () => window.location.origin
export const exemploLead = (base: string, token: string) =>
  `curl -X POST ${base}/api/entrada-lead \\\n  -H "Authorization: Bearer ${token}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"nome":"Maria","empresa":"Loja X","email":"maria@lojax.com","telefone":"11999990000","origem":"Site","mensagem":"Quero um orçamento"}'`
export const exemploMcp = (base: string, token: string) =>
  `claude mcp add --transport http dftarget ${base}/api/mcp --header "Authorization: Bearer ${token}"`
export const exemploVerificacao = `// Node.js: confira a assinatura antes de confiar no evento
const crypto = require('crypto')
const esperado = 'sha256=' + crypto.createHmac('sha256', SEGREDO)
  .update(req.headers['x-dftarget-timestamp'] + '.' + corpoBruto).digest('hex')
const ok = crypto.timingSafeEqual(Buffer.from(esperado), Buffer.from(req.headers['x-dftarget-signature']))`
