import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, free: string, ana: string
let org: string, cliente: string, projeto: string, projetoFechado: string, geral: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]

beforeAll(async () => {
  db = await criarBanco()
  admin = await db.criarUsuario('admin@df.com', 'Davi')
  editor = await db.criarUsuario('editor@df.com', 'Elisa')
  revisor = await db.criarUsuario('rev@df.com', 'Rui')
  free = await db.criarUsuario('free@lancer.com', 'Fábio Freela')
  org = (await um(db.como<{ id: string }>(admin, `SELECT public.create_workspace('DFTARGET') AS id`))).id
  await db.como(admin, `SELECT public.invite_member($1, 'editor@df.com', 'editor')`, [org])
  await db.como(admin, `SELECT public.invite_member($1, 'rev@df.com', 'revisor')`, [org])
  cliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Padaria Sol') RETURNING id`, [org]))).id
  projeto = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.projects(organization_id, client_id, name) VALUES ($1, $2, 'Site') RETURNING id`, [org, cliente]))).id
  projetoFechado = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.projects(organization_id, name) VALUES ($1, 'Interno sigiloso') RETURNING id`, [org]))).id
  geral = (await um(db.admin<{ id: string }>(`SELECT id FROM public.chat_channels WHERE organization_id = $1 AND name = 'geral'`, [org]))).id
})

