import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, estranho: string
let org: string, outraOrg: string, cliente: string, clienteAlheio: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]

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
  clienteAlheio = (await um(db.como<{ id: string }>(estranho, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Alheio') RETURNING id`, [outraOrg]))).id
})

const novoProjeto = (uid: string, extra = '', vals: unknown[] = []) =>
  db.como<{ id: string }>(uid, `INSERT INTO public.projects(organization_id, client_id, name, kind${extra ? ', ' + extra.split('=')[0] : ''}) VALUES ($1, $2, 'Site institucional', 'site'${extra ? ', $3' : ''}) RETURNING id`, [org, cliente, ...vals])

describe('projetos', () => {
  let projeto: string
  it('editor cria projeto para cliente da agência; revisor não', async () => {
    projeto = (await um(novoProjeto(editor))).id
    expect(projeto).toBeTruthy()
    expect(await falha(novoProjeto(revisor))).toMatch(/row-level security/)
  })

  it('não vincula cliente de outra agência', async () => {
    expect(await falha(db.como(editor, `INSERT INTO public.projects(organization_id, client_id, name) VALUES ($1, $2, 'x')`, [org, clienteAlheio]))).toMatch(/foreign key/)
  })

  it('gerente precisa ser da equipe; prazo final não pode ser antes do início', async () => {
    expect(await falha(db.como(editor, `UPDATE public.projects SET manager_id = $2 WHERE id = $1`, [projeto, estranho]))).toMatch(/membro da equipe/)
    expect(await falha(db.como(editor, `UPDATE public.projects SET start_date = '2026-05-10', due_date = '2026-05-01' WHERE id = $1`, [projeto]))).toMatch(/check/)
  })

  it('marca a data de conclusão automaticamente', async () => {
    const [p] = await db.como<{ completed_at: string | null }>(editor, `UPDATE public.projects SET status = 'concluido' WHERE id = $1 RETURNING completed_at`, [projeto])
    expect(p.completed_at).toBeTruthy()
    const [r] = await db.como<{ completed_at: string | null }>(editor, `UPDATE public.projects SET status = 'em_andamento' WHERE id = $1 RETURNING completed_at`, [projeto])
    expect(r.completed_at).toBeNull()
  })

  it('projeto com tarefas não pode ser apagado; outra agência não vê', async () => {
    await db.como(editor, `INSERT INTO public.tasks(organization_id, project_id, title) VALUES ($1, $2, 'Wireframe')`, [org, projeto])
    expect(await falha(db.como(admin, `DELETE FROM public.projects WHERE id = $1`, [projeto]))).toMatch(/foreign key/)
    expect(await db.como(editor, `DELETE FROM public.projects WHERE id = $1 RETURNING id`, [projeto])).toHaveLength(0) // editor não apaga
    expect(await db.como(estranho, `SELECT id FROM public.projects WHERE organization_id = $1`, [org])).toHaveLength(0)
  })
})

describe('tarefas', () => {
  let tarefa: string
  beforeAll(async () => {
    tarefa = (await um(db.como<{ id: string }>(editor,
      `INSERT INTO public.tasks(organization_id, title, owner_id, due_date, priority) VALUES ($1, 'Criar posts da semana', $2, '2026-12-05', 'alta') RETURNING id`, [org, revisor]))).id
  })

  const historico = async () => (await db.como<{ text: string; actor_name: string }>(admin, `SELECT text, actor_name FROM public.task_history WHERE task_id = $1 ORDER BY id`, [tarefa]))

  it('registra criação com autor real', async () => {
    expect((await historico())[0]).toMatchObject({ text: 'Tarefa criada em "A fazer"', actor_name: 'Elisa' })
  })

  it('responsável (revisor) muda a etapa, mas não edita o resto', async () => {
    const [t] = await db.como<{ completed_at: string | null }>(revisor, `UPDATE public.tasks SET stage = 'concluida' WHERE id = $1 RETURNING completed_at`, [tarefa])
    expect(t.completed_at).toBeTruthy()
    expect(await falha(db.como(revisor, `UPDATE public.tasks SET title = 'outra' WHERE id = $1`, [tarefa]))).toMatch(/só pode mudar a etapa/)
    expect(await falha(db.como(revisor, `UPDATE public.tasks SET owner_id = NULL WHERE id = $1`, [tarefa]))).toMatch(/só pode mudar a etapa/)
    expect((await historico()).at(-1)).toMatchObject({ text: 'Etapa: Concluída', actor_name: 'Rui' })
  })

  it('reabrir limpa a data de conclusão', async () => {
    const [t] = await db.como<{ completed_at: string | null }>(revisor, `UPDATE public.tasks SET stage = 'em_andamento' WHERE id = $1 RETURNING completed_at`, [tarefa])
    expect(t.completed_at).toBeNull()
  })

  it('revisor não mexe em tarefa que não é dele', async () => {
    const [outra] = await db.como<{ id: string }>(editor, `INSERT INTO public.tasks(organization_id, title, owner_id) VALUES ($1, 'Da Elisa', $2) RETURNING id`, [org, editor])
    expect(await db.como(revisor, `UPDATE public.tasks SET stage = 'concluida' WHERE id = $1 RETURNING id`, [outra.id])).toHaveLength(0)
  })

  it('registra prazo, prioridade e responsável', async () => {
    await db.como(editor, `UPDATE public.tasks SET due_date = '2026-12-10', priority = 'urgente', owner_id = $2 WHERE id = $1`, [tarefa, admin])
    const textos = (await historico()).map((h) => h.text)
    expect(textos).toEqual(expect.arrayContaining(['Prazo: 10/12/2026', 'Prioridade: urgente', 'Responsável: Davi']))
  })

  it('responsável precisa ser da equipe; não cria tarefa em projeto de outra agência', async () => {
    expect(await falha(db.como(editor, `INSERT INTO public.tasks(organization_id, title, owner_id) VALUES ($1, 'x', $2)`, [org, estranho]))).toMatch(/membro da equipe/)
    const [pAlheio] = await db.como<{ id: string }>(estranho, `INSERT INTO public.projects(organization_id, name) VALUES ($1, 'Alheio') RETURNING id`, [outraOrg])
    expect(await falha(db.como(editor, `INSERT INTO public.tasks(organization_id, project_id, title) VALUES ($1, $2, 'x')`, [org, pAlheio.id]))).toMatch(/foreign key/)
  })

  it('histórico é imutável', async () => {
    expect(await falha(db.como(admin, `UPDATE public.task_history SET text = 'x'`))).toMatch(/permission denied/)
  })
})

describe('checklist', () => {
  let tarefa: string, item: string
  beforeAll(async () => {
    tarefa = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.tasks(organization_id, title, owner_id) VALUES ($1, 'Landing', $2) RETURNING id`, [org, revisor]))).id
    item = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.task_checklist_items(organization_id, task_id, text) VALUES ($1, $2, 'Aprovar copy') RETURNING id`, [org, tarefa]))).id
  })

  it('responsável marca item e o histórico registra', async () => {
    await db.como(revisor, `UPDATE public.task_checklist_items SET done = true WHERE id = $1`, [item])
    const [h] = await db.como<{ text: string }>(admin, `SELECT text FROM public.task_history WHERE task_id = $1 ORDER BY id DESC LIMIT 1`, [tarefa])
    expect(h.text).toBe('Checklist concluído: Aprovar copy')
  })

  it('responsável não renomeia, não cria nem apaga item', async () => {
    expect(await falha(db.como(revisor, `UPDATE public.task_checklist_items SET text = 'x' WHERE id = $1`, [item]))).toMatch(/só pode marcar/)
    expect(await falha(db.como(revisor, `INSERT INTO public.task_checklist_items(organization_id, task_id, text) VALUES ($1, $2, 'x')`, [org, tarefa]))).toMatch(/row-level security/)
    expect(await db.como(revisor, `DELETE FROM public.task_checklist_items WHERE id = $1 RETURNING id`, [item])).toHaveLength(0)
  })

  it('apagar a tarefa apaga checklist e histórico', async () => {
    await db.como(editor, `DELETE FROM public.tasks WHERE id = $1`, [tarefa])
    expect(await db.como(admin, `SELECT * FROM public.task_checklist_items WHERE task_id = $1`, [tarefa])).toHaveLength(0)
  })
})

