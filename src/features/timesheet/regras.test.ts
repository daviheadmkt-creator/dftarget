import { describe, expect, it } from 'vitest'
import { emRisco, faixaUtilizacao, horas, isoParaLocal, localParaIso, margem, porDia, relogio, semana, utilizacao, validarIntervalo } from './regras'

describe('timesheet', () => {
  it('formata horas e cronômetro', () => {
    expect(horas(135)).toBe('2h15')
    expect(horas(120)).toBe('2h')
    expect(horas(45)).toBe('45min')
    expect(horas(0)).toBe('0h')
    expect(relogio(3723)).toBe('1:02:03')
  })
  it('utilização e faixas', () => {
    expect(utilizacao(2400, 2400)).toBe(100)
    expect(utilizacao(10, 0)).toBeNull()
    expect([faixaUtilizacao(40), faixaUtilizacao(90), faixaUtilizacao(130)]).toEqual(['ociosa', 'saudavel', 'sobrecarga'])
  })
  it('semana de segunda a domingo e fuso de São Paulo', () => {
    expect(semana('2026-11-29')).toEqual(['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'])
    expect(semana('2026-11-23')[0]).toBe('2026-11-23')
    expect(localParaIso('2026-11-02', '09:00')).toBe('2026-11-02T12:00:00.000Z')
    expect(isoParaLocal('2026-11-03T01:30:00Z')).toEqual({ dia: '2026-11-02', hora: '22:30' })
    const m = porDia([{ started_at: '2026-11-03T01:30:00Z', minutes: 30 }, { started_at: '2026-11-02T12:00:00Z', minutes: 60 }])
    expect(m.get('2026-11-02')).toBe(90)
  })
  it('valida o lançamento manual', () => {
    const agora = new Date('2026-11-29T15:00:00Z')
    expect(validarIntervalo('2026-11-29', '09:00', '08:00', agora)).toMatch(/depois do início/)
    expect(validarIntervalo('2026-11-29', '11:00', '13:00', agora)).toMatch(/futuro/)
    expect(validarIntervalo('2026-11-29', '09:00', '11:30', agora)).toBeNull()
  })
  it('margem e risco do projeto', () => {
    expect(margem({ receita: 600000, custo_total: 150000, despesa: 50000, orcamento: 600000 })).toEqual({ base: 600000, resultado: 400000, pct: 66.7, previsto: false })
    expect(margem({ receita: 0, custo_total: 100000, despesa: 0, orcamento: 500000 })).toMatchObject({ base: 500000, previsto: true })
    expect(margem({ receita: null, custo_total: null, despesa: null, orcamento: null })).toBeNull()
    expect(emRisco({ progresso: 20, tempo_decorrido: 70 })).toBe(true)
    expect(emRisco({ progresso: 60, tempo_decorrido: 70 })).toBe(false)
  })
})
