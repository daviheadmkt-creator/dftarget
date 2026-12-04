import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, fin: string, estranho: string
let org: string, outraOrg: string

const criarNegocio = async (uid: string, deal: Record<string, unknown>, cadencia: unknown[] = [], o = org) =>
  (await db.como<{ id: string }>(uid, `SELECT public.create_deal($1, $2, $3) AS id`, [o, JSON.stringify(deal), JSON.stringify(cadencia)]))[0].id

const historico = async (deal: string) =>
  (await db.como<{ text: string; actor_name: string }>(admin, `SELECT text, actor_name FROM public.crm_deal_history WHERE deal_id = $1 ORDER BY id`, [deal]))

beforeAll(async () => {
  db = await criarBanco()
  admin = await db.criarUsuario('admin@df.com', 'Davi')
  editor = await db.criarUsuario('editor@df.com', 'Elisa')
  revisor = await db.criarUsuario('rev@df.com', 'Rui')
  fin = await db.criarUsuario('fin@df.com', 'Fabi')
  estranho = await db.criarUsuario('x@outra.com', 'Xavier')
  org = (await db.como<{ id: string }>(admin, `SELECT public.create_workspace('DFTARGET') AS id`))[0].id
  for (const [email, papel] of [['editor@df.com', 'editor'], ['rev@df.com', 'revisor'], ['fin@df.com', 'financeiro']])
    await db.como(admin, `SELECT public.invite_member($1, $2, $3)`, [org, email, papel])
  outraOrg = (await db.admin<{ id: string }>(`INSERT INTO public.organizations(name, owner_id) VALUES ('Outra', $1) RETURNING id`, [estranho]))[0].id
  await db.admin(`INSERT INTO public.organization_members VALUES ($1, $2, 'admin')`, [outraOrg, estranho])
})

describe('criação de negócio', () => {
  it('editor cria negócio com cadência numa só operação, e o histórico registra o autor real', async () => {
    const id = await criarNegocio(editor, { title: 'Site + tráfego', company: 'Padaria Sol', contact_name: 'Ana', value: 350000, owner_id: editor }, [
      { day: 0, channel: 'E-mail', title: 'Apresentação' },
      { day: 2, channel: 'WhatsApp', title: 'Follow-up' },
    ])
    const passos = await db.como(editor, `SELECT * FROM public.crm_cadence_steps WHERE deal_id = $1`, [id])
    expect(passos).toHaveLength(2)
    const h = await historico(id)
    expect(h[0]).toMatchObject({ text: 'Negócio criado em "Novo lead"', actor_name: 'Elisa' })
  })

  it('revisor e financeiro não criam negócios', async () => {
    expect(await falha(criarNegocio(revisor, { title: 'x', company: 'x' }))).toMatch(/permissão/)
    expect(await falha(criarNegocio(fin, { title: 'x', company: 'x' }))).toMatch(/permissão/)
  })

  it('responsável precisa ser da equipe', async () => {
    expect(await falha(criarNegocio(editor, { title: 'x', company: 'x', owner_id: estranho }))).toMatch(/membro da equipe/)
  })

  it('não cria negócio em outra agência nem vê os dela', async () => {
    expect(await falha(criarNegocio(editor, { title: 'x', company: 'x' }, [], outraOrg))).toMatch(/permissão/)
    await criarNegocio(estranho, { title: 'Secreto', company: 'Concorrente' }, [], outraOrg)
    const vistos = await db.como<{ title: string }>(editor, `SELECT title FROM public.crm_deals`)
    expect(vistos.map((v) => v.title)).not.toContain('Secreto')
  })

  it('valida cadência e e-mail', async () => {
    expect(await falha(criarNegocio(editor, { title: 'x', company: 'x' }, [{ day: 1, channel: 'Fax', title: 'x' }]))).toMatch(/check/)
    expect(await falha(criarNegocio(editor, { title: 'x', company: 'x', email: 'invalido' }))).toMatch(/check/)
  })
})

