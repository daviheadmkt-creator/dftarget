import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, estranho: string
let org: string, outraOrg: string, cliente: string, modelo: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })

async function proposta(campos: Record<string, unknown>, itens: Record<string, unknown>[]) {
  const c = { organization_id: org, title: 'Gestão de marketing', ...campos }
  const k = Object.keys(c)
  const id = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.proposals(${k.join(',')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(c)))).id
  for (const [i, it] of itens.entries()) {
    const x = { organization_id: org, proposal_id: id, position: i, quantity: 1, ...it }
    const kk = Object.keys(x)
    await db.como(editor, `INSERT INTO public.proposal_items(${kk.join(',')}) VALUES (${kk.map((_, j) => `$${j + 1}`).join(',')})`, Object.values(x))
  }
  return id
}
const enviar = async (id: string) => (await um(db.como<{ r: { token: string } }>(editor, `SELECT public.proposal_send($1, 15) AS r`, [id]))).r.token
const ver = (id: string) => um(db.admin<Record<string, unknown>>(`SELECT * FROM public.proposals WHERE id = $1`, [id]))

beforeAll(async () => {
  db = await criarBanco()
  admin = await db.criarUsuario('admin@df.com', 'Davi')
  editor = await db.criarUsuario('editor@df.com', 'Elisa')
  revisor = await db.criarUsuario('rev@df.com', 'Rui')
  estranho = await db.criarUsuario('x@outra.com', 'Xavier')
  org = (await um(db.como<{ id: string }>(admin, `SELECT public.create_workspace('DFTARGET') AS id`))).id
  await db.como(admin, `SELECT public.invite_member($1, 'editor@df.com', 'editor')`, [org])
  await db.como(admin, `SELECT public.invite_member($1, 'rev@df.com', 'revisor')`, [org])
  outraOrg = (await um(db.admin<{ id: string }>(`INSERT INTO public.organizations(name, owner_id) VALUES ('Outra', $1) RETURNING id`, [estranho]))).id
  await db.admin(`INSERT INTO public.organization_members VALUES ($1, $2, 'admin')`, [outraOrg, estranho])
  cliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Padaria Sol') RETURNING id`, [org]))).id
  modelo = (await um(db.como<{ id: string }>(editor, `SELECT public.save_service_template($1, $2, '[]', $3) AS id`, [org,
    JSON.stringify({ name: 'Site', kind: 'site' }), JSON.stringify([{ title: 'Briefing', offset_days: 0, duration_days: 2 }, { title: 'Layout', offset_days: 2, duration_days: 5 }])]))).id
})

