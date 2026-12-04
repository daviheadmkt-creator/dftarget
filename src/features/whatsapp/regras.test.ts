import { describe, expect, it } from 'vitest'
import { filtrarConversas, formatarTelefone, minutosNaJanela, parametrosDoModelo, previaModelo, sugerirRapidas, textoJanela, type Conversa } from './regras'

const c = (x: Partial<Conversa>): Conversa => ({ id: 'x', wa_id: '551187654321', name: '', client_id: null, deal_id: null, assigned_to: null, status: 'aberta', unread: 0, last_inbound_at: null, last_message_at: null, last_preview: '', ...x })

describe('whatsapp: regras', () => {
  it('janela de 24h', () => {
    const agora = Date.parse('2026-11-30T12:00:00Z')
    expect(minutosNaJanela(null, agora)).toBe(0)
    expect(minutosNaJanela('2026-11-29T11:00:00Z', agora)).toBe(0)
    expect(minutosNaJanela('2026-11-29T12:30:00Z', agora)).toBe(30)
    expect(textoJanela(30)).toBe('Janela fecha em 30 min')
    expect(textoJanela(600)).toBe('Janela aberta por mais 10h')
    expect(textoJanela(0)).toMatch(/fechada/)
  })

  it('modelos: parâmetros distintos e prévia', () => {
    expect(parametrosDoModelo('Olá {{1}}, {{2}} e de novo {{1}}')).toBe(2)
    expect(parametrosDoModelo('Sem parâmetros')).toBe(0)
    expect(previaModelo('Olá {{1}}, aqui é da {{2}}', ['Ana'])).toBe('Olá Ana, aqui é da {{2}}')
  })

  it('filtros, busca por nome/telefone/cliente e ordem', () => {
    const lista = [
      c({ id: 'a', name: 'Ana', assigned_to: 'eu', last_message_at: '2026-11-30T10:00:00Z' }),
      c({ id: 'b', name: 'Bruno', wa_id: '5521999990000', last_message_at: '2026-11-30T11:00:00Z', client_id: 'cli' }),
      c({ id: 'r', name: 'Rita', status: 'resolvida' }),
    ]
    expect(filtrarConversas(lista, 'abertas', 'eu', '').map((x) => x.id)).toEqual(['b', 'a'])
    expect(filtrarConversas(lista, 'minhas', 'eu', '').map((x) => x.id)).toEqual(['a'])
    expect(filtrarConversas(lista, 'nao_atribuidas', 'eu', '').map((x) => x.id)).toEqual(['b'])
    expect(filtrarConversas(lista, 'resolvidas', 'eu', '').map((x) => x.id)).toEqual(['r'])
    expect(filtrarConversas(lista, 'abertas', 'eu', '99999').map((x) => x.id)).toEqual(['b'])
    expect(filtrarConversas(lista, 'abertas', 'eu', 'padaria', (id) => (id === 'cli' ? 'Padaria Sol' : '')).map((x) => x.id)).toEqual(['b'])
  })

  it('telefone e respostas rápidas', () => {
    expect(formatarTelefone('5511987654321')).toBe('+55 11 98765-4321')
    expect(formatarTelefone('551187654321')).toBe('+55 11 8765-4321')
    expect(formatarTelefone('14155550123')).toBe('+14155550123')
    const r = [{ id: '1', shortcut: 'pix', body: 'Nossa chave Pix...' }, { id: '2', shortcut: 'prazo', body: 'O prazo...' }, { id: '3', shortcut: 'oi', body: 'Olá!' }]
    expect(sugerirRapidas('/p', r).map((x) => x.shortcut)).toEqual(['pix', 'prazo'])
    expect(sugerirRapidas('/', r)).toHaveLength(3)
    expect(sugerirRapidas('texto /p', r)).toEqual([])
  })
})