describe('venda ganha vira cliente', () => {
  let deal: string
  beforeAll(async () => {
    deal = await criarNegocio(editor, { title: 'Gestão de tráfego', company: 'Clínica Vida', contact_name: 'Bia', email: 'bia@vida.com', value: 250000, service: 'Tráfego' })
  })

  it('prospect não é cliente', async () => {
    expect(await db.como(editor, `SELECT * FROM public.clients WHERE origin_deal_id = $1`, [deal])).toHaveLength(0)
  })

  it('ao ganhar, cria o cliente com mensalidade e vincula ao negócio', async () => {
    await db.como(editor, `UPDATE public.crm_deals SET stage = 'ganho' WHERE id = $1`, [deal])
    const [c] = await db.como<{ id: string; company: string; monthly_fee: string; active: boolean; email: string }>(editor, `SELECT * FROM public.clients WHERE origin_deal_id = $1`, [deal])
    expect(c).toMatchObject({ company: 'Clínica Vida', active: true, email: 'bia@vida.com' })
    expect(Number(c.monthly_fee)).toBe(250000)
    const [d] = await db.como<{ client_id: string; probability: number; won_at: string }>(editor, `SELECT client_id, probability, won_at FROM public.crm_deals WHERE id = $1`, [deal])
    expect(d.client_id).toBe(c.id)
    expect(d.probability).toBe(100)
    expect(d.won_at).toBeTruthy()
    expect((await historico(deal)).at(-1)?.text).toMatch(/convertido em cliente/)
  })

  it('reabrir desativa o cliente sem apagar; ganhar de novo reativa o mesmo cliente', async () => {
    await db.como(editor, `UPDATE public.crm_deals SET stage = 'negociacao' WHERE id = $1`, [deal])
    const [c1] = await db.como<{ id: string; active: boolean }>(editor, `SELECT id, active FROM public.clients WHERE origin_deal_id = $1`, [deal])
    expect(c1.active).toBe(false)
    await db.como(editor, `UPDATE public.crm_deals SET stage = 'ganho' WHERE id = $1`, [deal])
    const todos = await db.como<{ id: string; active: boolean }>(editor, `SELECT id, active FROM public.clients WHERE origin_deal_id = $1`, [deal])
    expect(todos).toHaveLength(1)
    expect(todos[0]).toMatchObject({ id: c1.id, active: true })
  })

  it('venda adicional para cliente existente não duplica o cliente e o mantém ativo ao reabrir', async () => {
    const [c] = await db.como<{ id: string }>(editor, `SELECT id FROM public.clients WHERE origin_deal_id = $1`, [deal])
    const upsell = await criarNegocio(editor, { title: 'Upsell site', company: 'Clínica Vida', client_id: c.id, value: 500000, billing: 'pontual' })
    await db.como(editor, `UPDATE public.crm_deals SET stage = 'ganho' WHERE id = $1`, [upsell])
    expect(await db.como(editor, `SELECT * FROM public.clients WHERE company = 'Clínica Vida'`)).toHaveLength(1)
    // reabre a venda original: o upsell ganho ainda sustenta o cliente? (não é a origem, então só a origem desativa)
    await db.como(editor, `UPDATE public.crm_deals SET stage = 'negociacao' WHERE id = $1`, [deal])
    const [depois] = await db.como<{ active: boolean }>(editor, `SELECT active FROM public.clients WHERE id = $1`, [c.id])
    expect(depois.active).toBe(true)
  })

  it('contrato pontual gera cliente sem mensalidade', async () => {
    const id = await criarNegocio(editor, { title: 'Landing page', company: 'Loja Mar', value: 180000, billing: 'pontual', stage: 'ganho' })
    const [c] = await db.como<{ monthly_fee: string }>(editor, `SELECT monthly_fee FROM public.clients WHERE origin_deal_id = $1`, [id])
    expect(Number(c.monthly_fee)).toBe(0)
  })
})

