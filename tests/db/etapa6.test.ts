import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, fin: string, estranho: string
let org: string, outraOrg: string, cliente: string, outroCliente: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

beforeAll(async () => {
  db = await criarBanco()
  admin = await db.criarUsuario('admin@df.com', 'Davi')
  editor = await db.criarUsuario('editor@df.com', 'Elisa')
  revisor = await db.criarUsuario('rev@df.com', 'Rui')
  fin = await db.criarUsuario('fin@df.com', 'Fernanda')
  estranho = await db.criarUsuario('x@outra.com', 'Xavier')
  org = (await um(db.como<{ id: string }>(admin, `SELECT public.create_workspace('DFTARGET') AS id`))).id
  for (const [e, p] of [['editor@df.com', 'editor'], ['rev@df.com', 'revisor'], ['fin@df.com', 'financeiro']]) await db.como(admin, `SELECT public.invite_member($1, $2, $3)`, [org, e, p])
  outraOrg = (await um(db.admin<{ id: string }>(`INSERT INTO public.organizations(name, owner_id) VALUES ('Outra', $1) RETURNING id`, [estranho]))).id
  await db.admin(`INSERT INTO public.organization_members VALUES ($1, $2, 'admin')`, [outraOrg, estranho])
  cliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Padaria Sol') RETURNING id`, [org]))).id
  outroCliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Loja Lua') RETURNING id`, [org]))).id
})

const campanha = (uid: string, extra: Record<string, unknown> = {}) => {
  const c = { organization_id: org, client_id: cliente, platform: 'meta', name: 'Leads Novembro', budget: 5000, start_date: hojeSP(), ...extra }
  const cols = Object.keys(c)
  return db.como<{ id: string }>(uid, `INSERT INTO public.ad_campaigns(${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`,
    Object.values(c).map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)))
}

