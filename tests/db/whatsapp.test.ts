import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, convidado: string, estranho: string
let org: string, outraOrg: string, cliente: string, contato: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
const servico = <T,>(sql: string, params: unknown[] = []) =>
  db.pg.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE service_role`)
    return (await tx.query<T>(sql, params)).rows
  })
const TOKEN = 'EAAG' + 'x'.repeat(40)
const SEGREDO = 'a'.repeat(32)
const ingerir = (mensagens: unknown[], status: unknown[] = [], numero = '1234567890') =>
  servico<{ r: { mensagens: number } }>(`SELECT public.wa_ingest($1, $2, $3, $4) AS r`, [org, numero, JSON.stringify(mensagens), JSON.stringify(status)])
const msg = (id: string, texto: string, extra: Record<string, unknown> = {}) => ({ wa_id: '5511987654321', nome: 'Ana Souza', id, tipo: 'texto', texto, ts: String(Math.floor(Date.now() / 1000)), ...extra })
const contatoRow = () => um(db.admin<{ unread: number; status: string; client_id: string | null; last_preview: string; assigned_to: string | null }>(`SELECT unread, status, client_id, last_preview, assigned_to FROM public.whatsapp_contacts WHERE id = $1`, [contato]))

beforeAll(async () => {
  db = await criarBanco()
  admin = await db.criarUsuario('admin@df.com', 'Davi')
  editor = await db.criarUsuario('editor@df.com', 'Elisa')
  revisor = await db.criarUsuario('rev@df.com', 'Rui')
  convidado = await db.criarUsuario('free@df.com', 'Fábio')
  estranho = await db.criarUsuario('x@outra.com', 'Xavier')
  org = (await um(db.como<{ id: string }>(admin, `SELECT public.create_workspace('DFTARGET') AS id`))).id
  for (const [e, p] of [['editor@df.com', 'editor'], ['rev@df.com', 'revisor'], ['free@df.com', 'convidado']]) await db.como(admin, `SELECT public.invite_member($1, $2, $3)`, [org, e, p])
  outraOrg = (await um(db.admin<{ id: string }>(`INSERT INTO public.organizations(name, owner_id) VALUES ('Outra', $1) RETURNING id`, [estranho]))).id
  await db.admin(`INSERT INTO public.organization_members VALUES ($1, $2, 'admin')`, [outraOrg, estranho])
  // celular cadastrado com o 9º dígito; o WhatsApp entrega sem ele
  cliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company, phone) VALUES ($1, 'Padaria Sol', '(11) 98765-4321') RETURNING id`, [org]))).id
})

describe('configuração', () => {
  it('só admin conecta; segredos no cofre; verify token devolvido uma vez', async () => {
    expect(await falha(db.como(editor, `SELECT public.wa_configure($1, '1234567890', '999', '+55 11 4000-0000', 'v24.0', $2, $3)`, [org, TOKEN, SEGREDO]))).toMatch(/Apenas administradores/)
    expect(await falha(db.como(admin, `SELECT public.wa_configure($1, '1234567890', '999', '', 'v24.0', $2, 'curto')`, [org, TOKEN]))).toMatch(/App Secret inválido/)
    const v = (await um(db.como<{ v: string }>(admin, `SELECT public.wa_configure($1, '1234567890', '999', '+55 11 4000-0000', 'v24.0', $2, $3) AS v`, [org, TOKEN, SEGREDO]))).v
    expect(v).toMatch(/^[a-f0-9]{64}$/)
    expect((await um(servico<{ ok: boolean }>(`SELECT public.wa_verify($1, $2) AS ok`, [org, v]))).ok).toBe(true)
    expect((await um(servico<{ ok: boolean }>(`SELECT public.wa_verify($1, 'errado') AS ok`, [org]))).ok).toBe(false)
    // alterar sem trocar segredos não devolve token novo
    expect((await um(db.como<{ v: string | null }>(admin, `SELECT public.wa_configure($1, '1234567890', '999', '+55 11 4000-0000', 'v24.0') AS v`, [org]))).v).toBeNull()
    const cred = (await um(servico<{ c: Record<string, string> }>(`SELECT public.wa_credentials($1) AS c`, [org]))).c
    expect(cred).toEqual({ phone_number_id: '1234567890', versao: 'v24.0', token: TOKEN, app_secret: SEGREDO })
    expect(await falha(db.como(admin, `SELECT public.wa_credentials($1)`, [org]))).toMatch(/permission denied/)
    expect(await falha(db.como(admin, `SELECT * FROM public.whatsapp_accounts`))).toMatch(/permission denied/)
    expect((await um(db.como<{ s: { conectado: boolean } }>(revisor, `SELECT public.wa_status($1) AS s`, [org]))).s.conectado).toBe(true)
  })
})