describe('agenda', () => {
  const evento = (extra: Record<string, unknown> = {}) =>
    JSON.stringify({ title: 'Reunião de kickoff', kind: 'reuniao', starts_at: '2026-12-02T13:00:00Z', ends_at: '2026-12-02T14:00:00Z', client_id: cliente, ...extra })

  it('qualquer membro cria evento com participantes da equipe', async () => {
    const [e] = await db.como<{ id: string }>(revisor, `SELECT public.save_event($1, $2, $3) AS id`, [org, evento(), [revisor, editor]])
    const part = await db.como(admin, `SELECT * FROM public.event_attendees WHERE event_id = $1`, [e.id])
    expect(part).toHaveLength(2)
  })

  it('participante precisa ser da equipe; fim não pode ser antes do início', async () => {
    expect(await falha(db.como(editor, `SELECT public.save_event($1, $2, $3)`, [org, evento(), [estranho]]))).toMatch(/membro da equipe/)
    expect(await falha(db.como(editor, `SELECT public.save_event($1, $2, '{}')`, [org, evento({ ends_at: '2026-12-02T12:00:00Z' })]))).toMatch(/check/)
  })

  it('só quem criou ou um editor altera; editor pode, outro revisor não', async () => {
    const [e] = await db.como<{ id: string }>(editor, `SELECT public.save_event($1, $2, '{}') AS id`, [org, evento({ title: 'Gravação' })])
    expect(await falha(db.como(revisor, `SELECT public.save_event($1, $2, '{}')`, [org, evento({ id: e.id, title: 'mudei' })]))).toMatch(/Só quem criou/)
    await db.como(admin, `SELECT public.save_event($1, $2, $3)`, [org, evento({ id: e.id, title: 'Gravação v2' }), [admin]])
    const [r] = await db.como<{ title: string; created_by: string }>(editor, `SELECT title, created_by FROM public.events WHERE id = $1`, [e.id])
    expect(r).toMatchObject({ title: 'Gravação v2', created_by: editor })
    expect(await db.como(revisor, `DELETE FROM public.events WHERE id = $1 RETURNING id`, [e.id])).toHaveLength(0)
  })

  it('não grava evento direto na tabela nem em outra agência', async () => {
    expect(await falha(db.como(editor, `INSERT INTO public.events(organization_id, title, starts_at, ends_at, created_by) VALUES ($1, 'x', now(), now(), $2)`, [org, editor]))).toMatch(/permission denied/)
    expect(await falha(db.como(editor, `SELECT public.save_event($1, $2, '{}')`, [outraOrg, evento({ client_id: null })]))).toMatch(/não faz parte/)
    expect(await db.como(estranho, `SELECT * FROM public.events WHERE organization_id = $1`, [org])).toHaveLength(0)
  })
})