describe('perda, edição e histórico', () => {
  let deal: string
  beforeAll(async () => {
    deal = await criarNegocio(editor, { title: 'Social media', company: 'Academia Força', value: 120000 })
  })

  it('perdido exige motivo', async () => {
    expect(await falha(db.como(editor, `UPDATE public.crm_deals SET stage = 'perdido' WHERE id = $1`, [deal]))).toMatch(/check/)
    await db.como(editor, `UPDATE public.crm_deals SET stage = 'perdido', lost_reason = 'Preço' WHERE id = $1`, [deal])
    expect((await historico(deal)).at(-1)?.text).toBe('Etapa alterada para "Fechado — perdido" — motivo: Preço')
  })

  it('ao reabrir, o motivo de perda é limpo', async () => {
    await db.como(editor, `UPDATE public.crm_deals SET stage = 'contato' WHERE id = $1`, [deal])
    const [d] = await db.como<{ lost_reason: string; lost_at: string | null }>(editor, `SELECT lost_reason, lost_at FROM public.crm_deals WHERE id = $1`, [deal])
    expect(d).toMatchObject({ lost_reason: '', lost_at: null })
  })

  it('registra mudança de valor e de responsável', async () => {
    await db.como(editor, `UPDATE public.crm_deals SET value = 150000, owner_id = $2 WHERE id = $1`, [deal, admin])
    const textos = (await historico(deal)).map((h) => h.text)
    expect(textos).toContain('Valor alterado para R$ 1.500,00/mês')
    expect(textos).toContain('Responsável alterado para Davi')
  })

  it('revisor só lê: não edita o negócio', async () => {
    const r = await db.como(revisor, `UPDATE public.crm_deals SET value = 1 WHERE id = $1 RETURNING id`, [deal])
    expect(r).toHaveLength(0)
    expect(await db.como(revisor, `SELECT id FROM public.crm_deals WHERE id = $1`, [deal])).toHaveLength(1)
  })

  it('não troca a agência nem o autor do negócio', async () => {
    expect(await falha(db.como(editor, `UPDATE public.crm_deals SET organization_id = $2 WHERE id = $1`, [deal, outraOrg]))).toMatch(/permission denied/)
    expect(await falha(db.como(editor, `UPDATE public.crm_deals SET won_at = now() WHERE id = $1`, [deal]))).toMatch(/permission denied/)
  })

  it('histórico é imutável e não aceita inserção direta', async () => {
    expect(await falha(db.como(admin, `UPDATE public.crm_deal_history SET text = 'x' WHERE deal_id = $1`, [deal]))).toMatch(/permission denied/)
    expect(await falha(db.como(admin, `INSERT INTO public.crm_deal_history(organization_id, deal_id, text) VALUES ($1, $2, 'x')`, [org, deal]))).toMatch(/permission denied/)
  })
})

