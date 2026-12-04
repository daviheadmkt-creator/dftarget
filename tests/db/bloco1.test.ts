import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, estranho: string
let org: string, outraOrg: string, projeto: string, outroProjeto: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
const tarefa = async (titulo = 'Wireframe', extra = '', vals: unknown[] = []) =>
  (await um(db.como<{ id: string }>(editor, `INSERT INTO public.tasks(organization_id, project_id, title, owner_id${extra ? ', ' + extra : ''}) VALUES ($1, $2, $3, $4${vals.map((_, i) => `, $${i + 5}`).join('')}) RETURNING id`, [org, projeto, titulo, revisor, ...vals]))).id
const etapa = async (id: string) => (await um(db.admin<{ stage: string; column_id: string | null; rework_count: number }>(`SELECT stage, column_id, rework_count FROM public.tasks WHERE id = $1`, [id])))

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
  projeto = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.projects(organization_id, name) VALUES ($1, 'Site') RETURNING id`, [org]))).id
  outroProjeto = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.projects(organization_id, name) VALUES ($1, 'Social') RETURNING id`, [org]))).id
})

describe('etiquetas e capas', () => {
  it('editor cria etiquetas (nome único) e marca a tarefa; revisor não', async () => {
    const urg = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.task_labels(organization_id, name, color) VALUES ($1, 'Urgente cliente', 'destructive') RETURNING id`, [org]))).id
    expect(await falha(db.como(editor, `INSERT INTO public.task_labels(organization_id, name) VALUES ($1, ' urgente CLIENTE ')`, [org]))).toMatch(/duplicate|unique/)
    expect(await falha(db.como(editor, `INSERT INTO public.task_labels(organization_id, name, color) VALUES ($1, 'x', 'roxo-neon')`, [org]))).toMatch(/check/)
    const t = await tarefa()
    await db.como(editor, `INSERT INTO public.task_label_links(task_id, label_id, organization_id) VALUES ($1, $2, $3)`, [t, urg, org])
    expect(await falha(db.como(revisor, `INSERT INTO public.task_labels(organization_id, name) VALUES ($1, 'Rev')`, [org]))).toMatch(/row-level security/)
    const alheia = (await um(db.como<{ id: string }>(estranho, `INSERT INTO public.task_labels(organization_id, name) VALUES ($1, 'Alheia') RETURNING id`, [outraOrg]))).id
    expect(await falha(db.como(editor, `INSERT INTO public.task_label_links(task_id, label_id, organization_id) VALUES ($1, $2, $3)`, [t, alheia, org]))).toMatch(/foreign key/)
  })

  it('responsável que não é editor não troca a capa, as datas nem a fase', async () => {
    const t = await tarefa()
    expect(await falha(db.como(revisor, `UPDATE public.tasks SET cover_color = 'success' WHERE id = $1`, [t]))).toMatch(/só pode mudar a etapa/)
    expect(await falha(db.como(revisor, `UPDATE public.tasks SET start_date = '2026-12-01' WHERE id = $1`, [t]))).toMatch(/só pode mudar a etapa/)
    await db.como(revisor, `UPDATE public.tasks SET stage = 'em_andamento' WHERE id = $1`, [t])
    expect(await falha(db.como(editor, `UPDATE public.tasks SET start_date = '2026-12-10', due_date = '2026-12-01' WHERE id = $1`, [t]))).toMatch(/check/)
  })
})

describe('refações', () => {
  it('voltar de revisão/concluída conta refação; pedido com motivo fica registrado', async () => {
    const t = await tarefa('Arte do post')
    await db.como(revisor, `UPDATE public.tasks SET stage = 'em_revisao' WHERE id = $1`, [t])
    await db.como(revisor, `UPDATE public.tasks SET stage = 'em_andamento' WHERE id = $1`, [t])
    expect((await etapa(t)).rework_count).toBe(1)
    await db.como(revisor, `UPDATE public.tasks SET stage = 'concluida' WHERE id = $1`, [t])
    expect(await falha(db.como(revisor, `SELECT public.request_rework($1, '')`, [t]))).toMatch(/Explique/)
    const n = await um(db.como<{ n: number }>(revisor, `SELECT public.request_rework($1, 'Logo cortado no stories') AS n`, [t]))
    expect(n.n).toBe(2)
    expect((await etapa(t)).stage).toBe('em_andamento')
    const r = await db.admin<{ number: number; reason: string; owner_id: string; requested_by: string }>(`SELECT number, reason, owner_id, requested_by FROM public.task_reworks WHERE task_id = $1 ORDER BY number`, [t])
    expect(r).toEqual([
      { number: 1, reason: '', owner_id: revisor, requested_by: revisor },
      { number: 2, reason: 'Logo cortado no stories', owner_id: revisor, requested_by: revisor },
    ])
    const h = await db.admin<{ text: string }>(`SELECT text FROM public.task_history WHERE task_id = $1 ORDER BY id`, [t])
    expect(h.some((x) => x.text === 'Refação nº 2: Logo cortado no stories')).toBe(true)
    expect(await falha(db.como(revisor, `SELECT public.request_rework($1, 'de novo')`, [t]))).toMatch(/em revisão ou concluídas/)
    expect(await falha(db.como(estranho, `SELECT public.request_rework($1, 'invasor')`, [t]))).toMatch(/editores e revisores/)
  })
})

describe('quadro do projeto (colunas próprias)', () => {
  let a: string, b: string
  it('criar o quadro encaixa as tarefas; coluna define a etapa', async () => {
    const t = await tarefa('Copy')
    await db.como(editor, `SELECT public.init_project_board($1)`, [projeto])
    expect((await etapa(t)).column_id).toBeTruthy()
    a = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.task_columns(organization_id, project_id, name, stage, position) VALUES ($1, $2, 'Aprovação do cliente', 'em_revisao', 3) RETURNING id`, [org, projeto]))).id
    await db.como(revisor, `UPDATE public.tasks SET column_id = $2 WHERE id = $1`, [t, a]) // responsável move no quadro
    expect(await etapa(t)).toMatchObject({ stage: 'em_revisao', column_id: a })
    // mudar a etapa fora do quadro leva para a primeira coluna daquela etapa
    await db.como(editor, `UPDATE public.tasks SET stage = 'concluida' WHERE id = $1`, [t])
    b = (await um(db.admin<{ id: string }>(`SELECT id FROM public.task_columns WHERE project_id = $1 AND stage = 'concluida'`, [projeto]))).id
    expect(await etapa(t)).toMatchObject({ stage: 'concluida', column_id: b })
    // tarefa nova no projeto já entra na coluna da etapa
    expect((await etapa(await tarefa('Nova'))).column_id).toBeTruthy()
  })
  it('coluna de outro projeto é recusada; mudar de projeto solta da coluna', async () => {
    const t = await tarefa('Outra')
    await db.como(editor, `SELECT public.init_project_board($1)`, [outroProjeto])
    const col = (await um(db.admin<{ id: string }>(`SELECT id FROM public.task_columns WHERE project_id = $1 LIMIT 1`, [outroProjeto]))).id
    expect(await falha(db.como(editor, `UPDATE public.tasks SET column_id = $2 WHERE id = $1`, [t, col]))).toMatch(/quadro do projeto/)
    await db.como(editor, `UPDATE public.tasks SET project_id = $2 WHERE id = $1`, [t, outroProjeto])
    const e = await etapa(t)
    expect(e.column_id).not.toBe(a)
    expect(e.column_id).toBeTruthy() // entrou na coluna da etapa no novo projeto
  })
  it('apagar a coluna não apaga as tarefas', async () => {
    const t = await tarefa('Fica')
    await db.como(editor, `UPDATE public.tasks SET column_id = $2 WHERE id = $1`, [t, a])
    await db.como(editor, `DELETE FROM public.task_columns WHERE id = $1`, [a])
    expect((await etapa(t)).column_id).toBeNull()
  })
})

