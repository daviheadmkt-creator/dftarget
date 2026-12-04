import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, estranho: string
let org: string, outraOrg: string, cliente: string, projeto: string, form: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
const CAMPOS = [
  { id: 'secao1', type: 'secao', label: 'Sobre a empresa' },
  { id: 'empresa', type: 'texto', label: 'Nome da empresa', required: true },
  { id: 'objetivo', type: 'opcao', label: 'Objetivo', options: ['Vendas', 'Marca'], required: true },
  { id: 'redes', type: 'multipla', label: 'Redes', options: ['Instagram', 'TikTok', 'LinkedIn'] },
  { id: 'email', type: 'email', label: 'E-mail de contato' },
  { id: 'site', type: 'link', label: 'Site atual' },
  { id: 'prazo', type: 'data', label: 'Prazo desejado' },
  { id: 'tem_logo', type: 'sim_nao', label: 'Já tem logo?' },
]
const link = async (extra: Record<string, unknown> = {}) =>
  (await um(db.como<{ r: { id: string; token: string } }>(editor, `SELECT public.form_create_link($1, $2, $3, $4, $5) AS r`,
    [form, extra.client ?? null, extra.label ?? '', extra.days ?? null, extra.max ?? null]))).r
const enviar = (token: string, ans: Record<string, unknown>, nome = 'Ana', email = 'ana@sol.com') =>
  db.como<{ r: { mensagem: string } }>(null, `SELECT public.form_submit($1, $2, $3, $4) AS r`, [token, JSON.stringify(ans), nome, email])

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
  projeto = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.projects(organization_id, name) VALUES ($1, 'Demandas') RETURNING id`, [org]))).id
})

describe('formulários', () => {
  it('editor cria; estrutura é validada (tipos, ids únicos, opções)', async () => {
    form = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.forms(organization_id, name, kind, fields) VALUES ($1, 'Briefing de social media', 'briefing', $2) RETURNING id`, [org, JSON.stringify(CAMPOS)]))).id
    const ruim = (f: unknown) => db.como(editor, `INSERT INTO public.forms(organization_id, name, fields) VALUES ($1, 'x', $2)`, [org, JSON.stringify(f)])
    expect(await falha(ruim([{ id: 'a', type: 'texto', label: 'A' }, { id: 'a', type: 'texto', label: 'B' }]))).toMatch(/repetido/)
    expect(await falha(ruim([{ id: 'a', type: 'arquivo', label: 'A' }]))).toMatch(/Tipo de campo inválido/)
    expect(await falha(ruim([{ id: 'a', type: 'opcao', label: 'A', options: [] }]))).toMatch(/1 a 50 opções/)
    expect(await falha(ruim([{ id: 'A B', type: 'texto', label: 'A' }]))).toMatch(/identificador/)
    expect(await falha(db.como(revisor, `INSERT INTO public.forms(organization_id, name) VALUES ($1, 'x')`, [org]))).toMatch(/row-level security/)
  })

  it('link público abre sem login e não expõe o hash; outra agência não vê', async () => {
    const l = await link({ label: 'Site' })
    const f = (await um(db.como<{ r: { nome: string; campos: unknown[]; cliente: string | null } }>(null, `SELECT public.form_open($1) AS r`, [l.token]))).r
    expect(f).toMatchObject({ nome: 'Briefing de social media', cliente: null })
    expect(f.campos).toHaveLength(8)
    expect((await um(db.como<{ r: unknown }>(null, `SELECT public.form_open($1) AS r`, ['0'.repeat(64)]))).r).toBeNull()
    expect(await falha(db.como(editor, `SELECT token_hash FROM public.form_links`))).toMatch(/permission denied/)
    expect(await db.como(estranho, `SELECT id FROM public.forms WHERE organization_id = $1`, [org])).toHaveLength(0)
  })

  it('valida as respostas no banco (obrigatórios, opções, e-mail, link, data, sim/não)', async () => {
    const l = await link()
    const ok = { empresa: 'Padaria Sol', objetivo: 'Vendas' }
    expect(await falha(enviar(l.token, { objetivo: 'Vendas' }))).toMatch(/Responda: Nome da empresa/)
    expect(await falha(enviar(l.token, { ...ok, objetivo: 'Outra' }))).toMatch(/Opção inválida/)
    expect(await falha(enviar(l.token, { ...ok, redes: ['Orkut'] }))).toMatch(/Opção inválida/)
    expect(await falha(enviar(l.token, { ...ok, email: 'nao' }))).toMatch(/E-mail inválido/)
    expect(await falha(enviar(l.token, { ...ok, site: 'javascript:alert(1)' }))).toMatch(/Link inválido/)
    expect(await falha(enviar(l.token, { ...ok, prazo: '31/12/2026' }))).toMatch(/Data inválida/)
    expect(await falha(enviar(l.token, { ...ok, tem_logo: 'talvez' }))).toMatch(/sim ou não/)
    const r = await um(enviar(l.token, { ...ok, redes: ['Instagram'], tem_logo: true, campo_inventado: 'x' }))
    expect(r.r.mensagem).toMatch(/Obrigado/)
    const s = await um(db.admin<{ answers: Record<string, unknown>; status: string; submitter_email: string }>(`SELECT answers, status, submitter_email FROM public.form_submissions WHERE link_id = $1`, [l.id]))
    expect(s.answers).toEqual({ empresa: 'Padaria Sol', objetivo: 'Vendas', redes: ['Instagram'], tem_logo: true })
    expect(s).toMatchObject({ status: 'nova', submitter_email: 'ana@sol.com' })
  })

  it('link do cliente identifica o cliente; validade e limite de respostas', async () => {
    const l = await link({ client: cliente, max: 1 })
    expect((await um(db.como<{ r: { cliente: string } }>(null, `SELECT public.form_open($1) AS r`, [l.token]))).r.cliente).toBe('Padaria Sol')
    await enviar(l.token, { empresa: 'Padaria Sol', objetivo: 'Marca' })
    expect(await falha(enviar(l.token, { empresa: 'Padaria Sol', objetivo: 'Marca' }))).toMatch(/não está mais disponível/)
    expect((await um(db.admin<{ client_id: string }>(`SELECT client_id FROM public.form_submissions WHERE link_id = $1`, [l.id]))).client_id).toBe(cliente)
    const exp = await link({ days: 1 })
    await db.admin(`UPDATE public.form_links SET expires_at = now() - interval '1 minute' WHERE id = $1`, [exp.id])
    expect((await um(db.como<{ r: unknown }>(null, `SELECT public.form_open($1) AS r`, [exp.token]))).r).toBeNull()
    const rev = await link()
    await db.como(editor, `UPDATE public.form_links SET revoked_at = now() WHERE id = $1`, [rev.id])
    expect(await falha(enviar(rev.token, { empresa: 'x', objetivo: 'Vendas' }))).toMatch(/não está mais disponível/)
  })

  it('formulário inativo não abre; formulário com respostas não pode ser apagado', async () => {
    const l = await link()
    await db.como(editor, `UPDATE public.forms SET active = false WHERE id = $1`, [form])
    expect((await um(db.como<{ r: unknown }>(null, `SELECT public.form_open($1) AS r`, [l.token]))).r).toBeNull()
    await db.como(editor, `UPDATE public.forms SET active = true WHERE id = $1`, [form])
    expect(await db.como(editor, `DELETE FROM public.forms WHERE id = $1 RETURNING id`, [form])).toHaveLength(0)
  })
})