describe('propostas', () => {
  it('numeração sequencial, totais com desconto e editável só em rascunho', async () => {
    const a = await proposta({ client_id: cliente, discount_pct: 10 }, [
      { description: 'Gestão de redes', unit_price: 200000, billing: 'mensal' },
      { description: 'Tráfego pago', unit_price: 150000, billing: 'mensal' },
      { description: 'Site institucional', unit_price: 500000, quantity: 1, billing: 'pontual' },
    ])
    const b = await proposta({ client_id: cliente }, [{ description: 'Logo', unit_price: 100000 }])
    const pa = await ver(a), pb = await ver(b)
    expect([pa.number, pb.number]).toEqual([1, 2])
    expect(Number(pa.total_monthly)).toBe(315000)
    expect(Number(pa.total_once)).toBe(450000)
    await enviar(b)
    expect(await falha(db.como(editor, `UPDATE public.proposals SET title = 'outro' WHERE id = $1`, [b]))).toMatch(/volte para rascunho/)
    expect(await falha(db.como(editor, `INSERT INTO public.proposal_items(organization_id, proposal_id, description, unit_price) VALUES ($1, $2, 'extra', 1)`, [org, b]))).toMatch(/volte para rascunho/)
    await db.como(editor, `SELECT public.proposal_set_status($1, 'rascunho')`, [b])
    await db.como(editor, `UPDATE public.proposals SET title = 'Logo + manual' WHERE id = $1`, [b])
    expect(await falha(proposta({ client_id: null }, []))).toMatch(/check/)
    expect(await falha(db.como(revisor, `INSERT INTO public.proposals(organization_id, title, client_id) VALUES ($1, 'x', $2)`, [org, cliente]))).toMatch(/row-level security/)
    expect(await falha(db.como(editor, `SELECT public.proposal_send($1)`, [await proposta({ client_id: cliente }, [])]))).toMatch(/ao menos um item/)
  })

  it('link público: abre sem login (marca visualização); token errado não abre; hash não é exposto', async () => {
    const id = await proposta({ client_id: cliente }, [{ description: 'Consultoria', unit_price: 90000 }])
    const t = await enviar(id)
    expect(await um(db.como<{ r: unknown }>(null, `SELECT public.proposal_open($1) AS r`, ['f'.repeat(64)]))).toEqual({ r: null })
    const r = (await um(db.como<{ r: { cliente: string; itens: unknown[]; situacao: string; total_pontual: number } }>(null, `SELECT public.proposal_open($1) AS r`, [t]))).r
    expect(r).toMatchObject({ cliente: 'Padaria Sol', situacao: 'aberta', total_pontual: 90000 })
    expect(r.itens).toHaveLength(1)
    expect((await ver(id)).status).toBe('visualizada')
    expect(await falha(db.como(editor, `SELECT token_hash FROM public.proposals`))).toMatch(/permission denied/)
    // novo link invalida o anterior
    const t2 = await enviar(id)
    expect((await um(db.como<{ r: unknown }>(null, `SELECT public.proposal_open($1) AS r`, [t]))).r).toBeNull()
    expect((await um(db.como<{ r: unknown }>(null, `SELECT public.proposal_open($1) AS r`, [t2]))).r).not.toBeNull()
  })

  it('aceite com prova → contratos (mensal e pontual com cobranças) e projeto com modelo', async () => {
    const id = await proposta({ client_id: cliente, first_due_date: hojeSP() }, [
      { description: 'Social media', unit_price: 250000, billing: 'mensal' },
      { description: 'Site novo', details: '5 páginas', unit_price: 600000, billing: 'pontual', template_id: modelo },
    ])
    const t = await enviar(id)
    expect(await falha(db.como(null, `SELECT public.proposal_accept($1, 'A')`, [t]))).toMatch(/nome completo/)
    await db.como(null, `SELECT public.proposal_accept($1, 'Ana Souza', '123.456.789-00')`, [t])
    const p = await ver(id)
    expect(p).toMatchObject({ status: 'aceita', accepted_name: 'Ana Souza', accepted_document: '123.456.789-00' })
    expect(String(p.accepted_hash)).toMatch(/^[a-f0-9]{64}$/)
    const cs = await db.admin<{ kind: string; amount: string; client_id: string }>(`SELECT kind, amount, client_id FROM public.contracts WHERE proposal_id = $1 ORDER BY kind`, [id])
    expect(cs.map((c) => [c.kind, Number(c.amount), c.client_id])).toEqual([['mensal', 250000, cliente], ['pontual', 600000, cliente]])
    expect((await db.admin(`SELECT f.id FROM public.finance_entries f JOIN public.contracts c ON c.id = f.contract_id WHERE c.proposal_id = $1`, [id])).length).toBeGreaterThanOrEqual(2)
    const pr = await um(db.admin<{ id: string; name: string; scope: string }>(`SELECT id, name, scope FROM public.projects WHERE proposal_id = $1`, [id]))
    expect(pr).toMatchObject({ name: 'Site novo', scope: '5 páginas' })
    expect(await db.admin(`SELECT id FROM public.tasks WHERE project_id = $1`, [pr.id])).toHaveLength(2)
    expect(await falha(db.como(null, `SELECT public.proposal_reject($1, 'mudei de ideia')`, [t]))).toMatch(/já foi respondida/)
    expect(await falha(db.como(editor, `SELECT public.proposal_set_status($1, 'rascunho')`, [id]))).toMatch(/aceita não muda/)
  })

  it('proposta de um lead do CRM: aceite ganha o negócio e cria o cliente', async () => {
    const deal = (await um(db.como<{ id: string }>(editor, `SELECT public.create_deal($1, $2) AS id`, [org, JSON.stringify({ title: 'Tráfego', company: 'Mercado Azul', contact_name: 'Beto' })]))).id
    const id = await proposta({ deal_id: deal, create_project: false }, [{ description: 'Gestão de tráfego', unit_price: 180000, billing: 'mensal' }])
    const t = await enviar(id)
    const doc = (await um(db.como<{ r: { cliente: string; contato: string } }>(null, `SELECT public.proposal_open($1) AS r`, [t]))).r
    expect(doc).toMatchObject({ cliente: 'Mercado Azul', contato: 'Beto' })
    await db.como(null, `SELECT public.proposal_accept($1, 'Beto Lima')`, [t])
    const d = await um(db.admin<{ stage: string; client_id: string; value: string }>(`SELECT stage, client_id, value FROM public.crm_deals WHERE id = $1`, [deal]))
    expect(d.stage).toBe('ganho')
    expect(Number(d.value)).toBe(180000)
    expect((await ver(id)).client_id).toBe(d.client_id)
    expect(await db.admin(`SELECT id FROM public.contracts WHERE proposal_id = $1`, [id])).toHaveLength(1)
    expect(await db.admin(`SELECT id FROM public.projects WHERE proposal_id = $1`, [id])).toHaveLength(0)
  })

  it('recusa exige motivo; proposta expirada não aceita; outra agência não vê', async () => {
    const id = await proposta({ client_id: cliente }, [{ description: 'X', unit_price: 1000 }])
    const t = await enviar(id)
    expect(await falha(db.como(null, `SELECT public.proposal_reject($1, '')`, [t]))).toMatch(/motivo/)
    await db.como(null, `SELECT public.proposal_reject($1, 'Preço acima do orçamento')`, [t])
    expect((await ver(id)).status).toBe('recusada')
    const id2 = await proposta({ client_id: cliente }, [{ description: 'Y', unit_price: 1000 }])
    const t2 = await enviar(id2)
    await db.pg.exec(`SELECT set_config('app.sistema', 'on', false); UPDATE public.proposals SET valid_until = public.sp_today() - 1 WHERE id = '${id2}'; SELECT set_config('app.sistema', '', false);`)
    expect(await falha(db.como(null, `SELECT public.proposal_accept($1, 'Fulano de Tal')`, [t2]))).toMatch(/expirou/)
    expect(await db.como(estranho, `SELECT id FROM public.proposals WHERE organization_id = $1`, [org])).toHaveLength(0)
    const h = await db.admin<{ text: string }>(`SELECT text FROM public.proposal_history WHERE proposal_id = $1 ORDER BY id`, [id])
    expect(h.map((x) => x.text)).toEqual(expect.arrayContaining(['Link da proposta gerado', 'Proposta recusada: Preço acima do orçamento']))
  })
})

