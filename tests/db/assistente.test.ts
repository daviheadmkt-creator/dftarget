import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, estranho: string
let org: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
/** chamada como o servidor (chave de serviço) */
const servico = <T,>(sql: string, params: unknown[] = []) =>
  db.pg.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE service_role`)
    return (await tx.query<T>(sql, params)).rows
  })
const registrar = (uid: string, entrada: number, saida: number, acoes: unknown[] = []) =>
  servico(`SELECT public.ai_usage_log($1, $2, 'assistente', 'claude-opus-5-5', $3, $4, $5)`, [org, uid, entrada, saida, JSON.stringify(acoes)])
const cota = async (uid: string) => (await um(db.como<{ c: Record<string, unknown> }>(uid, `SELECT public.ai_quota($1) AS c`, [org]))).c

beforeAll(async () => {
  db = await criarBanco()
  admin = await db.criarUsuario('admin@df.com', 'Davi')
  editor = await db.criarUsuario('editor@df.com', 'Elisa')
  revisor = await db.criarUsuario('rev@df.com', 'Rui')
  estranho = await db.criarUsuario('x@outra.com', 'Xavier')
  org = (await um(db.como<{ id: string }>(admin, `SELECT public.create_workspace('DFTARGET') AS id`))).id
  await db.como(admin, `SELECT public.invite_member($1, 'editor@df.com', 'editor')`, [org])
  await db.como(admin, `SELECT public.invite_member($1, 'rev@df.com', 'revisor')`, [org])
})

describe('uso e limite da IA', () => {
  it('cota começa liberada; estranho não consulta', async () => {
    expect(await cota(editor)).toEqual({ ativo: true, limite: 2000000, usado: 0, liberado: true })
    expect(await falha(cota(estranho))).toMatch(/Sem acesso/)
  })

  it('só o servidor registra consumo; navegador não forja', async () => {
    expect(await falha(db.como(editor, `SELECT public.ai_usage_log($1, $2, 'assistente', 'x', 0, 0)`, [org, editor]))).toMatch(/permission denied/)
    expect(await falha(db.como(editor, `INSERT INTO public.ai_usage(organization_id, user_id, kind, model) VALUES ($1, $2, 'assistente', 'x')`, [org, editor]))).toMatch(/permission denied/)
    expect(await falha(registrar(estranho, 1, 1))).toMatch(/não pertence/)
    await registrar(editor, 1200, 300, [{ ferramenta: 'criar_tarefa', resumo: 'Tarefa criada' }])
    await registrar(revisor, 500, 0)
    expect((await cota(revisor)).usado).toBe(2000)
  })

  it('cada um vê o próprio uso; admin vê tudo e o resumo por pessoa', async () => {
    expect(await db.como(editor, `SELECT kind FROM public.ai_usage`)).toHaveLength(1)
    expect(await db.como(admin, `SELECT kind FROM public.ai_usage`)).toHaveLength(2)
    expect(await falha(db.como(editor, `SELECT public.ai_usage_summary($1)`, [org]))).toMatch(/Apenas administradores/)
    const r = (await um(db.como<{ r: { usado: number; pessoas: { nome: string; tokens: number; acoes: number }[] } }>(admin, `SELECT public.ai_usage_summary($1) AS r`, [org]))).r
    expect(r.usado).toBe(2000)
    expect(r.pessoas.map((p) => [p.nome, p.tokens, p.acoes])).toEqual([['Elisa', 1500, 1], ['Rui', 500, 0]])
    expect(await falha(db.como(admin, `DELETE FROM public.ai_usage`))).toMatch(/permission denied|não pode/)
  })

  it('limite estourado ou IA desligada bloqueiam; só admin altera', async () => {
    await db.como(editor, `UPDATE public.organizations SET ai_monthly_tokens = 1000 WHERE id = $1`, [org])
    expect((await cota(editor)).limite).toBe(2000000) // RLS: editor não altera
    await db.como(admin, `UPDATE public.organizations SET ai_monthly_tokens = 1000 WHERE id = $1`, [org])
    expect((await cota(editor)).liberado).toBe(false)
    await db.como(admin, `UPDATE public.organizations SET ai_monthly_tokens = 0 WHERE id = $1`, [org])
    expect((await cota(editor)).liberado).toBe(true) // 0 = sem limite
    await db.como(admin, `UPDATE public.organizations SET ai_enabled = false WHERE id = $1`, [org])
    expect(await cota(editor)).toMatchObject({ ativo: false, liberado: false })
  })
})

describe('notify_team', () => {
  it('quem edita avisa membros ativos da agência; revisor e estranhos não', async () => {
    const n = await um(db.como<{ n: number }>(editor, `SELECT public.notify_team($1, $2, 'Reunião às 15h', 'Sala 2', '/agenda') AS n`, [org, [admin, revisor, estranho]]))
    expect(n.n).toBe(2) // estranho ignorado
    const av = await db.como<{ title: string; body: string; link: string }>(revisor, `SELECT title, body, link FROM public.notifications`)
    expect(av).toEqual([{ title: 'Reunião às 15h', body: 'Sala 2\n— Elisa', link: '/agenda' }])
    expect(await falha(db.como(revisor, `SELECT public.notify_team($1, $2, 'x')`, [org, [admin]]))).toMatch(/Sem permissão/)
    expect(await falha(db.como(estranho, `SELECT public.notify_team($1, $2, 'x')`, [org, [admin]]))).toMatch(/Sem permissão/)
    expect(await falha(db.como(editor, `SELECT public.notify_team($1, $2, '  ')`, [org, [admin]]))).toMatch(/título/)
    expect(await falha(db.como(editor, `SELECT public.notify_team($1, $2, 'x', '', 'https://mal.com')`, [org, [admin]]))).toMatch(/Link inválido/)
    expect(await falha(db.como(editor, `SELECT public.notify_team($1, '{}'::uuid[], 'x')`, [org]))).toMatch(/1 a 50/)
  })
})