describe('recebimento', () => {
  it('cria a conversa, liga ao cliente pelo telefone (sem o 9º dígito) e ignora repetidas', async () => {
    const r = await um(ingerir([msg('wamid.1', 'Oi, quero um orçamento', { wa_id: '551187654321' })]))
    expect(r.r.mensagens).toBe(1)
    contato = (await um(db.admin<{ id: string }>(`SELECT id FROM public.whatsapp_contacts`))).id
    expect(await contatoRow()).toMatchObject({ unread: 1, status: 'aberta', client_id: cliente, last_preview: 'Oi, quero um orçamento' })
    expect((await um(ingerir([msg('wamid.1', 'Oi, quero um orçamento', { wa_id: '551187654321' })]))).r.mensagens).toBe(0)
    expect((await um(ingerir([msg('wamid.x', 'outro número')], [], '999999'))).r).toEqual({ ignorado: 'número de outra conta' })
  })

  it('mídia vira prévia; membros leem, convidado e estranhos não', async () => {
    await ingerir([msg('wamid.2', 'Segue o logo', { wa_id: '551187654321', tipo: 'imagem', media_id: 'm123', mime: 'image/jpeg' })])
    expect(await contatoRow()).toMatchObject({ unread: 2, last_preview: '📷 Imagem' })
    expect(await db.como(revisor, `SELECT id FROM public.whatsapp_messages`)).toHaveLength(2)
    expect(await db.como(convidado, `SELECT id FROM public.whatsapp_messages`)).toHaveLength(0)
    expect(await db.como(estranho, `SELECT id FROM public.whatsapp_contacts`)).toHaveLength(0)
    const midia = (await um(db.admin<{ id: string }>(`SELECT id FROM public.whatsapp_messages WHERE media_id = 'm123'`))).id
    expect((await um(db.como<{ m: Record<string, string> }>(revisor, `SELECT public.wa_media_info($1) AS m`, [midia]))).m).toMatchObject({ media_id: 'm123', mime: 'image/jpeg' })
    expect((await um(db.como<{ m: unknown }>(estranho, `SELECT public.wa_media_info($1) AS m`, [midia]))).m).toBeNull()
    await db.como(revisor, `SELECT public.wa_mark_read($1)`, [contato])
    expect((await contatoRow()).unread).toBe(0)
  })
})

describe('envio e status', () => {
  let saida: string
  it('revisor não responde; texto dentro da janela de 24h vira "enviando"', async () => {
    expect(await falha(db.como(revisor, `SELECT public.wa_send_prepare($1, 'Olá')`, [contato]))).toMatch(/sem permissão/)
    const p = (await um(db.como<{ p: { mensagem: string; para: string; texto: string; org: string } }>(editor, `SELECT public.wa_send_prepare($1, ' Olá, Ana! ') AS p`, [contato]))).p
    expect(p).toMatchObject({ para: '551187654321', texto: 'Olá, Ana!', org })
    saida = p.mensagem
    expect(await contatoRow()).toMatchObject({ assigned_to: editor, last_preview: 'Você: Olá, Ana!' })
  })

  it('status que chega antes do id é guardado e aplicado; status não regride', async () => {
    await ingerir([], [{ id: 'wamid.out1', status: 'entregue' }])
    await servico(`SELECT public.wa_send_result($1, 'wamid.out1')`, [saida])
    const st = () => um(db.admin<{ status: string; error: string }>(`SELECT status, error FROM public.whatsapp_messages WHERE id = $1`, [saida]))
    expect((await st()).status).toBe('entregue')
    await ingerir([], [{ id: 'wamid.out1', status: 'enviada' }])
    expect((await st()).status).toBe('entregue')
    await ingerir([], [{ id: 'wamid.out1', status: 'lida' }])
    expect((await st()).status).toBe('lida')
    await ingerir([], [{ id: 'wamid.out1', status: 'falhou', erro: 'x' }])
    expect((await st()).status).toBe('lida') // já lida: falha tardia ignorada
  })

  it('falha no envio fica registrada', async () => {
    const p = (await um(db.como<{ p: { mensagem: string } }>(editor, `SELECT public.wa_send_prepare($1, 'teste') AS p`, [contato]))).p
    await servico(`SELECT public.wa_send_result($1, NULL, 'Número sem WhatsApp')`, [p.mensagem])
    expect(await um(db.admin(`SELECT status, error FROM public.whatsapp_messages WHERE id = $1`, [p.mensagem]))).toEqual({ status: 'falhou', error: 'Número sem WhatsApp' })
  })

  it('fora da janela só modelo, com os parâmetros certos', async () => {
    await db.admin(`UPDATE public.whatsapp_contacts SET last_inbound_at = now() - interval '25 hours' WHERE id = $1`, [contato])
    expect(await falha(db.como(editor, `SELECT public.wa_send_prepare($1, 'oi')`, [contato]))).toMatch(/janela de 24 horas/)
    expect(await falha(db.como(editor, `INSERT INTO public.whatsapp_templates(organization_id, name, body) VALUES ($1, 'x', 'y')`, [org]))).toMatch(/row-level security/)
    const t = (await um(db.como<{ id: string }>(admin, `INSERT INTO public.whatsapp_templates(organization_id, name, body) VALUES ($1, 'retomar_contato', 'Olá {{1}}, aqui é da {{2}}. Podemos continuar?') RETURNING id`, [org]))).id
    expect(await falha(db.como(editor, `SELECT public.wa_send_prepare($1, NULL, $2, ARRAY['Ana'])`, [contato, t]))).toMatch(/pede 2 parâmetro/)
    const p = (await um(db.como<{ p: { modelo: { nome: string; idioma: string; parametros: string[] }; texto: null } }>(editor, `SELECT public.wa_send_prepare($1, NULL, $2, ARRAY['Ana', 'DFTARGET']) AS p`, [contato, t]))).p
    expect(p.modelo).toEqual({ nome: 'retomar_contato', idioma: 'pt_BR', parametros: ['Ana', 'DFTARGET'] })
    expect((await um(db.admin<{ body: string; type: string }>(`SELECT body, type FROM public.whatsapp_messages WHERE template_name = 'retomar_contato'`)))).toEqual({ body: 'Olá Ana, aqui é da DFTARGET. Podemos continuar?', type: 'modelo' })
  })
})

