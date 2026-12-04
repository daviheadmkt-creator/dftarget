import { describe, expect, it } from 'vitest'
import { indicadores, proximoPasso, situacaoPasso, somarDias, type NegocioResumo, type PassoCadencia } from './regras'

const passo = (day: number, feito = false): PassoCadencia => ({ id: String(day), day, channel: 'E-mail', title: `D${day}`, done_at: feito ? '2026-01-01T00:00:00Z' : null })

describe('cadência', () => {
  it('soma dias atravessando mês e ano bissexto', () => {
    expect(somarDias('2026-01-30', 2)).toBe('2026-02-01')
    expect(somarDias('2028-02-28', 1)).toBe('2028-02-29')
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01')
  })
  it('próximo passo é o primeiro pendente por dia, com vencimento', () => {
    const p = proximoPasso('2026-03-01', [passo(4), passo(0, true), passo(2)])
    expect(p).toMatchObject({ day: 2, vence: '2026-03-03' })
    expect(proximoPasso('2026-03-01', [passo(0, true)])).toBeNull()
  })
  it('classifica o passo', () => {
    expect(situacaoPasso('2026-03-01', passo(1), '2026-03-05')).toBe('atrasado')
    expect(situacaoPasso('2026-03-01', passo(4), '2026-03-05')).toBe('hoje')
    expect(situacaoPasso('2026-03-01', passo(9), '2026-03-05')).toBe('futuro')
    expect(situacaoPasso('2026-03-01', passo(1, true), '2026-03-05')).toBe('feito')
  })
})

describe('indicadores do funil', () => {
  const n = (p: Partial<NegocioResumo>): NegocioResumo => ({
    stage: 'prospeccao', value: 100000, billing: 'mensal', probability: 50, cadence_start: '2026-03-01', won_at: null, steps: [], ...p,
  })
  it('soma funil aberto, previsão ponderada, ganhos do mês e conversão', () => {
    const r = indicadores(
      [
        n({}),
        n({ value: 300000, probability: 20, steps: [passo(0)] }),
        n({ stage: 'ganho', won_at: '2026-03-10T12:00:00Z', value: 250000 }),
        n({ stage: 'ganho', won_at: '2026-02-10T12:00:00Z' }),
        n({ stage: 'perdido' }),
      ],
      '2026-03-15',
    )
    expect(r).toEqual({ abertos: 2, valorFunil: 400000, previsao: 110000, ganhosMes: 1, mrrGanhoMes: 250000, taxaConversao: 67, cadenciasHoje: 1 })
  })
  it('sem negócios fechados a conversão é zero', () => expect(indicadores([n({})], '2026-03-01').taxaConversao).toBe(0))
})
