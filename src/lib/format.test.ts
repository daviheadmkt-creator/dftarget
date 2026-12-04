import { describe, expect, it } from 'vitest'
import { brl, centavosParaTexto, data, iniciais, paraCentavos } from './format'
import { validarNovaSenha } from '@/features/auth/senha'
import { permissoes } from '@/features/auth/papeis'

describe('dinheiro em centavos', () => {
  it('converte texto brasileiro em centavos sem erro de arredondamento', () => {
    expect(paraCentavos('1.234,56')).toBe(123456)
    expect(paraCentavos('0,1')).toBe(10)
    expect(paraCentavos('R$ 99,99')).toBe(9999)
    expect(paraCentavos('10')).toBe(1000)
    expect(paraCentavos('abc')).toBeNull()
    expect(paraCentavos('1,234')).toBeNull()
  })
  it('formata centavos', () => {
    expect(brl(123456).replace(/\s/g, ' ')).toBe('R$ 1.234,56')
    expect(centavosParaTexto(5)).toBe('0,05')
  })
})

describe('datas e textos', () => {
  it('formata data sem deslocar fuso', () => expect(data('2026-01-01')).toBe('01/01/2026'))
  it('iniciais', () => {
    expect(iniciais('Davi Ferreira Santos')).toBe('DF')
    expect(iniciais('')).toBe('?')
  })
})

describe('senha', () => {
  it('exige 10 caracteres com letras e números e confirmação igual', () => {
    expect(validarNovaSenha('curta1', 'curta1')).toMatch(/10 caracteres/)
    expect(validarNovaSenha('semnumeroaqui', 'semnumeroaqui')).toMatch(/número/)
    expect(validarNovaSenha('senhaboa123', 'senhaboa124')).toMatch(/não conferem/)
    expect(validarNovaSenha('senhaboa123', 'senhaboa123')).toBeNull()
  })
})

describe('papéis (espelham o banco)', () => {
  it('editor edita a operação mas não o financeiro nem a equipe', () => {
    expect(permissoes('editor')).toMatchObject({ editar: true, financeiro: false, administrar: false })
  })
  it('financeiro só lança no financeiro', () => {
    expect(permissoes('financeiro')).toMatchObject({ editar: false, financeiro: true })
  })
  it('sem papel não lê nada', () => expect(permissoes(null).ler).toBe(false))
})
