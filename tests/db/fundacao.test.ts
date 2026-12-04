import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let ana: string // dona da Agência A
let bruno: string // dono da Agência B
let carla: string // convidada (editor) da Agência A
let orgA: string
let orgB: string

beforeAll(async () => {
  db = await criarBanco()
  ana = await db.criarUsuario('ana@a.com', 'Ana')
  bruno = await db.criarUsuario('bruno@b.com', 'Bruno')
  carla = await db.criarUsuario('carla@a.com', 'Carla')
  orgA = (await db.como<{ id: string }>(ana, `SELECT public.create_workspace('Agência A') AS id`))[0].id
  // segunda agência criada direto no banco (cenário multiagência, para testar isolamento)
  orgB = (await db.admin<{ id: string }>(`INSERT INTO public.organizations(name, owner_id) VALUES ('Agência B', $1) RETURNING id`, [bruno]))[0].id
  await db.admin(`INSERT INTO public.organization_members(organization_id, user_id, role) VALUES ($1, $2, 'admin')`, [orgB, bruno])
})

describe('instalação da agência', () => {
  it('depois da primeira agência, uma conta sem convite não consegue criar outra', async () => {
    const intruso = await db.criarUsuario('intruso@x.com')
    const [p] = await db.como<{ ok: boolean }>(intruso, `SELECT public.can_create_workspace() AS ok`)
    expect(p.ok).toBe(false)
    expect(await falha(db.como(intruso, `SELECT public.create_workspace('Pirata')`))).toMatch(/já está configurada/)
    expect(await db.como(intruso, `SELECT id FROM public.organizations`)).toHaveLength(0)
  })
})

describe('cadastro e perfil', () => {
  it('cria o perfil automaticamente com o nome informado no cadastro', async () => {
    const [p] = await db.como<{ display_name: string }>(ana, `SELECT display_name FROM public.profiles WHERE id = $1`, [ana])
    expect(p.display_name).toBe('Ana')
  })

  it('quem cria a agência vira administrador e não pode criar uma segunda', async () => {
    const [m] = await db.como<{ role: string }>(ana, `SELECT role FROM public.organization_members WHERE user_id = $1`, [ana])
    expect(m.role).toBe('admin')
    expect(await falha(db.como(ana, `SELECT public.create_workspace('Outra')`))).toMatch(/já está configurada/)
  })

  it('visitante anônimo não lê nada nem chama as funções', async () => {
    expect(await falha(db.como(null, `SELECT * FROM public.organizations`))).toMatch(/permission denied/)
    expect(await falha(db.como(null, `SELECT public.create_workspace('X')`))).toMatch(/permission denied/)
  })
})

describe('isolamento entre agências (RLS)', () => {
  it('cada um só enxerga a própria agência', async () => {
    const orgsAna = await db.como<{ id: string }>(ana, `SELECT id FROM public.organizations`)
    expect(orgsAna.map((o) => o.id)).toEqual([orgA])
    const orgsBruno = await db.como<{ id: string }>(bruno, `SELECT id FROM public.organizations`)
    expect(orgsBruno.map((o) => o.id)).toEqual([orgB])
  })

  it('não lista a equipe nem o perfil de outra agência', async () => {
    expect(await db.como(bruno, `SELECT * FROM public.organization_team($1)`, [orgA])).toHaveLength(0)
    expect(await db.como(bruno, `SELECT * FROM public.profiles WHERE id = $1`, [ana])).toHaveLength(0)
  })

  it('não convida para a agência dos outros', async () => {
    expect(await falha(db.como(bruno, `SELECT public.invite_member($1, 'x@x.com', 'editor')`, [orgA]))).toMatch(/administradores/)
  })

  it('não altera dados da agência dos outros', async () => {
    const r = await db.como(bruno, `UPDATE public.organizations SET name = 'hack' WHERE id = $1 RETURNING id`, [orgA])
    expect(r).toHaveLength(0)
  })
})