describe('caixa compartilhada', () => {
  it('atribuir avisa a pessoa e a próxima mensagem também; resolver zera não lidas; nova mensagem reabre', async () => {
    expect(await falha(db.como(revisor, `SELECT public.wa_update_contact($1, '{"status":"resolvida"}')`, [contato]))).toMatch(/não encontrada/)
    await db.como(editor, `SELECT public.wa_update_contact($1, $2)`, [contato, JSON.stringify({ assigned_to: admin })])
    expect(await db.como(admin, `SELECT title FROM public.notifications`)).toEqual([{ title: 'Conversa de WhatsApp atribuída a você' }])
    await db.como(editor, `SELECT public.wa_update_contact($1, '{"status":"resolvida"}')`, [contato])
    await ingerir([msg('wamid.3', 'Mais uma dúvida', { wa_id: '551187654321' })])
    expect(await contatoRow()).toMatchObject({ status: 'aberta', unread: 1 })
    expect((await db.como<{ title: string }>(admin, `SELECT title FROM public.notifications ORDER BY created_at`)).map((n) => n.title)).toContain('WhatsApp: Ana Souza')
    expect(await falha(db.como(editor, `SELECT public.wa_update_contact($1, $2)`, [contato, JSON.stringify({ assigned_to: estranho })]))).toMatch(/não é desta agência|membro/)
  })

  it('vira negócio no CRM com o resumo da conversa (uma vez só)', async () => {
    const d = (await um(db.como<{ id: string }>(editor, `SELECT public.wa_create_deal($1) AS id`, [contato]))).id
    const deal = await um(db.como<{ source: string; phone: string; client_id: string; description: string }>(editor, `SELECT source, phone, client_id, description FROM public.crm_deals WHERE id = $1`, [d]))
    expect(deal).toMatchObject({ source: 'WhatsApp', phone: '+551187654321', client_id: cliente })
    expect(deal.description).toMatch(/Cliente: Oi, quero um orçamento/)
    expect((await um(db.como<{ id: string }>(editor, `SELECT public.wa_create_deal($1) AS id`, [contato]))).id).toBe(d)
  })

  it('iniciar conversa pelo telefone reaproveita contato existente', async () => {
    expect(await falha(db.como(editor, `SELECT public.wa_contact_open($1, '123')`, [org]))).toMatch(/Telefone inválido/)
    expect((await um(db.como<{ id: string }>(editor, `SELECT public.wa_contact_open($1, '(11) 98765-4321') AS id`, [org]))).id).toBe(contato)
    const novo = (await um(db.como<{ id: string }>(editor, `SELECT public.wa_contact_open($1, '21 99999-0000', 'Bruno', $2) AS id`, [org, cliente]))).id
    expect(await um(db.admin(`SELECT wa_id, name, client_id FROM public.whatsapp_contacts WHERE id = $1`, [novo]))).toEqual({ wa_id: '5521999990000', name: 'Bruno', client_id: cliente })
    expect(await falha(db.como(editor, `SELECT public.wa_send_prepare($1, 'oi')`, [novo]))).toMatch(/janela de 24 horas/) // nunca escreveu
  })

  it('mensagem recebida sai nos webhooks de saída', async () => {
    await db.como(admin, `SELECT public.webhook_save($1, NULL, 'https://hooks.zapier.com/a', '', ARRAY['whatsapp_recebido'])`, [org])
    await ingerir([msg('wamid.4', 'Bom dia', { wa_id: '551187654321' })])
    const p = await um(db.admin<{ payload: { dados: Record<string, unknown> } }>(`SELECT payload FROM public.webhook_deliveries WHERE event = 'whatsapp_recebido'`))
    expect(p.payload.dados).toMatchObject({ contato: 'Ana Souza', telefone: '551187654321', cliente: 'Padaria Sol', mensagem: 'Bom dia' })
  })
})
