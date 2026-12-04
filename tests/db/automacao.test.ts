import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, estranho: string
let org: string, outraOrg: string, projeto: string, geral: string, etiqueta: string, modelo: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
const regra = (uid: string, nome: string, gatilho: string, config: Record<string, unknown>, acoes: Record<string, unknown>[]) =>
  db.como<{ id: string }>(uid, `INSERT INTO public.automation_rules(organization_id, name, trigger_type, trigger_config, actions) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [org, nome, gatilho, JSON.stringify(config), JSON.stringify(acoes)])
const tarefa = async (titulo: string, extra: Record<string, unknown> = {}) => {
  const c = { organization_id: org, project_id: projeto, title: titulo, ...extra }
  const k = Object.keys(c)
  return (await um(db.como<{ id: string }>(editor, `INSERT INTO public.tasks(${k.join(',')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(c)))).id
}
const notifs = (uid: string) => db.como<{ title: string; body: string }>(uid, `SELECT title, body FROM public.notifications ORDER BY created_at`)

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
  projeto = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.projects(organization_id, name, manager_id) VALUES ($1, 'Site', $2) RETURNING id`, [org, admin]))).id
  geral = (await um(db.admin<{ id: string }>(`SELECT id FROM public.chat_channels WHERE organization_id = $1 AND name = 'geral'`, [org]))).id
  etiqueta = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.task_labels(organization_id, name) VALUES ($1, 'Revisar') RETURNING id`, [org]))).id
  modelo = (await um(db.como<{ id: string }>(editor, `SELECT public.save_service_template($1, $2, '[]', $3) AS id`, [org, JSON.stringify({ name: 'Onboarding', kind: 'outro' }),
    JSON.stringify([{ title: 'Reunião de kickoff', offset_days: 0, duration_days: 1 }])]))).id
})

