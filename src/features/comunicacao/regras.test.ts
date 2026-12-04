import { describe, expect, it } from 'vitest'
import { agrupar, mencoesNoTexto, rotuloDia, termoMencao, trechos } from './regras'

const equipe = [{ id: '1', nome: 'Ana' }, { id: '2', nome: 'Ana Paula' }, { id: '3', nome: 'Rui' }]

describe('chat', () => {
  it('menções pelo nome completo, sem confundir prefixos', () => {
    expect(mencoesNoTexto('Oi @ana paula, viu?', equipe)).toEqual(['2'])
    expect(mencoesNoTexto('@Ana e @Rui', equipe)).toEqual(['1', '3'])
    expect(mencoesNoTexto('email ana@x.com @Ruiz', equipe)).toEqual([])
  })
  it('detecta o termo digitado depois do @', () => {
    expect(termoMencao('Olá @An', 7)).toBe('An')
    expect(termoMencao('Olá', 3)).toBeNull()
    expect(termoMencao('a@b', 3)).toBeNull()
  })
  it('quebra em texto, links e menções (nada vira HTML)', () => {
    expect(trechos('Veja https://x.com/a?b=1 @Ana Paula <b>ok</b>', equipe)).toEqual([
      { tipo: 'texto', valor: 'Veja ' }, { tipo: 'link', valor: 'https://x.com/a?b=1' }, { tipo: 'texto', valor: ' ' },
      { tipo: 'mencao', valor: '@Ana Paula' }, { tipo: 'texto', valor: ' <b>ok</b>' },
    ])
    expect(trechos('javascript:alert(1)', equipe)).toEqual([{ tipo: 'texto', valor: 'javascript:alert(1)' }])
  })
  it('agrupa por dia (São Paulo) e junta mensagens seguidas do mesmo autor', () => {
    const g = agrupar([
      { author_id: 'a', created_at: '2026-12-02T02:00:00Z' }, // 01/12 23h em SP
      { author_id: 'a', created_at: '2026-12-02T12:00:00Z' },
      { author_id: 'a', created_at: '2026-12-02T12:03:00Z' },
      { author_id: 'b', created_at: '2026-12-02T12:04:00Z' },
    ])
    expect(g.map((d) => d.dia)).toEqual(['2026-12-01', '2026-12-02'])
    expect(g[1].itens.map((i) => i.continua)).toEqual([false, true, false])
    expect(rotuloDia('2026-12-02', '2026-12-02')).toBe('Hoje')
    expect(rotuloDia('2026-12-01', '2026-12-02')).toBe('Ontem')
    expect(rotuloDia('2026-11-20', '2026-12-02')).toBe('20/11/2026')
  })
})
