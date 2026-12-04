import { describe, expect, it } from 'vitest'
import {
  celulaCsv, cobrancasPrevistas, csvLancamentos, doMes, fluxoCaixa, porCategoria, receitaRecorrente, situacao, situacaoContrato,
  totais, vencidos, vencimentoNoMes, type LancamentoBase,
} from './regras'

const l = (p: Partial<LancamentoBase>): LancamentoBase => ({ kind: 'receita', amount: 1000, due_date: '2026-03-10', paid_date: null, paid_amount: null, category: 'Outros', ...p })

describe('lançamentos', () => {
  it('situação: liquidado, vencido ou pendente', () => {
    expect(situacao(l({ paid_date: '2026-03-01' }), '2026-04-01')).toBe('liquidado')
    expect(situacao(l({}), '2026-03-11')).toBe('vencido')
    expect(situacao(l({}), '2026-03-10')).toBe('pendente')
  })

  it('totais usam o valor pago (juros/desconto) nos liquidados', () => {
    const t = totais([
      l({ amount: 1000, paid_date: '2026-03-10', paid_amount: 1050 }),
      l({ kind: 'despesa', amount: 300, paid_date: '2026-03-02', paid_amount: 300 }),
      l({ amount: 500 }),
      l({ kind: 'despesa', amount: 200 }),
    ])
    expect(t).toEqual({ recebido: 1050, pago: 300, aReceber: 500, aPagar: 200, resultado: 750, previsto: 1050 })
  })

  it('mês pelo caixa: baixa manda; em aberto vale o vencimento', () => {
    const ls = [l({ due_date: '2026-02-25', paid_date: '2026-03-02', paid_amount: 1000 }), l({ due_date: '2026-03-31' }), l({ due_date: '2026-04-01' })]
    expect(doMes(ls, '2026-03')).toHaveLength(2)
  })

  it('vencidos somam receber e pagar separadamente', () => {
    expect(vencidos([l({ due_date: '2026-01-01' }), l({ kind: 'despesa', amount: 70, due_date: '2026-01-01' }), l({ due_date: '2026-09-01' })], '2026-03-01')).toEqual({
      quantidade: 2, receber: 1000, pagar: 70,
    })
  })

  it('fluxo de caixa acumula realizado e previsto a partir do saldo inicial', () => {
    const f = fluxoCaixa([
      l({ amount: 1000, due_date: '2026-02-01', paid_date: '2026-02-01', paid_amount: 1000 }),
      l({ kind: 'despesa', amount: 400, due_date: '2026-02-03' }),
      l({ amount: 9999, due_date: '2026-03-01' }), // outro mês
    ], '2026-02', 500)
    expect(f).toHaveLength(28)
    expect(f[0]).toEqual({ dia: '2026-02-01', entradas: 1000, saidas: 0, realizado: 1500, previsto: 1500 })
    expect(f[2]).toMatchObject({ saidas: 400, realizado: 1500, previsto: 1100 })
    expect(f.at(-1)).toMatchObject({ realizado: 1500, previsto: 1100 })
  })

  it('agrupa por categoria em ordem de valor', () => {
    expect(porCategoria([l({ kind: 'despesa', category: 'A', amount: 10 }), l({ kind: 'despesa', category: 'B', amount: 30 }), l({ kind: 'despesa', category: 'A', amount: 5 }), l({ category: 'C' })], 'despesa')).toEqual([
      { categoria: 'B', valor: 30 }, { categoria: 'A', valor: 15 },
    ])
  })

  it('CSV com BOM, ponto e vírgula, aspas escapadas e fórmulas neutralizadas', () => {
    expect(celulaCsv('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(celulaCsv('-10')).toBe(`"'-10"`)
    const csv = csvLancamentos([{ ...l({ paid_date: '2026-03-10', paid_amount: 1050 }), description: 'Mensalidade', party: 'Padaria', notes: '', account_id: 'c1' }], '2026-03-20', () => 'Conta principal')
    expect(csv.startsWith('﻿"Descrição";"Tipo"')).toBe(true)
    expect(csv.split('\r\n')[1]).toBe('"Mensalidade";"Receita";"Padaria";"Outros";"10,00";"10/03/2026";"Liquidado";"10/03/2026";"10,50";"Conta principal";""')
  })
})

describe('contratos', () => {
  it('dia do vencimento acompanha o 1º e respeita meses curtos', () => {
    expect(vencimentoNoMes('2026-01-31', '2026-02')).toBe('2026-02-28')
    expect(vencimentoNoMes('2026-01-31', '2028-02')).toBe('2028-02-29')
    expect(vencimentoNoMes('2026-01-10', '2026-06')).toBe('2026-06-10')
  })

  it('prevê as cobranças até o mês seguinte (igual ao banco), limitado ao término', () => {
    expect(cobrancasPrevistas({ kind: 'mensal', start_date: '2026-09-15', end_date: null }, '2026-11-29')).toEqual(['2026-09-15', '2026-10-15', '2026-11-15', '2026-12-15'])
    expect(cobrancasPrevistas({ kind: 'mensal', start_date: '2026-09-15', end_date: '2026-10-01' }, '2026-11-29')).toEqual(['2026-09-15', '2026-10-15'])
    expect(cobrancasPrevistas({ kind: 'mensal', start_date: '2027-03-05', end_date: null }, '2026-11-29')).toEqual([])
    expect(cobrancasPrevistas({ kind: 'pontual', start_date: '2027-03-05', end_date: null }, '2026-11-29')).toEqual(['2027-03-05'])
  })

  it('situação e receita recorrente', () => {
    const base = { kind: 'mensal' as const, start_date: '2026-01-01', end_date: null, cancelled_at: null, amount: 1000 }
    expect(situacaoContrato(base, '2026-05-01')).toBe('ativo')
    expect(situacaoContrato({ ...base, start_date: '2026-06-01' }, '2026-05-01')).toBe('agendado')
    expect(situacaoContrato({ ...base, end_date: '2026-04-30' }, '2026-05-01')).toBe('encerrado')
    expect(situacaoContrato({ ...base, cancelled_at: 'x' }, '2026-05-01')).toBe('cancelado')
    expect(receitaRecorrente([base, { ...base, kind: 'pontual' }, { ...base, cancelled_at: 'x' }, { ...base, start_date: '2026-06-01', amount: 500 }], '2026-05-01')).toBe(1500)
  })
})
