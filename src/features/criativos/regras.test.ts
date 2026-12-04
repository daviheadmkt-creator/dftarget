import { describe, expect, it } from 'vitest'
import { atrasado, indicadores, mensagemCliente, movimentosPermitidos, nomeSeguro, tamanho, tokenDaUrl, urlAprovacao, validarArquivo } from './regras'

describe('criativos', () => {
  it('movimentos manuais seguem o banco (aprovação só pela revisão)', () => {
    expect(movimentosPermitidos('briefing')).toEqual(['criacao', 'revisao_interna'])
    expect(movimentosPermitidos('aguardando_cliente')).toEqual([])
    expect(movimentosPermitidos('aprovado')).toContain('publicado')
    expect(movimentosPermitidos('publicado')).toEqual([])
  })

  it('atraso e indicadores', () => {
    expect(atrasado({ status: 'aguardando_cliente', approval_due: '2026-03-01' }, '2026-03-02')).toBe(true)
    expect(atrasado({ status: 'aprovado', approval_due: '2026-03-01' }, '2026-03-02')).toBe(false)
    const i = indicadores([
      { status: 'briefing', approval_due: null }, { status: 'ajustes', approval_due: '2026-01-01' }, { status: 'aguardando_cliente', approval_due: null },
      { status: 'agendado', approval_due: null }, { status: 'publicado', approval_due: null },
    ], '2026-02-01')
    expect(i).toEqual({ producao: 2, revisao: 0, cliente: 1, aprovados: 1, publicados: 1, atrasados: 1 })
  })

  it('valida arquivos e gera nomes seguros', () => {
    expect(validarArquivo({ name: 'a.png', type: 'image/png', size: 10 })).toBeNull()
    expect(validarArquivo({ name: 'a.exe', type: 'application/x-msdownload', size: 10 })).toMatch(/formato/)
    expect(validarArquivo({ name: 'v.mp4', type: 'video/mp4', size: 51 * 1024 * 1024 })).toMatch(/50 MB/)
    expect(nomeSeguro('Promoção de Natal (final) v2.PNG')).toBe('Promocao_de_Natal_final_v2.PNG')
    expect(nomeSeguro('../../etc/passwd')).toBe('etc_passwd')
    expect(nomeSeguro('***')).toBe('arquivo')
    expect(tamanho(2048)).toBe('2 KB')
    expect(tamanho(5.5 * 1024 * 1024)).toBe('5,5 MB')
  })

  it('link do cliente: token no fragmento e validado', () => {
    const t = 'ab'.repeat(32)
    expect(urlAprovacao('https://erp.df.com', t)).toBe(`https://erp.df.com/aprovacao#${t}`)
    expect(tokenDaUrl(`#${t}`)).toBe(t)
    expect(tokenDaUrl('#xyz')).toBeNull()
    const m = mensagemCliente({ aprovador: 'Ana (marketing)', agencia: 'DFTARGET', quantidade: 2, url: 'https://x', validade: '10/12/2026' })
    expect(m).toMatch(/^Olá, Ana! Aqui é da DFTARGET\. Temos 2 materiais para a sua aprovação: https:\/\/x/)
  })
})
