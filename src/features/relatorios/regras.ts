/** Regras dos Relatórios (puras, testadas em regras.test.ts). */
import { celulaCsv } from '@/features/financeiro/regras'

export type Preset = 'mes' | 'mes_passado' | '30d' | 'trimestre' | 'ano' | 'personalizado'
export const PRESETS: { id: Preset; nome: string }[] = [
  { id: 'mes', nome: 'Este mês' },
  { id: 'mes_passado', nome: 'Mês passado' },
  { id: '30d', nome: 'Últimos 30 dias' },
  { id: 'trimestre', nome: 'Este trimestre' },
  { id: 'ano', nome: 'Este ano' },
  { id: 'personalizado', nome: 'Personalizado' },
]

const iso = (d: Date) => d.toISOString().slice(0, 10)
const utc = (a: number, m: number, d: number) => new Date(Date.UTC(a, m, d))

/** Período (datas inclusivas) a partir do "hoje" de São Paulo. */
export function periodo(p: Exclude<Preset, 'personalizado'>, hoje: string): { de: string; ate: string } {
  const [a, m, d] = hoje.split('-').map(Number)
  switch (p) {
    case 'mes': return { de: iso(utc(a, m - 1, 1)), ate: hoje }
    case 'mes_passado': return { de: iso(utc(a, m - 2, 1)), ate: iso(utc(a, m - 1, 0)) }
    case '30d': return { de: iso(utc(a, m - 1, d - 29)), ate: hoje }
    case 'trimestre': return { de: iso(utc(a, Math.floor((m - 1) / 3) * 3, 1)), ate: hoje }
    case 'ano': return { de: `${a}-01-01`, ate: hoje }
  }
}

export const pct = (parte: number, total: number) => (total > 0 ? Math.round((parte / total) * 1000) / 10 : null)

export interface Relatorio {
  de: string
  ate: string
  comercial: { novos: number; ganhos: number; ganhos_valor: number; perdidos: number; origens: { origem: string; novos: number; ganhos: number }[]; motivos_perda: { motivo: string; n: number }[]; por_responsavel: { user_id: string | null; ganhos: number; valor: number }[] }
  operacao: { concluidas: number; no_prazo: number; criadas: number; por_pessoa: { user_id: string | null; concluidas: number; no_prazo: number }[]; projetos_concluidos: number }
  criativos: { decididos: number; aprovados_primeira: number; ajustes: number; reprovados: number; publicados: number; versoes_media: number | null }
  trafego: { total: { investimento: number; impressoes: number; cliques: number; leads: number; vendas: number; receita: number }; campanhas: { id: string; nome: string; plataforma: string; client_id: string; investimento: number; impressoes: number; cliques: number; leads: number; vendas: number; receita: number }[] }
  financeiro: null | { receitas: number; despesas: number; por_categoria: { tipo: string; categoria: string; valor: number }[]; por_mes: { mes: string; receita: number | null; despesa: number | null }[]; inadimplencia: { client_id: string | null; cliente: string; valor: number; cobrancas: number }[] }
}

/** Indicadores derivados (taxas em %, null se não houver base). */
export function indicadores(r: Relatorio) {
  const t = r.trafego.total
  return {
    conversao: pct(r.comercial.ganhos, r.comercial.ganhos + r.comercial.perdidos),
    ticket: r.comercial.ganhos ? Math.round(r.comercial.ganhos_valor / r.comercial.ganhos) : null,
    noPrazo: pct(r.operacao.no_prazo, r.operacao.concluidas),
    aprovacaoPrimeira: pct(r.criativos.aprovados_primeira, r.criativos.decididos),
    cpl: t.leads ? Math.round(t.investimento / t.leads) : null,
    roas: t.investimento ? t.receita / t.investimento : null,
    ctr: t.impressoes ? (t.cliques * 100) / t.impressoes : null,
    resultado: r.financeiro ? r.financeiro.receitas - r.financeiro.despesas : null,
    margem: r.financeiro ? pct(r.financeiro.receitas - r.financeiro.despesas, r.financeiro.receitas) : null,
  }
}

const reais = (c: number | null) => (c === null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','))
const num = (v: number | null) => (v === null ? '' : String(v).replace('.', ','))

/** CSV do relatório inteiro, em seções (abre direto no Excel em português). */
export function csvRelatorio(r: Relatorio, nome: (id: string | null) => string, nomeCliente: (id: string) => string) {
  const i = indicadores(r)
  const L: (string | number)[][] = [
    ['Relatório', `${r.de} a ${r.ate}`], [],
    ['COMERCIAL'], ['Novos negócios', r.comercial.novos], ['Ganhos', r.comercial.ganhos], ['Valor ganho (R$)', reais(r.comercial.ganhos_valor)], ['Perdidos', r.comercial.perdidos],
    ['Taxa de conversão (%)', num(i.conversao)], [],
    ['Origem', 'Novos', 'Ganhos'], ...r.comercial.origens.map((o) => [o.origem, o.novos, o.ganhos]), [],
    ['Motivo de perda', 'Quantidade'], ...r.comercial.motivos_perda.map((m) => [m.motivo, m.n]), [],
    ['OPERAÇÃO'], ['Tarefas concluídas', r.operacao.concluidas], ['No prazo (%)', num(i.noPrazo)], ['Projetos concluídos', r.operacao.projetos_concluidos], [],
    ['Pessoa', 'Concluídas', 'No prazo'], ...r.operacao.por_pessoa.map((p) => [nome(p.user_id), p.concluidas, p.no_prazo]), [],
    ['CRIATIVOS'], ['Decididos pelo cliente', r.criativos.decididos], ['Aprovados de primeira (%)', num(i.aprovacaoPrimeira)], ['Publicados', r.criativos.publicados], [],
    ['TRÁFEGO PAGO'], ['Campanha', 'Plataforma', 'Cliente', 'Investido (R$)', 'Impressões', 'Cliques', 'Leads', 'Vendas', 'Receita (R$)'],
    ...r.trafego.campanhas.map((c) => [c.nome, c.plataforma === 'meta' ? 'Meta Ads' : 'Google Ads', nomeCliente(c.client_id), reais(c.investimento), c.impressoes, c.cliques, c.leads, c.vendas, reais(c.receita)]),
    ['Total', '', '', reais(r.trafego.total.investimento), r.trafego.total.impressoes, r.trafego.total.cliques, r.trafego.total.leads, r.trafego.total.vendas, reais(r.trafego.total.receita)],
  ]
  if (r.financeiro) {
    L.push([], ['FINANCEIRO (pelo caixa)'], ['Receitas (R$)', reais(r.financeiro.receitas)], ['Despesas (R$)', reais(r.financeiro.despesas)], ['Resultado (R$)', reais(i.resultado)], [],
      ['Tipo', 'Categoria', 'Valor (R$)'], ...r.financeiro.por_categoria.map((c) => [c.tipo === 'receita' ? 'Receita' : 'Despesa', c.categoria, reais(c.valor)]), [],
      ['Inadimplência (hoje)', 'Valor (R$)', 'Cobranças'], ...r.financeiro.inadimplencia.map((x) => [x.cliente || 'Sem cliente', reais(x.valor), x.cobrancas]))
  }
  return '﻿' + L.map((l) => l.map((c) => celulaCsv(String(c))).join(';')).join('\r\n')
}
