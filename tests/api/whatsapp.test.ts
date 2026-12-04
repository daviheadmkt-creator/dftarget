import { describe, expect, it } from 'vitest'
import { createHmac } from 'node:crypto'
import { assinaturaValida, clienteWhatsApp, ErroWhatsApp, lerWebhook, tipoSeguro } from '../../api/_lib/whatsapp'

const SEGREDO = 'a'.repeat(32)
const assinar = (corpo: string) => 'sha256=' + createHmac('sha256', SEGREDO).update(corpo).digest('hex')

describe('assinatura da Meta', () => {
  it('confere o HMAC do corpo bruto; recusa ausente, malformado ou alterado', () => {
    const corpo = '{"object":"whatsapp_business_account","entry":[]}'
    expect(assinaturaValida(corpo, assinar(corpo), SEGREDO)).toBe(true)
    expect(assinaturaValida(corpo + ' ', assinar(corpo), SEGREDO)).toBe(false)
    expect(assinaturaValida(corpo, null, SEGREDO)).toBe(false)
    expect(assinaturaValida(corpo, 'sha256=abc', SEGREDO)).toBe(false)
    expect(assinaturaValida(corpo, assinar(corpo), 'b'.repeat(32))).toBe(false)
  })
})

describe('leitura do webhook', () => {
  const evento = (value: Record<string, unknown>) => ({ object: 'whatsapp_business_account', entry: [{ id: 'WABA', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { display_phone_number: '551140000000', phone_number_id: '123' }, ...value } }] }] })

  it('mensagens de texto, mídia, localização, botão e reação, com o nome do perfil', () => {
    const [lote] = lerWebhook(evento({
      contacts: [{ profile: { name: 'Ana' }, wa_id: '551187654321' }],
      messages: [
        { from: '551187654321', id: 'w1', timestamp: '1764500000', type: 'text', text: { body: 'Oi' } },
        { from: '551187654321', id: 'w2', timestamp: '1764500001', type: 'document', document: { id: 'm9', mime_type: 'application/pdf', filename: 'briefing.pdf', caption: 'segue' } },
        { from: '551187654321', id: 'w3', timestamp: '1764500002', type: 'location', location: { latitude: -23.5, longitude: -46.6, name: 'Loja' } },
        { from: '551187654321', id: 'w4', timestamp: '1764500003', type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'b1', title: 'Sim' } } },
        { from: '551187654321', id: 'w5', timestamp: '1764500004', type: 'reaction', reaction: { message_id: 'x', emoji: '👍' } },
        { from: '551187654321', id: 'w6', timestamp: '1764500005', type: 'unsupported' },
      ],
    }))
    expect(lote.phone_number_id).toBe('123')
    expect(lote.mensagens[0]).toEqual({ wa_id: '551187654321', nome: 'Ana', id: 'w1', ts: '1764500000', tipo: 'texto', texto: 'Oi' })
    expect(lote.mensagens[1]).toMatchObject({ tipo: 'documento', texto: 'segue', media_id: 'm9', mime: 'application/pdf', arquivo: 'briefing.pdf' })
    expect(lote.mensagens[2].texto).toBe('Loja — https://maps.google.com/?q=-23.5,-46.6')
    expect(lote.mensagens.slice(3).map((m) => [m.tipo, m.texto])).toEqual([['botao', 'Sim'], ['reacao', '👍'], ['outro', '(tipo de mensagem não suportado; veja no celular)']])
  })

  it('status traduzidos com erro; outros objetos e campos são ignorados', () => {
    const [lote] = lerWebhook(evento({ statuses: [
      { id: 's1', status: 'delivered', timestamp: '1', recipient_id: '55' },
      { id: 's2', status: 'failed', errors: [{ code: 131026, title: 'Message undeliverable' }] },
      { id: 's3', status: 'deleted' },
    ] }))
    expect(lote.status).toEqual([{ id: 's1', status: 'entregue', erro: '' }, { id: 's2', status: 'falhou', erro: 'Message undeliverable' }])
    expect(lerWebhook({ object: 'page', entry: [] })).toEqual([])
    expect(lerWebhook({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'account_update', value: {} }] }] })).toEqual([])
  })
})

