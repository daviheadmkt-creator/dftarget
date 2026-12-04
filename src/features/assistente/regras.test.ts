import { describe, expect, it } from 'vitest'
import { blocos, historicoParaEnvio, linkInterno, trechos } from './regras'

describe('assistente: regras', () => {
  it('histórico descarta erros e começa no usuário', () => {
    expect(historicoParaEnvio([
      { papel: 'assistente', texto: 'Olá!' },
      { papel: 'usuario', texto: 'a' },
      { papel: 'assistente', texto: 'falhou', erro: true },
      { papel: 'usuario', texto: 'b' },
    ])).toEqual([{ papel: 'usuario', texto: 'a' }, { papel: 'usuario', texto: 'b' }])
  })

  it('negrito vira trecho, sem HTML', () => {
    expect(trechos('Há **2** tarefas <b>x</b>')).toEqual([
      { texto: 'Há ', negrito: false }, { texto: '2', negrito: true }, { texto: ' tarefas <b>x</b>', negrito: false },
    ])
  })

  it('markdown simples: título, parágrafo, listas', () => {
    const b = blocos('## Resumo\nTudo **bem**\ncontinua\n\n- um\n- dois\n1. primeiro\n2) segundo')
    expect(b.map((x) => x.tipo)).toEqual(['titulo', 'paragrafo', 'lista', 'lista'])
    expect(b[1]).toEqual({ tipo: 'paragrafo', trechos: [{ texto: 'Tudo ', negrito: false }, { texto: 'bem', negrito: true }, { texto: ' continua', negrito: false }] })
    expect(b[2]).toMatchObject({ ordenada: false, itens: [[{ texto: 'um' }], [{ texto: 'dois' }]] })
    expect(b[3]).toMatchObject({ ordenada: true })
  })

  it('links só internos', () => {
    expect(linkInterno('/tarefas?tarefa=abc-1')).toBe(true)
    expect(linkInterno('//mal.com')).toBe(false)
    expect(linkInterno('https://mal.com')).toBe(false)
    expect(linkInterno('javascript:alert(1)')).toBe(false)
  })
})