describe('atividades, cadência e comentários', () => {
  let deal: string
  beforeAll(async () => {
    deal = await criarNegocio(editor, { title: 'SEO', company: 'Escritório Lima' }, [{ day: 1, channel: 'Ligação', title: 'Ligar' }])
  })

  it('cria e conclui atividade com histórico; quem criou é registrado pelo banco', async () => {
    const [a] = await db.como<{ id: string; created_by: string }>(editor,
      `INSERT INTO public.crm_activities(organization_id, deal_id, type, description, owner_id, due_at) VALUES ($1,$2,'Reunião','Diagnóstico',$3, now()) RETURNING id, created_by`,
      [org, deal, editor])
    expect(a.created_by).toBe(editor)
    await db.como(editor, `UPDATE public.crm_activities SET done_at = now() WHERE id = $1`, [a.id])
    const textos = (await historico(deal)).map((h) => h.text)
    expect(textos).toEqual(expect.arrayContaining(['Reunião criada: Diagnóstico', 'Reunião concluída: Diagnóstico']))
  })

  it('não cria atividade em negócio de outra agência', async () => {
    const [alheio] = await db.como<{ id: string }>(estranho, `SELECT id FROM public.crm_deals LIMIT 1`)
    expect(await falha(db.como(editor, `INSERT INTO public.crm_activities(organization_id, deal_id, type, description) VALUES ($1,$2,'Tarefa','x')`, [org, alheio.id]))).toMatch(/foreign key|violates/)
    expect(await falha(db.como(editor, `INSERT INTO public.crm_activities(organization_id, deal_id, type, description) VALUES ($1,$2,'Tarefa','x')`, [outraOrg, alheio.id]))).toMatch(/row-level security/)
  })

  it('concluir passo da cadência registra quem concluiu', async () => {
    const [p] = await db.como<{ id: string }>(editor, `SELECT id FROM public.crm_cadence_steps WHERE deal_id = $1`, [deal])
    const [r] = await db.como<{ done_by: string }>(admin, `UPDATE public.crm_cadence_steps SET done_at = now() WHERE id = $1 RETURNING done_by`, [p.id])
    expect(r.done_by).toBe(admin)
    expect((await historico(deal)).at(-1)?.text).toBe('Cadência D+1 concluída: Ligar')
  })

  it('qualquer membro comenta (inclusive revisor), mas não em nome de outro', async () => {
    await db.como(revisor, `INSERT INTO public.crm_comments(organization_id, deal_id, author_id, body) VALUES ($1,$2,$3,'Cliente pediu desconto')`, [org, deal, revisor])
    expect(await falha(db.como(revisor, `INSERT INTO public.crm_comments(organization_id, deal_id, author_id, body) VALUES ($1,$2,$3,'falso')`, [org, deal, admin]))).toMatch(/row-level security/)
    const r = await db.como(editor, `DELETE FROM public.crm_comments WHERE deal_id = $1 RETURNING id`, [deal])
    expect(r).toHaveLength(0) // editor não apaga comentário de outro
  })

  it('admin exclui negócio aberto junto com atividades; negócio ganho não pode ser excluído', async () => {
    await db.como(admin, `DELETE FROM public.crm_deals WHERE id = $1`, [deal])
    expect(await db.como(admin, `SELECT * FROM public.crm_activities WHERE deal_id = $1`, [deal])).toHaveLength(0)
    const ganho = await criarNegocio(editor, { title: 'G', company: 'Ganho SA', stage: 'ganho' })
    expect(await db.como(admin, `DELETE FROM public.crm_deals WHERE id = $1 RETURNING id`, [ganho])).toHaveLength(0)
    expect(await db.como(editor, `DELETE FROM public.crm_deals WHERE title = 'Social media' RETURNING id`)).toHaveLength(0)
  })
})

describe('clientes', () => {
  it('editor cadastra cliente antigo manualmente e edita; revisor não', async () => {
    const [c] = await db.como<{ id: string; origin_deal_id: string | null }>(editor,
      `INSERT INTO public.clients(organization_id, company, monthly_fee, since) VALUES ($1, 'Cliente Antigo', 100000, '2024-01-10') RETURNING id, origin_deal_id`, [org])
    expect(c.origin_deal_id).toBeNull()
    await db.como(editor, `UPDATE public.clients SET document = '12.345.678/0001-90', notes = 'VIP' WHERE id = $1`, [c.id])
    expect(await db.como(revisor, `UPDATE public.clients SET notes = 'x' WHERE id = $1 RETURNING id`, [c.id])).toHaveLength(0)
    expect(await falha(db.como(revisor, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'x')`, [org]))).toMatch(/row-level security/)
  })

  it('não forja a origem nem exclui clientes', async () => {
    expect(await falha(db.como(editor, `INSERT INTO public.clients(organization_id, company, origin_deal_id) VALUES ($1, 'x', gen_random_uuid())`, [org]))).toMatch(/permission denied/)
    expect(await falha(db.como(admin, `DELETE FROM public.clients`))).toMatch(/permission denied/)
  })

  it('outra agência não vê os clientes', async () => {
    expect(await db.como(estranho, `SELECT * FROM public.clients WHERE organization_id = $1`, [org])).toHaveLength(0)
  })
})