describe('envio pela Graph API (simulada)', () => {
  function api(respostas: [number, unknown][]) {
    const pedidos: { url: string; corpo: Record<string, unknown> | undefined; auth: string | null }[] = []
    let i = 0
    const f = (async (url: string, init?: RequestInit) => {
      pedidos.push({ url, corpo: init?.body ? JSON.parse(String(init.body)) : undefined, auth: new Headers(init?.headers).get('authorization') })
      const [st, c] = respostas[i++]
      return c instanceof ArrayBuffer ? new Response(c, { status: st }) : new Response(JSON.stringify(c), { status: st })
    }) as typeof fetch
    return { f, pedidos }
  }

  it('texto e modelo no formato da Meta', async () => {
    const a = api([[200, { messages: [{ id: 'wamid.A' }] }], [200, { messages: [{ id: 'wamid.B' }] }]])
    const wa = clienteWhatsApp('v24.0', '123', 'tok', a.f)
    expect(await wa.enviarTexto('551187654321', 'Olá')).toBe('wamid.A')
    expect(a.pedidos[0]).toMatchObject({ url: 'https://graph.facebook.com/v24.0/123/messages', auth: 'Bearer tok' })
    expect(a.pedidos[0].corpo).toEqual({ messaging_product: 'whatsapp', recipient_type: 'individual', to: '551187654321', type: 'text', text: { body: 'Olá', preview_url: true } })
    await wa.enviarModelo('551187654321', 'retomar_contato', 'pt_BR', ['Ana', 'DFTARGET'])
    expect(a.pedidos[1].corpo).toMatchObject({ type: 'template', template: { name: 'retomar_contato', language: { code: 'pt_BR' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: 'Ana' }, { type: 'text', text: 'DFTARGET' }] }] } })
  })

  it('erro da Meta vira mensagem em português', async () => {
    const a = api([[400, { error: { message: 'Re-engagement message', code: 131047 } }]])
    const e = await clienteWhatsApp('v24.0', '123', 'tok', a.f).enviarTexto('55', 'x').catch((x) => x)
    expect(e).toBeInstanceOf(ErroWhatsApp)
    expect(e.message).toMatch(/24h/)
    const b = api([[400, { error: { message: 'Algo novo', code: 999 } }]])
    await expect(clienteWhatsApp('v24.0', '1', 't', b.f).enviarTexto('55', 'x')).rejects.toThrow('Algo novo')
  })

  it('mídia: busca a URL temporária e baixa com o token', async () => {
    const a = api([[200, { url: 'https://lookaside.fbsbx.com/x', mime_type: 'image/jpeg', file_size: 3 }], [200, new Uint8Array([1, 2, 3]).buffer]])
    const r = await clienteWhatsApp('v24.0', '123', 'tok', a.f).baixarMidia('m9')
    expect(r.mime).toBe('image/jpeg')
    expect(new Uint8Array(r.bytes)).toEqual(new Uint8Array([1, 2, 3]))
    expect(a.pedidos.map((p) => [p.url, p.auth])).toEqual([['https://graph.facebook.com/v24.0/m9', 'Bearer tok'], ['https://lookaside.fbsbx.com/x', 'Bearer tok']])
  })
})

describe('arquivos recebidos', () => {
  it('só tipos seguros abrem no navegador; HTML/SVG/scripts viram download', () => {
    expect(tipoSeguro('image/jpeg')).toBe('image/jpeg')
    expect(tipoSeguro('audio/ogg; codecs=opus')).toBe('audio/ogg')
    expect(tipoSeguro('application/pdf')).toBe('application/pdf')
    for (const t of ['text/html', 'image/svg+xml', 'application/javascript', 'text/xml', 'application/xhtml+xml', '']) expect(tipoSeguro(t)).toBe('application/octet-stream')
  })
})