describe('metas, qualificação e diagnóstico', () => {
  it('meta da equipe e por pessoa com o realizado do mês; só admin define', async () => {
    const mes = `${hojeSP().slice(0, 7)}-01`
    await db.como(admin, `INSERT INTO public.sales_goals(organization_id, month, target_value, target_deals) VALUES ($1, $2, 1000000, 5)`, [org, mes])
    await db.como(admin, `INSERT INTO public.sales_goals(organization_id, month, user_id, target_value) VALUES ($1, $2, $3, 300000)`, [org, mes, editor])
    expect(await falha(db.como(admin, `INSERT INTO public.sales_goals(organization_id, month, target_value) VALUES ($1, $2, 1)`, [org, mes]))).toMatch(/duplicate|unique/)
    expect(await falha(db.como(editor, `INSERT INTO public.sales_goals(organization_id, month, user_id, target_value) VALUES ($1, $2, $3, 1)`, [org, mes, revisor]))).toMatch(/row-level security/)
    const g = (await um(db.como<{ r: { user_id: string | null; valor: number; ganhos: number }[] }>(revisor, `SELECT public.sales_goal_progress($1, $2) AS r`, [org, mes]))).r
    expect(g[0]).toMatchObject({ user_id: null, ganhos: 1, valor: 180000 }) // o negócio ganho pelo aceite
  })
  it('qualificação BANT, temperatura e diagnóstico (com data) no negócio', async () => {
    const deal = (await um(db.como<{ id: string }>(editor, `SELECT public.create_deal($1, $2) AS id`, [org, JSON.stringify({ title: 'Site', company: 'Café' })]))).id
    const [d] = await db.como<{ diagnostic_at: string | null; temperature: string }>(editor,
      `UPDATE public.crm_deals SET qual_budget = true, qual_need = true, temperature = 'quente', diagnostic = $2, diagnostic_score = 70 WHERE id = $1 RETURNING diagnostic_at, temperature`,
      [deal, JSON.stringify({ segmento: 'Alimentação', verba: '2 a 5 mil' })])
    expect(d.diagnostic_at).toBeTruthy()
    expect(await falha(db.como(editor, `UPDATE public.crm_deals SET temperature = 'fervendo' WHERE id = $1`, [deal]))).toMatch(/check/)
    expect(await falha(db.como(revisor, `UPDATE public.crm_deals SET temperature = 'frio' WHERE id = $1 RETURNING id`, [deal]).then((r) => { if (!r.length) throw new Error('bloqueado') }))).toMatch(/bloqueado/)
  })
})
