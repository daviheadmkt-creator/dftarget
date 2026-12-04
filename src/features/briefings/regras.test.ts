import { describe, expect, it } from 'vitest'
import { camposDoModelo, idCampo, MODELOS, textoResposta, urlFormulario, validar, type Campo } from './regras'

const campos: Campo[] = [
  { id: 'nome', type: 'texto', label: 'Nome', required: true },
  { id: 'obj', type: 'opcao', label: 'Objetivo', options: ['Vendas', 'Marca'] },
  { id: 'redes', type: 'multipla', label: 'Redes', options: ['Instagram'] },
  { id: 'site', type: 'link', label: 'Site' },
  { id: 'logo', type: 'sim_nao', label: 'Logo?' },
  { id: 's', type: 'secao', label: 'Seção' },
]

describe('formulários', () => {
  it('ids a partir da pergunta, únicos', () => {
    expect(idCampo('Nome da empresa?', [])).toBe('nome_da_empresa')
    expect(idCampo('Nome da empresa', ['nome_da_empresa'])).toBe('nome_da_empresa_2')
    expect(idCampo('???', [])).toBe('campo')
  })
  it('validação igual à do banco', () => {
    expect(validar(campos, {})).toEqual({ nome: 'Obrigatório' })
    expect(validar(campos, { nome: 'A', obj: 'X', redes: ['Orkut'], site: 'javascript:x', logo: 'sim' as unknown as boolean })).toEqual({
      obj: 'Opção inválida', redes: 'Opção inválida', site: 'Comece com https://', logo: 'Responda sim ou não',
    })
    expect(validar(campos, { nome: 'A', obj: 'Vendas', redes: ['Instagram'], site: 'https://x.com', logo: true })).toEqual({})
  })
  it('texto das respostas e link', () => {
    expect(textoResposta(campos[2], ['Instagram', 'TikTok'])).toBe('Instagram, TikTok')
    expect(textoResposta(campos[4], false)).toBe('Não')
    expect(textoResposta({ id: 'd', type: 'data', label: 'D' }, '2026-12-31')).toBe('31/12/2026')
    expect(urlFormulario('https://x', 'ab')).toBe('https://x/formulario#ab')
  })
  it('modelos prontos geram ids válidos e únicos', () => {
    for (const m of MODELOS) {
      const cs = camposDoModelo(m)
      expect(new Set(cs.map((x) => x.id)).size).toBe(cs.length)
      expect(cs.every((x) => /^[a-z0-9_]{1,40}$/.test(x.id))).toBe(true)
    }
  })
})