describe('tráfego pago', () => {
  let id: string
  it('editor cria rascunho com os campos da plataforma; revisor não', async () => {
    id = (await um(campanha(editor, { fields: { publico: 'Mulheres 25-45', texto: 'Pão quentinho' } }))).id
    expect((await um(db.como<{ fields: { publico: string }; status: string }>(revisor, `SELECT fields, status FROM public.ad_campaigns WHERE id = $1`, [id])))).toMatchObject({ status: 'rascunho', fields: { publico: 'Mulheres 25-45' } })
    expect(await falha(campanha(revisor))).toMatch(/row-level security/)
    expect(await db.como(estranho, `SELECT id FROM public.ad_campaigns WHERE organization_id = $1`, [org])).toHaveLength(0)
  })

  it('no ar exige orçamento e início; criativo ligado precisa estar aprovado e ser do mesmo cliente', async () => {
    const semVerba = (await um(campanha(editor, { budget: 0 }))).id
    expect(await falha(db.como(editor, `UPDATE public.ad_campaigns SET status = 'no_ar' WHERE id = $1`, [semVerba]))).toMatch(/orçamento/)
    const cr = (await um(db.como<{ id: string }>(editor, `SELECT public.create_creative($1, $2) AS id`, [org, JSON.stringify({ client_id: cliente, name: 'Peça' })]))).id
    await db.como(editor, `UPDATE public.ad_campaigns SET creative_id = $2 WHERE id = $1`, [id, cr])
    expect(await falha(db.como(editor, `UPDATE public.ad_campaigns SET status = 'no_ar' WHERE id = $1`, [id]))).toMatch(/criativo/)
    const crOutro = (await um(db.como<{ id: string }>(editor, `SELECT public.create_creative($1, $2) AS id`, [org, JSON.stringify({ client_id: outroCliente, name: 'Outra' })]))).id
    expect(await falha(db.como(editor, `UPDATE public.ad_campaigns SET creative_id = $2 WHERE id = $1`, [id, crOutro]))).toMatch(/foreign key/)
    await db.como(editor, `UPDATE public.ad_campaigns SET creative_id = NULL, status = 'no_ar' WHERE id = $1`, [id])
    const c = await um(db.admin<{ launched_at: string }>(`SELECT launched_at FROM public.ad_campaigns WHERE id = $1`, [id]))
    expect(c.launched_at).toBeTruthy()
    const audit = await db.admin<{ details: { para: string; por: string } }>(`SELECT details FROM public.audit_logs WHERE entity = 'ad_campaign' AND entity_id = $1 AND action = 'status'`, [id])
    expect(audit[0].details).toMatchObject({ para: 'No ar', por: 'Elisa' })
  })

  it('resultados diários: um por dia, sem datas futuras, cliques ≤ impressões', async () => {
    const ins = (day: string, v: Record<string, number>) =>
      db.como(editor, `INSERT INTO public.ad_results(organization_id, campaign_id, day, spend, impressions, clicks, leads, revenue) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [org, id, day, v.spend ?? 0, v.impressions ?? 0, v.clicks ?? 0, v.leads ?? 0, v.revenue ?? 0])
    await ins(hojeSP(), { spend: 10000, impressions: 5000, clicks: 100, leads: 8, revenue: 40000 })
    expect(await falha(ins(hojeSP(), { spend: 1 }))).toMatch(/duplicate|unique/)
    expect(await falha(db.como(editor, `INSERT INTO public.ad_results(organization_id, campaign_id, day) VALUES ($1, $2, public.sp_today() + 1)`, [org, id]))).toMatch(/futuras/)
    expect(await falha(db.como(editor, `INSERT INTO public.ad_results(organization_id, campaign_id, day, impressions, clicks) VALUES ($1, $2, public.sp_today() - 1, 10, 20)`, [org, id]))).toMatch(/check/)
    expect(await falha(db.como(revisor, `INSERT INTO public.ad_results(organization_id, campaign_id, day) VALUES ($1, $2, public.sp_today() - 2)`, [org, id]))).toMatch(/row-level security/)
    // regravar o dia (upsert como o PostgREST faz) substitui os números
    await db.como(editor, `INSERT INTO public.ad_results(organization_id, campaign_id, day, spend, clicks, impressions) VALUES ($1, $2, $3, 12000, 110, 5100)
      ON CONFLICT (campaign_id, day) DO UPDATE SET organization_id = EXCLUDED.organization_id, campaign_id = EXCLUDED.campaign_id, day = EXCLUDED.day,
      spend = EXCLUDED.spend, clicks = EXCLUDED.clicks, impressions = EXCLUDED.impressions`, [org, id, hojeSP()])
    expect(Number((await um(db.admin<{ spend: string }>(`SELECT spend FROM public.ad_results WHERE campaign_id = $1`, [id]))).spend)).toBe(12000)
    await db.admin(`UPDATE public.ad_results SET spend = 10000, clicks = 100, impressions = 5000 WHERE campaign_id = $1`, [id])
    expect(await falha(db.como(editor, `UPDATE public.ad_results SET organization_id = $2 WHERE campaign_id = $1`, [id, outraOrg]))).toMatch(/não pode mudar/)
  })

  it('só rascunho sem resultados pode ser excluído', async () => {
    expect(await db.como(editor, `DELETE FROM public.ad_campaigns WHERE id = $1 RETURNING id`, [id])).toHaveLength(0)
    const r = (await um(campanha(editor))).id
    expect(await db.como(editor, `DELETE FROM public.ad_campaigns WHERE id = $1 RETURNING id`, [r])).toHaveLength(1)
  })
})

describe('comunicação', () => {
  let geral: string
  it('toda agência nasce com #geral, que todos os membros leem', async () => {
    geral = (await um(db.como<{ id: string }>(revisor, `SELECT id FROM public.chat_channels WHERE organization_id = $1 AND name = 'geral'`, [org]))).id
    expect(geral).toBeTruthy()
    expect(await db.como(estranho, `SELECT id FROM public.chat_channels WHERE id = $1`, [geral])).toHaveLength(0)
  })

  it('mensagem: autor é quem envia; menções só de membros da agência', async () => {
    const [m] = await db.como<{ author_id: string; mentions: string[] }>(fin,
      `INSERT INTO public.chat_messages(organization_id, channel_id, body, mentions) VALUES ($1, $2, '  Bom dia @Elisa  ', $3) RETURNING author_id, mentions`, [org, geral, [editor, estranho]])
    expect(m.author_id).toBe(fin)
    expect(m.mentions).toEqual([editor])
    expect(await falha(db.como(estranho, `INSERT INTO public.chat_messages(organization_id, channel_id, body) VALUES ($1, $2, 'oi')`, [org, geral]))).toMatch(/row-level security|foreign key/)
    expect(await falha(db.como(fin, `INSERT INTO public.chat_messages(organization_id, channel_id, body, author_id) VALUES ($1, $2, 'x', $3)`, [org, geral, admin]))).toMatch(/permission denied/)
  })

  it('não lidas e menções; marcar como lida zera', async () => {
    const u = await db.como<{ channel_id: string; unread: number; mentions: number }>(editor, `SELECT * FROM public.chat_unread($1)`, [org])
    expect(u.find((x) => x.channel_id === geral)).toMatchObject({ unread: 1, mentions: 1 })
    await db.como(editor, `SELECT public.chat_mark_read($1)`, [geral])
    expect((await db.como<{ channel_id: string; unread: number }>(editor, `SELECT * FROM public.chat_unread($1)`, [org])).find((x) => x.channel_id === geral)?.unread).toBe(0)
    // quem escreveu não conta a própria mensagem
    expect((await db.como<{ channel_id: string; unread: number }>(fin, `SELECT * FROM public.chat_unread($1)`, [org])).find((x) => x.channel_id === geral)?.unread).toBe(0)
  })

  it('editar só a própria; apagar limpa o conteúdo; admin modera', async () => {
    const [m] = await db.como<{ id: string }>(editor, `INSERT INTO public.chat_messages(organization_id, channel_id, body) VALUES ($1, $2, 'rascunho') RETURNING id`, [org, geral])
    expect(await falha(db.como(revisor, `UPDATE public.chat_messages SET body = 'hack' WHERE id = $1 RETURNING id`, [m.id]).then((r) => { if (!r.length) throw new Error('bloqueado'); return r }))).toMatch(/bloqueado/)
    const [e] = await db.como<{ edited_at: string }>(editor, `UPDATE public.chat_messages SET body = 'texto final' WHERE id = $1 RETURNING edited_at`, [m.id])
    expect(e.edited_at).toBeTruthy()
    expect(await falha(db.como(admin, `UPDATE public.chat_messages SET body = 'x' WHERE id = $1`, [m.id]))).toMatch(/Só o autor/)
    const [d] = await db.como<{ body: string; deleted_at: string }>(admin, `UPDATE public.chat_messages SET deleted_at = now() WHERE id = $1 RETURNING body, deleted_at`, [m.id])
    expect(d).toMatchObject({ body: '' })
    expect(await falha(db.como(editor, `UPDATE public.chat_messages SET body = 'volta' WHERE id = $1`, [m.id]))).toMatch(/apagada/)
  })

  it('conversa direta: só os dois leem; não duplica; terceiro não vê', async () => {
    const a = (await um(db.como<{ id: string }>(editor, `SELECT public.chat_open_direct($1, $2) AS id`, [org, fin]))).id
    const b = (await um(db.como<{ id: string }>(fin, `SELECT public.chat_open_direct($1, $2) AS id`, [org, editor]))).id
    expect(b).toBe(a)
    await db.como(fin, `INSERT INTO public.chat_messages(organization_id, channel_id, body, mentions) VALUES ($1, $2, 'privado', $3) RETURNING id`, [org, a, [revisor]])
    expect(await db.como(revisor, `SELECT id FROM public.chat_messages WHERE channel_id = $1`, [a])).toHaveLength(0)
    expect(await db.como(admin, `SELECT id FROM public.chat_channels WHERE id = $1`, [a])).toHaveLength(0)
    expect(await falha(db.como(revisor, `INSERT INTO public.chat_messages(organization_id, channel_id, body) VALUES ($1, $2, 'intruso')`, [org, a]))).toMatch(/row-level security/)
    const [m] = await db.admin<{ mentions: string[] }>(`SELECT mentions FROM public.chat_messages WHERE channel_id = $1`, [a])
    expect(m.mentions).toEqual([]) // menção a quem não participa é descartada
    expect(await falha(db.como(editor, `SELECT public.chat_open_direct($1, $2)`, [org, estranho]))).toMatch(/membro ativo/)
    expect(await falha(db.como(revisor, `SELECT public.chat_mark_read($1)`, [a]))).toMatch(/Sem acesso/)
  })

  it('canais: nome normalizado e único; arquivar bloqueia novas mensagens; #geral não arquiva', async () => {
    const id = (await um(db.como<{ id: string }>(revisor, `SELECT public.chat_create_channel($1, 'Criação & Design') AS id`, [org]))).id
    expect((await um(db.admin<{ name: string }>(`SELECT name FROM public.chat_channels WHERE id = $1`, [id]))).name).toBe('criacao-design')
    expect(await falha(db.como(editor, `SELECT public.chat_create_channel($1, 'criacao design')`, [org]))).toMatch(/Já existe/)
    expect(await falha(db.como(editor, `SELECT public.chat_archive_channel($1)`, [id]))).toMatch(/Só quem criou/)
    await db.como(revisor, `SELECT public.chat_archive_channel($1)`, [id])
    expect(await falha(db.como(editor, `INSERT INTO public.chat_messages(organization_id, channel_id, body) VALUES ($1, $2, 'oi')`, [org, id]))).toMatch(/arquivado/)
    expect(await falha(db.como(admin, `SELECT public.chat_archive_channel($1)`, [geral]))).toMatch(/geral/)
  })

  it('anexo precisa existir; só lê o arquivo quem lê a conversa', async () => {
    expect(await falha(db.como(editor, `INSERT INTO public.chat_messages(organization_id, channel_id, attachment_path, attachment_name) VALUES ($1, $2, $3, 'a.pdf')`, [org, geral, `${org}/x/a.pdf`]))).toMatch(/Anexo não encontrado/)
    const dm = (await um(db.como<{ id: string }>(editor, `SELECT public.chat_open_direct($1, $2) AS id`, [org, fin]))).id
    const caminho = `${org}/${crypto.randomUUID()}/contrato.pdf`
    await db.como(editor, `INSERT INTO storage.objects(bucket_id, name) VALUES ('chat', $1)`, [caminho])
    await db.como(editor, `INSERT INTO public.chat_messages(organization_id, channel_id, attachment_path, attachment_name, attachment_mime, attachment_size) VALUES ($1, $2, $3, 'contrato.pdf', 'application/pdf', 100)`, [org, dm, caminho])
    expect(await db.como(fin, `SELECT name FROM storage.objects WHERE name = $1`, [caminho])).toHaveLength(1)
    expect(await db.como(revisor, `SELECT name FROM storage.objects WHERE name = $1`, [caminho])).toHaveLength(0)
    expect(await falha(db.como(estranho, `INSERT INTO storage.objects(bucket_id, name) VALUES ('chat', $1)`, [`${org}/y/z.pdf`]))).toMatch(/row-level security/)
  })
})

describe('dashboard e relatórios', () => {
  beforeAll(async () => {
    await db.como(editor, `SELECT public.create_deal($1, $2)`, [org, JSON.stringify({ title: 'Site', company: 'Café Lua', value: 300000, source: 'Instagram' })])
    const d = (await um(db.como<{ id: string }>(editor, `SELECT public.create_deal($1, $2) AS id`, [org, JSON.stringify({ title: 'Tráfego', company: 'Mercado Azul', value: 150000, source: 'Indicação' })]))).id
    await db.como(editor, `UPDATE public.crm_deals SET stage = 'ganho' WHERE id = $1`, [d])
    await db.como(editor, `INSERT INTO public.tasks(organization_id, title, owner_id, due_date) VALUES ($1, 'Atrasada', $2, public.sp_today() - 3), ($1, 'Hoje', $2, public.sp_today())`, [org, revisor])
    await db.como(fin, `SELECT public.create_entries($1, $2)`, [org, JSON.stringify({ kind: 'receita', description: 'Mensalidade', amount: 200000, due_date: hojeSP(), paid_date: hojeSP() })])
    await db.como(fin, `SELECT public.create_entries($1, $2)`, [org, JSON.stringify({ kind: 'receita', description: 'Atrasada', client_id: cliente, party: 'Padaria Sol', amount: 50000, due_date: '2026-01-05' })])
  })

  it('dashboard traz números reais; financeiro só para admin/financeiro', async () => {
    const d = (await um(db.como<{ r: Record<string, Record<string, unknown> | null> }>(revisor, `SELECT public.dashboard_summary($1) AS r`, [org]))).r
    expect(d.crm).toMatchObject({ abertos: 1, pipeline: 300000, ganhos_mes: 1, ganhos_mes_valor: 150000 })
    expect(d.tarefas).toMatchObject({ abertas: 2, atrasadas: 1, minhas: 2 })
    expect(d.trafego).toMatchObject({ no_ar: 1, investimento_mes: 10000, leads_mes: 8 })
    expect(d.clientes!.ativos).toBeGreaterThanOrEqual(3) // 2 cadastrados + o da venda ganha
    expect(d.financeiro).toBeNull()
    expect((d.proximos as unknown as unknown[]).length).toBe(2)
    const f = (await um(db.como<{ r: { financeiro: Record<string, unknown> } }>(fin, `SELECT public.dashboard_summary($1) AS r`, [org]))).r.financeiro
    expect(f).toMatchObject({ recebido_mes: 200000, vencido_receber: 50000 })
    expect((f.serie as unknown[]).length).toBe(6)
    expect(await falha(db.como(estranho, `SELECT public.dashboard_summary($1)`, [org]))).toMatch(/permissão/)
  })

  it('relatório do período: comercial, tráfego e financeiro; filtro por cliente', async () => {
    const ini = `${hojeSP().slice(0, 7)}-01`
    const r = (await um(db.como<{ r: Record<string, Record<string, unknown> | null> }>(admin, `SELECT public.report_data($1, $2, $3) AS r`, [org, ini, hojeSP()]))).r
    expect(r.comercial).toMatchObject({ novos: 2, ganhos: 1, ganhos_valor: 150000 })
    expect((r.comercial!.origens as { origem: string }[]).map((o) => o.origem).sort()).toEqual(['Indicação', 'Instagram'])
    expect(r.trafego!.total).toMatchObject({ investimento: 10000, cliques: 100, leads: 8, receita: 40000 })
    expect(r.financeiro).toMatchObject({ receitas: 200000, despesas: 0 })
    expect((r.financeiro!.inadimplencia as { cliente: string; valor: number }[])[0]).toMatchObject({ cliente: 'Padaria Sol', valor: 50000 })
    const doOutro = (await um(db.como<{ r: { trafego: { total: { investimento: number } } } }>(admin, `SELECT public.report_data($1, $2, $3, $4) AS r`, [org, ini, hojeSP(), outroCliente]))).r
    expect(doOutro.trafego.total.investimento).toBe(0)
    const rev = (await um(db.como<{ r: { financeiro: unknown } }>(revisor, `SELECT public.report_data($1, $2, $3) AS r`, [org, ini, hojeSP()]))).r
    expect(rev.financeiro).toBeNull()
    expect(await falha(db.como(admin, `SELECT public.report_data($1, '2026-05-01', '2026-01-01')`, [org]))).toMatch(/Período inválido/)
  })
})