describe('demandas', () => {
  it('converte a demanda em tarefa com as respostas na descrição (uma vez só)', async () => {
    const [s] = await db.admin<{ id: string }>(`SELECT id FROM public.form_submissions WHERE client_id = $1 LIMIT 1`, [cliente])
    expect(await falha(db.como(revisor, `SELECT public.submission_create_task($1)`, [s.id]))).toMatch(/permissão/)
    const t = (await um(db.como<{ id: string }>(editor, `SELECT public.submission_create_task($1, $2, $3) AS id`, [s.id, projeto, revisor]))).id
    const tk = await um(db.admin<{ title: string; description: string; project_id: string; owner_id: string }>(`SELECT title, description, project_id, owner_id FROM public.tasks WHERE id = $1`, [t]))
    expect(tk.title).toBe('Briefing de social media — Padaria Sol')
    expect(tk.description).toContain('Nome da empresa: Padaria Sol')
    expect(tk.description).toContain('## Sobre a empresa')
    expect(tk).toMatchObject({ project_id: projeto, owner_id: revisor })
    expect((await um(db.como<{ id: string }>(editor, `SELECT public.submission_create_task($1) AS id`, [s.id]))).id).toBe(t)
    expect((await um(db.admin<{ status: string }>(`SELECT status FROM public.form_submissions WHERE id = $1`, [s.id]))).status).toBe('convertida')
  })

  it('formulário de solicitação pode criar a tarefa sozinho ao receber', async () => {
    const f2 = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.forms(organization_id, name, kind, fields, creates_task, task_project_id, task_owner_id, task_due_days)
      VALUES ($1, 'Pedido de arte', 'solicitacao', $2, true, $3, $4, 3) RETURNING id`, [org, JSON.stringify([{ id: 'pedido', type: 'paragrafo', label: 'O que precisa?', required: true }]), projeto, editor]))).id
    const l = (await um(db.como<{ r: { token: string } }>(editor, `SELECT public.form_create_link($1, $2) AS r`, [f2, cliente]))).r
    await enviar(l.token, { pedido: 'Post do Dia das Mães' }, 'Beto', '')
    const s = await um(db.admin<{ task_id: string; status: string }>(`SELECT task_id, status FROM public.form_submissions WHERE form_id = $1`, [f2]))
    expect(s.status).toBe('convertida')
    const tk = await um(db.admin<{ owner_id: string; due: string; title: string }>(`SELECT owner_id, (due_date - public.sp_today()) AS due, title FROM public.tasks WHERE id = $1`, [s.task_id]))
    expect(tk).toMatchObject({ owner_id: editor, due: 3, title: 'Pedido de arte — Padaria Sol' })
  })
})