describe('convites e equipe', () => {
  it('adiciona direto quem já tem conta', async () => {
    const [r] = await db.como<{ r: string }>(ana, `SELECT public.invite_member($1, 'CARLA@a.com', 'editor') AS r`, [orgA])
    expect(r.r).toBe('adicionado')
    const equipe = await db.como<{ email: string; role: string }>(ana, `SELECT email, role FROM public.organization_team($1)`, [orgA])
    expect(equipe.find((m) => m.email === 'carla@a.com')?.role).toBe('editor')
  })

  it('convite de quem ainda não tem conta é aceito ao criar a conta', async () => {
    const [r] = await db.como<{ r: string }>(ana, `SELECT public.invite_member($1, 'diego@a.com', 'financeiro') AS r`, [orgA])
    expect(r.r).toBe('convidado')
    const diego = await db.criarUsuario('diego@a.com')
    const [m] = await db.como<{ role: string }>(diego, `SELECT role FROM public.organization_members WHERE user_id = $1`, [diego])
    expect(m.role).toBe('financeiro')
    const [p] = await db.como<{ display_name: string }>(diego, `SELECT display_name FROM public.profiles WHERE id = $1`, [diego])
    expect(p.display_name).toBe('diego')
  })

  it('não-administrador não gerencia a equipe e não vê e-mails dos colegas', async () => {
    expect(await falha(db.como(carla, `SELECT public.invite_member($1, 'z@z.com', 'admin')`, [orgA]))).toMatch(/administradores/)
    expect(await falha(db.como(carla, `SELECT public.update_member($1, $2, 'admin', true)`, [orgA, carla]))).toMatch(/administradores/)
    const equipe = await db.como<{ user_id: string; email: string | null }>(carla, `SELECT user_id, email FROM public.organization_team($1)`, [orgA])
    expect(equipe.find((m) => m.user_id === ana)?.email).toBeNull()
    expect(equipe.find((m) => m.user_id === carla)?.email).toBe('carla@a.com')
  })

  it('a agência nunca fica sem administrador ativo', async () => {
    expect(await falha(db.como(ana, `SELECT public.update_member($1, $2, 'editor', true)`, [orgA, ana]))).toMatch(/pelo menos um administrador/)
    expect(await falha(db.como(ana, `SELECT public.remove_member($1, $2)`, [orgA, ana]))).toMatch(/pelo menos um administrador/)
  })

  it('membro desativado perde o acesso', async () => {
    await db.como(ana, `SELECT public.update_member($1, $2, 'editor', false)`, [orgA, carla])
    expect(await db.como(carla, `SELECT id FROM public.organizations`)).toHaveLength(0)
    await db.como(ana, `SELECT public.update_member($1, $2, 'editor', true)`, [orgA, carla])
    expect(await db.como(carla, `SELECT id FROM public.organizations`)).toHaveLength(1)
  })

  it('convite para conta existente é aceito no login', async () => {
    await db.como(bruno, `SELECT public.invite_member($1, 'carla@a.com', 'revisor')`, [orgB])
    // carla já tinha conta, então foi adicionada direto; testa o caminho do login com convite pendente
    const eva = await db.criarUsuario('eva@x.com')
    await db.admin(`INSERT INTO public.organization_invites(organization_id, email, role, invited_by) VALUES ($1, 'eva@x.com', 'revisor', $2)`, [orgB, bruno])
    const [r] = await db.como<{ n: number }>(eva, `SELECT public.accept_pending_invites() AS n`)
    expect(r.n).toBe(1)
    expect(await db.como(eva, `SELECT id FROM public.organizations`)).toHaveLength(1)
  })

  it('cancela convite pendente', async () => {
    await db.como(ana, `SELECT public.invite_member($1, 'fabio@a.com', 'editor')`, [orgA])
    const [c] = await db.como<{ id: string }>(ana, `SELECT id FROM public.organization_invites WHERE email = 'fabio@a.com'`)
    await db.como(ana, `SELECT public.cancel_invite($1)`, [c.id])
    const fabio = await db.criarUsuario('fabio@a.com')
    expect(await db.como(fabio, `SELECT id FROM public.organizations`)).toHaveLength(0)
  })

  it('registra auditoria das ações da equipe', async () => {
    const logs = await db.como<{ action: string }>(ana, `SELECT action FROM public.audit_logs WHERE organization_id = $1`, [orgA])
    expect(logs.map((l) => l.action)).toEqual(expect.arrayContaining(['created', 'added', 'updated', 'cancelled']))
    expect(await falha(db.como(ana, `INSERT INTO public.audit_logs(organization_id, entity, entity_id, action) VALUES ($1,'x','x','x')`, [orgA]))).toMatch(/permission denied/)
  })
})

describe('perfil e dados da agência', () => {
  it('cada um edita só o próprio perfil', async () => {
    await db.como(carla, `UPDATE public.profiles SET display_name = 'Carla Souza', job_title = 'Designer' WHERE id = $1`, [carla])
    const r = await db.como(carla, `UPDATE public.profiles SET display_name = 'x' WHERE id = $1 RETURNING id`, [ana])
    expect(r).toHaveLength(0)
  })

  it('somente administrador altera os dados da agência; editor não', async () => {
    await db.como(ana, `UPDATE public.organizations SET monthly_revenue_goal = 22000000 WHERE id = $1`, [orgA])
    const r = await db.como(carla, `UPDATE public.organizations SET name = 'x' WHERE id = $1 RETURNING id`, [orgA])
    expect(r).toHaveLength(0)
    expect(await falha(db.como(ana, `UPDATE public.organizations SET owner_id = $2 WHERE id = $1`, [orgA, carla]))).toMatch(/permission denied/)
  })

  it('administrador geral do sistema acessa todas as agências', async () => {
    const root = await db.criarUsuario('root@sistema.com')
    await db.admin(`INSERT INTO public.system_admins(user_id) VALUES ($1)`, [root])
    expect(await db.como(root, `SELECT id FROM public.organizations`)).toHaveLength(2)
    // administrador geral pode abrir nova agência (uma por conta)
    const [n] = await db.como<{ id: string }>(root, `SELECT public.create_workspace('Agência C') AS id`)
    expect(n.id).toBeTruthy()
  })
})