describe('usuário convidado (freelancer)', () => {
  let minha: string, doProjeto: string, sigilosa: string
  it('papel convidado não é membro: não vê nada por padrão', async () => {
    expect((await um(db.como<{ r: string }>(admin, `SELECT public.invite_member($1, 'free@lancer.com', 'convidado') AS r`, [org]))).r).toBe('adicionado')
    sigilosa = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.tasks(organization_id, project_id, title) VALUES ($1, $2, 'Sigilosa') RETURNING id`, [org, projetoFechado]))).id
    doProjeto = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.tasks(organization_id, project_id, title) VALUES ($1, $2, 'Wireframe') RETURNING id`, [org, projeto]))).id
    minha = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.tasks(organization_id, project_id, title, owner_id) VALUES ($1, $2, 'Arte do banner', $3) RETURNING id`, [org, projetoFechado, free]))).id
    for (const t of ['clients', 'crm_deals', 'creatives', 'finance_entries', 'chat_messages', 'events']) expect(await db.como(free, `SELECT 1 FROM public.${t}`)).toHaveLength(0)
    expect(await falha(db.como(free, `SELECT public.dashboard_summary($1)`, [org]))).toMatch(/permissão/)
    expect(await db.como(free, `SELECT title FROM public.tasks`)).toEqual([{ title: 'Arte do banner' }]) // só a atribuída a ele
    expect(await db.como(free, `SELECT name FROM public.organizations`)).toEqual([{ name: 'DFTARGET' }])
  })

  it('projeto liberado: vê o projeto e as tarefas dele; muda só a etapa da própria tarefa', async () => {
    await db.como(editor, `INSERT INTO public.project_guests(organization_id, project_id, user_id) VALUES ($1, $2, $3)`, [org, projeto, free])
    expect(await falha(db.como(editor, `INSERT INTO public.project_guests(organization_id, project_id, user_id) VALUES ($1, $2, $3)`, [org, projeto, revisor]))).toMatch(/Só usuários convidados/)
    expect((await db.como<{ name: string }>(free, `SELECT name FROM public.projects`)).map((p) => p.name)).toEqual(['Site'])
    expect((await db.como<{ title: string }>(free, `SELECT title FROM public.tasks ORDER BY title`)).map((t) => t.title)).toEqual(['Arte do banner', 'Wireframe'])
    await db.como(free, `UPDATE public.tasks SET stage = 'em_andamento' WHERE id = $1`, [minha])
    expect(await falha(db.como(free, `UPDATE public.tasks SET title = 'x' WHERE id = $1`, [minha]))).toMatch(/só pode mudar a etapa/)
    expect(await db.como(free, `UPDATE public.tasks SET stage = 'concluida' WHERE id = $1 RETURNING id`, [doProjeto])).toHaveLength(0) // não é dele
    expect(await db.como(free, `SELECT id FROM public.tasks WHERE id = $1`, [sigilosa])).toHaveLength(0)
  })

  it('registra as próprias horas nas tarefas que vê; não na tarefa sigilosa', async () => {
    await db.como(free, `SELECT public.timer_start($1, $2)`, [org, minha])
    await db.como(free, `SELECT public.timer_stop($1)`, [org])
    await db.como(free, `INSERT INTO public.time_entries(organization_id, task_id, started_at, ended_at) VALUES ($1, $2, '2026-11-10T12:00:00Z', '2026-11-10T13:00:00Z')`, [org, doProjeto])
    expect(await falha(db.como(free, `INSERT INTO public.time_entries(organization_id, task_id, started_at, ended_at) VALUES ($1, $2, '2026-11-11T12:00:00Z', '2026-11-11T13:00:00Z')`, [org, sigilosa]))).toMatch(/row-level security/)
    expect(await falha(db.como(free, `SELECT public.timer_start($1, $2)`, [org, sigilosa]))).toMatch(/permissão/)
    expect((await db.como(free, `SELECT id FROM public.time_entries`)).length).toBe(2)
    expect((await db.como<{ display_name: string }>(free, `SELECT display_name FROM public.organization_team($1)`, [org])).length).toBeGreaterThanOrEqual(4)
  })

  it('o resto da equipe continua igual (regressão do is_member)', async () => {
    expect((await db.como(revisor, `SELECT id FROM public.tasks`)).length).toBe(3)
    expect((await db.como(revisor, `SELECT id FROM public.clients`)).length).toBe(1)
  })
})

describe('departamentos', () => {
  it('só admin cria; nome único; tarefa pode ter departamento', async () => {
    const d = (await um(db.como<{ id: string }>(admin, `INSERT INTO public.departments(organization_id, name, lead_id) VALUES ($1, 'Criação', $2) RETURNING id`, [org, editor]))).id
    expect(await falha(db.como(admin, `INSERT INTO public.departments(organization_id, name) VALUES ($1, ' criação ')`, [org]))).toMatch(/duplicate|unique/)
    expect(await falha(db.como(editor, `INSERT INTO public.departments(organization_id, name) VALUES ($1, 'Mídia')`, [org]))).toMatch(/row-level security/)
    await db.como(admin, `INSERT INTO public.department_members(department_id, organization_id, user_id) VALUES ($1, $2, $3)`, [d, org, revisor])
    expect(await falha(db.como(admin, `INSERT INTO public.department_members(department_id, organization_id, user_id) VALUES ($1, $2, gen_random_uuid())`, [d, org]))).toMatch(/membro da equipe|foreign key/)
    const [t] = await db.como<{ department_id: string }>(editor, `INSERT INTO public.tasks(organization_id, title, department_id) VALUES ($1, 'Post', $2) RETURNING department_id`, [org, d])
    expect(t.department_id).toBe(d)
  })
})

describe('chat e auditoria', () => {
  it('canal do cliente é criado uma vez e ligado ao cliente', async () => {
    const a = (await um(db.como<{ id: string }>(revisor, `SELECT public.chat_client_channel($1) AS id`, [cliente]))).id
    const b = (await um(db.como<{ id: string }>(editor, `SELECT public.chat_client_channel($1) AS id`, [cliente]))).id
    expect(a).toBe(b)
    expect((await um(db.admin<{ name: string; client_id: string }>(`SELECT name, client_id FROM public.chat_channels WHERE id = $1`, [a])))).toEqual({ name: 'cliente-padaria-sol', client_id: cliente })
    expect(await falha(db.como(free, `SELECT public.chat_client_channel($1)`, [cliente]))).toMatch(/permissão/)
  })

  it('editar e apagar guardam o texto anterior (só admin vê)', async () => {
    const [m] = await db.como<{ id: string }>(revisor, `INSERT INTO public.chat_messages(organization_id, channel_id, body) VALUES ($1, $2, 'texto original') RETURNING id`, [org, geral])
    await db.como(revisor, `UPDATE public.chat_messages SET body = 'texto corrigido' WHERE id = $1`, [m.id])
    await db.como(revisor, `UPDATE public.chat_messages SET deleted_at = now() WHERE id = $1`, [m.id])
    const h = await db.como<{ action: string; old_body: string }>(admin, `SELECT action, old_body FROM public.chat_message_edits WHERE message_id = $1 ORDER BY id`, [m.id])
    expect(h).toEqual([{ action: 'editou', old_body: 'texto original' }, { action: 'apagou', old_body: 'texto corrigido' }])
    expect(await db.como(revisor, `SELECT id FROM public.chat_message_edits`)).toHaveLength(0)
  })

  it('tarefa a partir de mensagem: editor cria e o canal recebe o aviso', async () => {
    const [m] = await db.como<{ id: string }>(revisor, `INSERT INTO public.chat_messages(organization_id, channel_id, body) VALUES ($1, $2, 'Precisamos ajustar o banner da home') RETURNING id`, [org, geral])
    expect(await falha(db.como(revisor, `SELECT public.chat_message_to_task($1, 'Ajustar banner')`, [m.id]))).toMatch(/editores/)
    const t = (await um(db.como<{ id: string }>(editor, `SELECT public.chat_message_to_task($1, 'Ajustar banner', $2, '2026-12-05') AS id`, [m.id, revisor]))).id
    const tk = await um(db.admin<{ title: string; description: string; owner_id: string }>(`SELECT title, description, owner_id FROM public.tasks WHERE id = $1`, [t]))
    expect(tk).toMatchObject({ title: 'Ajustar banner', owner_id: revisor })
    expect(tk.description).toContain('Precisamos ajustar o banner da home')
    expect(tk.description).toContain('#geral')
    const ultima = await um(db.admin<{ body: string }>(`SELECT body FROM public.chat_messages WHERE channel_id = $1 ORDER BY created_at DESC LIMIT 1`, [geral]))
    expect(ultima.body).toBe('📌 Tarefa criada: Ajustar banner · responsável Rui · prazo 05/12/2026')
  })

  it('formulário enviado na conversa do portal pode ser respondido pelo cliente', async () => {
    ana = await db.criarUsuario('ana@sol.com', 'Ana')
    await db.como(editor, `SELECT public.portal_invite($1, 'ana@sol.com', 'Ana')`, [cliente])
    const f = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.forms(organization_id, name, fields) VALUES ($1, 'Briefing do mês', $2) RETURNING id`, [org, JSON.stringify([{ id: 'tema', type: 'texto', label: 'Tema', required: true }])]))).id
    expect(await falha(db.como(ana, `SELECT public.portal_form_submit($1, $2, $3)`, [cliente, f, JSON.stringify({ tema: 'Natal' })]))).toMatch(/indisponível/)
    await db.como(editor, `INSERT INTO public.portal_messages(organization_id, client_id, body, form_id) VALUES ($1, $2, 'Preencha o briefing do mês, por favor', $3)`, [org, cliente, f])
    expect((await um(db.como<{ r: { nome: string } }>(ana, `SELECT public.portal_form($1, $2) AS r`, [cliente, f]))).r.nome).toBe('Briefing do mês')
    await db.como(ana, `SELECT public.portal_form_submit($1, $2, $3)`, [cliente, f, JSON.stringify({ tema: 'Natal' })])
    expect(await db.admin(`SELECT id FROM public.form_submissions WHERE form_id = $1 AND client_id = $2`, [f, cliente])).toHaveLength(1)
    const [c] = await db.como<{ form_id: string | null }>(ana, `INSERT INTO public.portal_messages(organization_id, client_id, body, form_id) VALUES ($1, $2, 'oi', $3) RETURNING form_id`, [org, cliente, f])
    expect(c.form_id).toBeNull() // cliente não anexa formulário
  })
})

describe('histórico de movimentações e armazenamento', () => {
  it('feed unificado e uso de armazenamento só para admin', async () => {
    const feed = await db.como<{ modulo: string }>(admin, `SELECT modulo FROM public.activity_feed($1)`, [org])
    expect([...new Set(feed.map((f) => f.modulo))]).toEqual(expect.arrayContaining(['Equipe e sistema', 'Tarefas', 'Chat']))
    expect(await falha(db.como(editor, `SELECT * FROM public.activity_feed($1)`, [org]))).toMatch(/Somente administradores/)
    const u = (await um(db.como<{ r: { criativos: { arquivos: number } } }>(admin, `SELECT public.storage_usage($1) AS r`, [org]))).r
    expect(u.criativos.arquivos).toBe(0)
  })
})
