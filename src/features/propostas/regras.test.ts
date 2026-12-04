import { describe, expect, it } from 'vitest'
import { avaliarDiagnostico, DIAGNOSTICO, numeroProposta, pontuacaoBant, progressoMeta, situacaoExibida, totais, urlProposta, valorPrimeiroAno } from './regras'

describe('propostas', () => {
  it('totais com desconto iguais aos do banco', () => {
    const t = totais([
      { quantity: 1, unit_price: 200000, billing: 'mensal' }, { quantity: 1, unit_price: 150000, billing: 'mensal' }, { quantity: 1, unit_price: 500000, billing: 'pontual' },
    ], 10)
    expect(t).toMatchObject({ mensal: 315000, pontual: 450000, desconto: 85000 })
    expect(valorPrimeiroAno(t)).toBe(450000 + 12 * 315000)
    expect(totais([{ quantity: 2.5, unit_price: 1000, billing: 'pontual' }], 0).pontual).toBe(2500)
  })
  it('situação, número e link', () => {
    expect(situacaoExibida({ status: 'enviada', valid_until: '2026-11-01' }, '2026-11-02')).toBe('expirada')
    expect(situacaoExibida({ status: 'aceita', valid_until: '2026-11-01' }, '2026-11-02')).toBe('aceita')
    expect(numeroProposta(7)).toBe('#0007')
    expect(urlProposta('https://erp.x', 'ab')).toBe('https://erp.x/proposta#ab')
  })
})

describe('qualificação', () => {
  it('BANT: 25 por critério; nada respondido = null', () => {
    expect(pontuacaoBant({ qual_budget: true, qual_need: true, qual_authority: false })).toBe(50)
    expect(pontuacaoBant({})).toBeNull()
  })
  it('diagnóstico: pontuação 0–100 e temperatura sugerida', () => {
    const melhor = Object.fromEntries(DIAGNOSTICO.map((p) => [p.chave, [...p.opcoes].sort((a, b) => b.pontos - a.pontos)[0].texto]))
    expect(avaliarDiagnostico(melhor)).toMatchObject({ score: 100, temperatura: 'quente', respondidas: 6 })
    const fraco = Object.fromEntries(DIAGNOSTICO.map((p) => [p.chave, [...p.opcoes].sort((a, b) => a.pontos - b.pontos)[0].texto]))
    expect(avaliarDiagnostico(fraco)!.temperatura).toBe('frio')
    expect(avaliarDiagnostico({})).toBeNull()
  })
  it('progresso da meta', () => {
    expect(progressoMeta(500, 1000)).toBe(50)
    expect(progressoMeta(1, 0)).toBeNull()
  })
})