describe('fases e modelos de escopo', () => {
  it('fase precisa ser do projeto da tarefa', async () => {
    const f = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.project_phases(organization_id, project_id, name) VALUES ($1, $2, 'Descoberta') RETURNING id`, [org, outroProjeto]))).id
    expect(await falha(tarefa('X', 'phase_id', [f]))).toMatch(/fase precisa ser do projeto/)
  })

  it('modelo gera fases, tarefas com datas e checklist; completa escopo, orçamento e prazo do projeto', async () => {
    const m = (await um(db.como<{ id: string }>(editor, `SELECT public.save_service_template($1, $2, $3, $4) AS id`, [org,
      JSON.stringify({ name: 'Site institucional', kind: 'site', scope: '5 páginas + blog', default_budget: 800000 }),
      JSON.stringify([{ name: 'Descoberta', offset_days: 0, duration_days: 5 }, { name: 'Design', offset_days: 5, duration_days: 10 }]),
      JSON.stringify([
        { title: 'Briefing com o cliente', phase_position: 0, offset_days: 0, duration_days: 1, checklist: ['Pauta', 'Ata'] },
        { title: 'Layout da home', phase_position: 1, offset_days: 5, duration_days: 5, priority: 'alta' },
        { title: 'Publicar', offset_days: 20, duration_days: 1 },
      ])]))).id
    const p = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.projects(organization_id, name) VALUES ($1, 'Site Padaria') RETURNING id`, [org]))).id
    expect((await um(db.como<{ n: number }>(editor, `SELECT public.apply_service_template($1, $2, '2026-12-01') AS n`, [p, m]))).n).toBe(3)
    const fases = await db.admin<{ name: string; s: string; d: string }>(`SELECT name, to_char(start_date,'YYYY-MM-DD') s, to_char(due_date,'YYYY-MM-DD') d FROM public.project_phases WHERE project_id = $1 ORDER BY position`, [p])
    expect(fases).toEqual([{ name: 'Descoberta', s: '2026-12-01', d: '2026-12-05' }, { name: 'Design', s: '2026-12-06', d: '2026-12-15' }])
    const ts = await db.admin<{ title: string; s: string; d: string; fase: string | null; priority: string; itens: number }>(
      `SELECT t.title, to_char(t.start_date,'YYYY-MM-DD') s, to_char(t.due_date,'YYYY-MM-DD') d, f.name fase, t.priority,
              (SELECT count(*)::int FROM public.task_checklist_items i WHERE i.task_id = t.id) itens
         FROM public.tasks t LEFT JOIN public.project_phases f ON f.id = t.phase_id WHERE t.project_id = $1 ORDER BY t.position`, [p])
    expect(ts).toEqual([
      { title: 'Briefing com o cliente', s: '2026-12-01', d: '2026-12-01', fase: 'Descoberta', priority: 'normal', itens: 2 },
      { title: 'Layout da home', s: '2026-12-06', d: '2026-12-10', fase: 'Design', priority: 'alta', itens: 0 },
      { title: 'Publicar', s: '2026-12-21', d: '2026-12-21', fase: null, priority: 'normal', itens: 0 },
    ])
    const pr = await um(db.admin<{ scope: string; kind: string; budget: string; s: string; d: string }>(`SELECT scope, kind, budget, to_char(start_date,'YYYY-MM-DD') s, to_char(due_date,'YYYY-MM-DD') d FROM public.projects WHERE id = $1`, [p]))
    expect({ ...pr, budget: Number(pr.budget) }).toEqual({ scope: '5 páginas + blog', kind: 'site', budget: 800000, s: '2026-12-01', d: '2026-12-21' })
    // editar o modelo substitui fases/tarefas do modelo (não mexe nos projetos já criados)
    await db.como(editor, `SELECT public.save_service_template($1, $2, '[]', '[]')`, [org, JSON.stringify({ id: m, name: 'Site institucional v2' })])
    expect(await db.admin(`SELECT id FROM public.template_tasks WHERE template_id = $1`, [m])).toHaveLength(0)
    expect(await db.admin(`SELECT id FROM public.tasks WHERE project_id = $1`, [p])).toHaveLength(3)
  })

  it('revisor e outras agências não mexem nos modelos', async () => {
    expect(await falha(db.como(revisor, `SELECT public.save_service_template($1, '{"name":"x"}')`, [org]))).toMatch(/permissão/)
    const m = (await um(db.admin<{ id: string }>(`SELECT id FROM public.service_templates WHERE organization_id = $1 LIMIT 1`, [org]))).id
    const pAlheio = (await um(db.como<{ id: string }>(estranho, `INSERT INTO public.projects(organization_id, name) VALUES ($1, 'Alheio') RETURNING id`, [outraOrg]))).id
    expect(await falha(db.como(estranho, `SELECT public.apply_service_template($1, $2, '2026-12-01')`, [pAlheio, m]))).toMatch(/Modelo não encontrado/)
    expect(await db.como(estranho, `SELECT id FROM public.service_templates WHERE id = $1`, [m])).toHaveLength(0)
  })
})
