import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, fin: string, estranho: string
let org: string, outraOrg: string, cliente: string, projeto: string, tarefa: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
const lancar = (uid: string, ini: string, fimIso: string | null, extra: Record<string, unknown> = {}) => {
  const c = { organization_id: org, started_at: ini, ended_at: fimIso, ...extra }
  const k = Object.keys(c)
  return db.como<{ id: string; minutes: number; project_id: string | null; client_id: string | null; user_id: string }>(uid,
    `INSERT INTO public.time_entries(${k.join(',')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id, minutes, project_id, client_id, user_id`, Object.values(c))
}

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
  projeto = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.projects(organization_id, client_id, name, budget, status) VALUES ($1, $2, 'Site', 600000, 'em_andamento') RETURNING id`, [org, cliente]))).id
  tarefa = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.tasks(organization_id, project_id, title, owner_id) VALUES ($1, $2, 'Layout', $3) RETURNING id`, [org, projeto, revisor]))).id
})

describe('registro de tempo', () => {
  it('manual: minutos calculados; projeto e cliente vêm da tarefa; sempre da própria pessoa', async () => {
    const r = await um(lancar(revisor, '2026-11-02T12:00:00Z', '2026-11-02T14:30:00Z', { task_id: tarefa, user_id: editor }))
    expect(r).toMatchObject({ minutes: 150, project_id: projeto, client_id: cliente, user_id: revisor })
  })
  it('sem sobreposição, sem futuro, no máximo 24 h', async () => {
    expect(await falha(lancar(revisor, '2026-11-02T13:00:00Z', '2026-11-02T15:00:00Z'))).toMatch(/sobrepõe/)
    expect(await um(lancar(revisor, '2026-11-02T14:30:00Z', '2026-11-02T15:00:00Z'))).toMatchObject({ minutes: 30 }) // encostado, não sobrepõe
    expect(await falha(lancar(revisor, new Date(Date.now() + 3600e3).toISOString(), null))).toMatch(/futuro/)
    expect(await falha(lancar(revisor, '2026-11-03T00:00:00Z', '2026-11-04T01:00:00Z'))).toMatch(/check/)
  })
  it('cronômetro: um aberto por pessoa; iniciar outro encerra o anterior; parar devolve os minutos', async () => {
    const a = (await um(db.como<{ id: string }>(editor, `SELECT public.timer_start($1, $2) AS id`, [org, tarefa]))).id
    const b = (await um(db.como<{ id: string }>(editor, `SELECT public.timer_start($1) AS id`, [org]))).id
    const rows = await db.admin<{ id: string; ended_at: string | null; minutes: number }>(`SELECT id, ended_at, minutes FROM public.time_entries WHERE id IN ($1, $2)`, [a, b])
    expect(rows.find((x) => x.id === a)!.ended_at).toBeTruthy()
    expect(rows.find((x) => x.id === b)!.ended_at).toBeNull()
    expect(await falha(lancar(editor, '2026-11-01T10:00:00Z', null))).toMatch(/duplicate|unique|sobrepõe/)
    expect((await um(db.como<{ m: number }>(editor, `SELECT public.timer_stop($1) AS m`, [org]))).m).toBeGreaterThanOrEqual(1)
    expect((await um(db.como<{ m: number }>(editor, `SELECT public.timer_stop($1) AS m`, [org]))).m).toBe(0)
  })
  it('cada um edita o próprio; admin corrige o de qualquer pessoa; outra agência não vê', async () => {
    const r = await um(lancar(revisor, '2026-11-05T12:00:00Z', '2026-11-05T13:00:00Z'))
    expect(await db.como(editor, `UPDATE public.time_entries SET note = 'x' WHERE id = $1 RETURNING id`, [r.id])).toHaveLength(0)
    const [m] = await db.como<{ minutes: number }>(admin, `UPDATE public.time_entries SET ended_at = '2026-11-05T13:45:00Z' WHERE id = $1 RETURNING minutes`, [r.id])
    expect(m.minutes).toBe(105)
    expect(await falha(db.como(revisor, `UPDATE public.time_entries SET user_id = $2 WHERE id = $1`, [r.id, editor]))).toMatch(/permission denied/)
    expect(await db.como(estranho, `SELECT id FROM public.time_entries WHERE organization_id = $1`, [org])).toHaveLength(0)
    expect(await db.como(editor, `SELECT id FROM public.time_entries WHERE id = $1`, [r.id])).toHaveLength(1) // transparência para a equipe
  })
})

describe('capacidade e custos', () => {
  it('custo/hora só admin e financeiro; capacidade só o admin define', async () => {
    await db.como(fin, `INSERT INTO public.member_costs(organization_id, user_id, hourly_cost) VALUES ($1, $2, 6000)`, [org, revisor])
    expect(await db.como(editor, `SELECT * FROM public.member_costs WHERE organization_id = $1`, [org])).toHaveLength(0)
    expect(await falha(db.como(editor, `INSERT INTO public.member_costs(organization_id, user_id, hourly_cost) VALUES ($1, $2, 1)`, [org, editor]))).toMatch(/row-level security/)
    await db.como(admin, `INSERT INTO public.member_capacity(organization_id, user_id, weekly_minutes) VALUES ($1, $2, 1200)`, [org, revisor])
    expect(await falha(db.como(editor, `INSERT INTO public.member_capacity(organization_id, user_id, weekly_minutes) VALUES ($1, $2, 1)`, [org, editor]))).toMatch(/row-level security/)
    expect(await db.como(editor, `SELECT weekly_minutes FROM public.member_capacity WHERE user_id = $1`, [revisor])).toEqual([{ weekly_minutes: 1200 }])
  })
})

describe('relatório de produtividade', () => {
  type Rel = { dias_uteis: number; pessoas: { user_id: string; minutos: number; capacidade: number; custo: number | null }[]; projetos: { project_id: string; minutos: number; custo: number | null; orcamento: number | null }[]; clientes: { nome: string; minutos: number }[]; gargalos: { sem_responsavel: number } }
  it('utilização por pessoa, esforço e custo por projeto; custos só para o financeiro', async () => {
    const r = (await um(db.como<{ r: Rel }>(fin, `SELECT public.productivity_report($1, '2026-11-01', '2026-11-30') AS r`, [org]))).r
    expect(r.dias_uteis).toBe(21)
    const rui = r.pessoas.find((p) => p.user_id === revisor)!
    expect(rui.minutos).toBe(150 + 30 + 105)
    expect(rui.capacidade).toBe(Math.round((1200 * 21) / 5))
    expect(Number(rui.custo)).toBe(Math.round((285 * 6000) / 60))
    const p = r.projetos.find((x) => x.project_id === projeto)!
    expect(p.minutos).toBe(151) // registros ligados à tarefa do projeto (150 min manual + 1 min de cronômetro)
    expect(Number(p.custo)).toBe(15000)
    expect(Number(p.orcamento)).toBe(600000)
    expect(r.clientes[0]).toMatchObject({ nome: 'Padaria Sol', minutos: 151 })
    const semFin = (await um(db.como<{ r: Rel }>(revisor, `SELECT public.productivity_report($1, '2026-11-01', '2026-11-30') AS r`, [org]))).r
    expect(semFin.pessoas.find((x) => x.user_id === revisor)!.custo).toBeNull()
    expect(semFin.projetos.find((x) => x.project_id === projeto)!.orcamento).toBeNull()
    expect(await falha(db.como(estranho, `SELECT public.productivity_report($1, '2026-11-01', '2026-11-30')`, [org]))).toMatch(/permissão/)
  })
})