describe('regras', () => {
  it('só admin cria; referências precisam ser da agência; ação desconhecida é recusada', async () => {
    expect(await falha(regra(editor, 'x', 'tarefa_criada', {}, [{ tipo: 'notificar', user_ids: ['responsavel'] }]))).toMatch(/row-level security/)
    expect(await falha(regra(admin, 'x', 'tarefa_criada', {}, [{ tipo: 'apagar_tudo' }]))).toMatch(/Ação desconhecida/)
    expect(await falha(regra(admin, 'x', 'tarefa_criada', {}, [{ tipo: 'notificar', user_ids: [estranho] }]))).toMatch(/não é desta agência/)
    expect(await falha(regra(admin, 'x', 'tarefa_etapa', {}, [{ tipo: 'mover_etapa', etapa: 'voando' }]))).toMatch(/Etapa inválida/)
    expect(await db.como(revisor, `SELECT id FROM public.automation_rules`)).toHaveLength(0) // ainda nenhuma
  })

  it('tarefa em revisão → notifica o gerente do projeto, etiqueta e avisa no canal', async () => {
    await regra(admin, 'Revisão avisa gerente', 'tarefa_etapa', { etapa: 'em_revisao' }, [
      { tipo: 'notificar', user_ids: ['gerente'], titulo: 'Para revisar: {{titulo}}', mensagem: 'Projeto {{projeto}}' },
      { tipo: 'etiquetar', label_id: etiqueta },
      { tipo: 'mensagem_canal', channel_id: geral, mensagem: '{{titulo}} foi para revisão' },
    ])
    const t = await tarefa('Layout da home', { owner_id: revisor })
    await db.como(revisor, `UPDATE public.tasks SET stage = 'em_andamento' WHERE id = $1`, [t])
    expect(await notifs(admin)).toHaveLength(0) // etapa diferente: não dispara
    await db.como(revisor, `UPDATE public.tasks SET stage = 'em_revisao' WHERE id = $1`, [t])
    expect(await notifs(admin)).toEqual([{ title: 'Para revisar: Layout da home', body: 'Projeto Site' }])
    expect(await db.admin(`SELECT 1 FROM public.task_label_links WHERE task_id = $1 AND label_id = $2`, [t, etiqueta])).toHaveLength(1)
    expect((await um(db.admin<{ body: string }>(`SELECT body FROM public.chat_messages WHERE channel_id = $1 ORDER BY created_at DESC LIMIT 1`, [geral]))).body).toBe('⚙️ Layout da home foi para revisão')
    expect(await notifs(revisor)).toHaveLength(0) // cada um vê só as suas
  })

  it('tarefa concluída → cria a próxima tarefa com prazo e checklist, para o mesmo responsável', async () => {
    await regra(admin, 'Depois do layout, aprovação', 'tarefa_etapa', { etapa: 'concluida', project_id: projeto }, [
      { tipo: 'criar_tarefa', titulo: 'Aprovar com o cliente: {{titulo}}', owner_id: 'responsavel', project_id: 'mesmo', prazo_dias: 2, checklist: ['Enviar link', 'Cobrar retorno'] },
    ])
    const t = await tarefa('Banner', { owner_id: revisor })
    await db.como(editor, `UPDATE public.tasks SET stage = 'concluida' WHERE id = $1`, [t])
    const nova = await um(db.admin<{ id: string; owner_id: string; project_id: string; dias: number; itens: number }>(
      `SELECT id, owner_id, project_id, due_date - public.sp_today() AS dias, (SELECT count(*)::int FROM public.task_checklist_items i WHERE i.task_id = tasks.id) AS itens FROM public.tasks WHERE title = 'Aprovar com o cliente: Banner'`))
    expect(nova).toMatchObject({ owner_id: revisor, project_id: projeto, dias: 2, itens: 2 })
  })

  it('regras em ciclo param sozinhas (profundidade máxima)', async () => {
    await regra(admin, 'Ciclo A', 'tarefa_criada', { project_id: projeto }, [{ tipo: 'criar_tarefa', titulo: 'filha de {{titulo}}', project_id: 'mesmo' }])
    await tarefa('Raiz')
    const n = Number((await um(db.admin<{ n: string }>(`SELECT count(*) n FROM public.tasks WHERE title LIKE 'filha de%Raiz'`))).n)
    expect(n).toBeGreaterThan(0)
    expect(n).toBeLessThanOrEqual(3)
    await db.admin(`UPDATE public.automation_rules SET active = false WHERE name = 'Ciclo A'`)
  })

  it('erro numa regra não quebra a operação: fica registrado como falha', async () => {
    // força um erro na execução: a etiqueta usada pela regra é apagada depois de salva
    const temp = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.task_labels(organization_id, name) VALUES ($1, 'Temporária') RETURNING id`, [org]))).id
    const r = (await um(regra(admin, 'Quebrada', 'tarefa_criada', { project_id: projeto }, [{ tipo: 'etiquetar', label_id: temp }]))).id
    await db.como(editor, `DELETE FROM public.task_labels WHERE id = $1`, [temp])
    const t = await tarefa('Continua existindo')
    expect(t).toBeTruthy()
    const run = await um(db.admin<{ ok: boolean; message: string }>(`SELECT ok, message FROM public.automation_runs WHERE rule_id = $1`, [r]))
    expect(run.ok).toBe(false)
    expect(run.message).toMatch(/foreign key/)
    await db.admin(`UPDATE public.automation_rules SET active = false WHERE id = $1`, [r])
  })

  it('venda ganha → cria o projeto do cliente com o modelo de onboarding', async () => {
    await regra(admin, 'Venda ganha vira onboarding', 'negocio_etapa', { etapa: 'ganho' }, [{ tipo: 'criar_projeto', nome: 'Onboarding — {{cliente}}', template_id: modelo }])
    const d = (await um(db.como<{ id: string }>(editor, `SELECT public.create_deal($1, $2) AS id`, [org, JSON.stringify({ title: 'Social', company: 'Café Lua' })]))).id
    await db.como(editor, `UPDATE public.crm_deals SET stage = 'ganho' WHERE id = $1`, [d])
    const p = await um(db.admin<{ id: string; client_id: string }>(`SELECT id, client_id FROM public.projects WHERE name = 'Onboarding — Café Lua'`))
    expect(p.client_id).toBeTruthy()
    expect(await db.admin(`SELECT id FROM public.tasks WHERE project_id = $1 AND title = 'Reunião de kickoff'`, [p.id])).toHaveLength(1)
  })

  it('tarefa atrasada (diário): avisa o responsável uma vez por dia', async () => {
    await regra(admin, 'Atraso avisa', 'tarefa_atrasada', {}, [{ tipo: 'notificar', user_ids: ['responsavel'], titulo: 'Atrasada: {{titulo}}' }])
    await tarefa('Relatório mensal', { owner_id: revisor, due_date: '2026-01-10' })
    expect((await um(db.como<{ n: number }>(revisor, `SELECT public.run_daily_automations($1) AS n`, [org]))).n).toBeGreaterThanOrEqual(1)
    expect((await um(db.como<{ n: number }>(revisor, `SELECT public.run_daily_automations($1) AS n`, [org]))).n).toBe(0) // não repete no dia
    expect((await notifs(revisor)).map((n) => n.title)).toContain('Atrasada: Relatório mensal')
    expect(await falha(db.como(estranho, `SELECT public.run_daily_automations($1)`, [org]))).toMatch(/permissão/)
  })

  it('notificações: marcar como lidas só as próprias; histórico de execuções só para admin', async () => {
    await db.como(revisor, `SELECT public.notifications_mark_read()`)
    expect(await db.como(revisor, `SELECT id FROM public.notifications WHERE read_at IS NULL`)).toHaveLength(0)
    expect((await db.como(admin, `SELECT id FROM public.notifications WHERE read_at IS NULL`)).length).toBeGreaterThan(0)
    expect((await db.como(admin, `SELECT id FROM public.automation_runs`)).length).toBeGreaterThan(0)
    expect(await db.como(editor, `SELECT id FROM public.automation_runs`)).toHaveLength(0)
  })
})
