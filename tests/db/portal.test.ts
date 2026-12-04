import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, fin: string, ana: string, beto: string, estranho: string
let org: string, outraOrg: string, cliente: string, outroCliente: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]

beforeAll(async () => {
  db = await criarBanco()
  admin = await db.criarUsuario('admin@df.com', 'Davi')
  editor = await db.criarUsuario('editor@df.com', 'Elisa Prado')
  revisor = await db.criarUsuario('rev@df.com', 'Rui')
  fin = await db.criarUsuario('fin@df.com', 'Fernanda')
  estranho = await db.criarUsuario('x@outra.com', 'Xavier')
  org = (await um(db.como<{ id: string }>(admin, `SELECT public.create_workspace('DFTARGET') AS id`))).id
  for (const [e, p] of [['editor@df.com', 'editor'], ['rev@df.com', 'revisor'], ['fin@df.com', 'financeiro']]) await db.como(admin, `SELECT public.invite_member($1, $2, $3)`, [org, e, p])
  outraOrg = (await um(db.admin<{ id: string }>(`INSERT INTO public.organizations(name, owner_id) VALUES ('Outra', $1) RETURNING id`, [estranho]))).id
  await db.admin(`INSERT INTO public.organization_members VALUES ($1, $2, 'admin')`, [outraOrg, estranho])
  cliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Padaria Sol') RETURNING id`, [org]))).id
  outroCliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Loja Lua') RETURNING id`, [org]))).id
  ana = await db.criarUsuario('ana@sol.com', 'Ana')
})

describe('cofre de senhas', () => {
  let id: string
  it('editor guarda; a referência ao segredo não é exposta; revisor e financeiro não veem', async () => {
    id = (await um(db.como<{ id: string }>(editor, `SELECT public.credential_save($1, $2, NULL, 'Instagram', 'https://instagram.com', 'padariasol', 'S3nh@!', '', false) AS id`, [org, cliente]))).id
    expect(await db.como(editor, `SELECT service, username FROM public.client_credentials WHERE id = $1`, [id])).toEqual([{ service: 'Instagram', username: 'padariasol' }])
    expect(await falha(db.como(editor, `SELECT secret_id FROM public.client_credentials`))).toMatch(/permission denied/)
    expect(await db.como(revisor, `SELECT id FROM public.client_credentials WHERE id = $1`, [id])).toHaveLength(0)
    expect(await db.como(fin, `SELECT id FROM public.client_credentials WHERE id = $1`, [id])).toHaveLength(0)
    expect(await falha(db.como(revisor, `SELECT public.credential_reveal($1)`, [id]))).toMatch(/permissão/)
  })
  it('revelar devolve a senha e fica registrado; trocar a senha mantém o mesmo segredo', async () => {
    expect((await um(db.como<{ s: string }>(editor, `SELECT public.credential_reveal($1) AS s`, [id]))).s).toBe('S3nh@!')
    await db.como(editor, `SELECT public.credential_save($1, $2, $3, 'Instagram', '', 'padariasol', 'nova-senha', 'troquei', false)`, [org, cliente, id])
    expect((await um(db.como<{ s: string }>(admin, `SELECT public.credential_reveal($1) AS s`, [id]))).s).toBe('nova-senha')
    // manter a senha: _secret NULL
    await db.como(editor, `SELECT public.credential_save($1, $2, $3, 'Instagram', '', 'padaria.sol', NULL, '', false)`, [org, cliente, id])
    expect((await um(db.como<{ s: string }>(editor, `SELECT public.credential_reveal($1) AS s`, [id]))).s).toBe('nova-senha')
    const log = await db.como<{ action: string; actor_name: string }>(admin, `SELECT action, actor_name FROM public.credential_access_log WHERE credential_id = $1 ORDER BY id`, [id])
    expect(log.map((l) => l.action)).toEqual(['criou', 'revelou', 'alterou', 'revelou', 'alterou', 'revelou'])
    expect(log[1].actor_name).toBe('Elisa Prado')
    expect(await db.como(editor, `SELECT id FROM public.credential_access_log`)).toHaveLength(0) // só admin lê o registro
  })
  it('senha restrita: só o administrador vê; excluir apaga o segredo do cofre', async () => {
    const r = (await um(db.como<{ id: string }>(admin, `SELECT public.credential_save($1, $2, NULL, 'Banco', '', 'financeiro', 'cofre-forte', '', true) AS id`, [org, cliente]))).id
    expect(await falha(db.como(editor, `SELECT public.credential_reveal($1)`, [r]))).toMatch(/permissão/)
    expect(await falha(db.como(editor, `SELECT public.credential_save($1, $2, NULL, 'x', '', '', 'y', '', true)`, [org, cliente]))).toMatch(/permissão/)
    const antes = Number((await um(db.admin<{ n: string }>(`SELECT count(*) n FROM vault.secrets`))).n)
    await db.como(admin, `SELECT public.credential_delete($1)`, [r])
    expect(Number((await um(db.admin<{ n: string }>(`SELECT count(*) n FROM vault.secrets`))).n)).toBe(antes - 1)
    expect(await falha(db.como(estranho, `SELECT public.credential_reveal($1)`, [id]))).toMatch(/permissão/)
  })
})

describe('portal do cliente', () => {
  it('convite: quem já tem conta entra direto; quem não tem, ao entrar; equipe não pode ser cliente', async () => {
    expect((await um(db.como<{ r: string }>(editor, `SELECT public.portal_invite($1, 'ana@sol.com', 'Ana') AS r`, [cliente]))).r).toBe('adicionado')
    expect((await um(db.como<{ r: string }>(editor, `SELECT public.portal_invite($1, 'beto@sol.com', 'Beto') AS r`, [cliente]))).r).toBe('convidado')
    beto = await db.criarUsuario('beto@sol.com', 'Beto')
    expect((await um(db.como<{ n: number }>(beto, `SELECT public.accept_portal_invites() AS n`))).n).toBe(1)
    expect(await falha(db.como(editor, `SELECT public.portal_invite($1, 'rev@df.com')`, [cliente]))).toMatch(/equipe/)
    expect(await falha(db.como(revisor, `SELECT public.portal_invite($1, 'c@sol.com')`, [cliente]))).toMatch(/permissão/)
  })

  it('o cliente não vê nada interno: tabelas da agência continuam fechadas', async () => {
    await db.como(editor, `INSERT INTO public.projects(organization_id, client_id, name, status) VALUES ($1, $2, 'Site novo', 'em_andamento')`, [org, cliente])
    await db.como(editor, `INSERT INTO public.projects(organization_id, client_id, name) VALUES ($1, $2, 'Do outro cliente')`, [org, outroCliente])
    expect(await db.como(ana, `SELECT id FROM public.projects`)).toHaveLength(0)
    expect(await db.como(ana, `SELECT id FROM public.tasks`)).toHaveLength(0)
    expect(await db.como(ana, `SELECT id FROM public.crm_deals`)).toHaveLength(0)
    expect(await db.como(ana, `SELECT id FROM public.finance_entries`)).toHaveLength(0)
    expect(await db.como(ana, `SELECT company FROM public.clients`)).toEqual([{ company: 'Padaria Sol' }])
    expect(await falha(db.como(ana, `SELECT public.dashboard_summary($1)`, [org]))).toMatch(/permissão/)
  })

  it('visão do portal: só os próprios projetos, aprovações e propostas; financeiro só se a agência liberar', async () => {
    const v = (await um(db.como<{ r: { empresa: string; projetos: { nome: string }[]; financeiro: unknown }[] }>(ana, `SELECT public.portal_overview() AS r`))).r
    expect(v).toHaveLength(1)
    expect(v[0].empresa).toBe('Padaria Sol')
    expect(v[0].projetos.map((p) => p.nome)).toEqual(['Site novo'])
    expect(v[0].financeiro).toBeNull()
    await db.como(admin, `UPDATE public.organizations SET portal_show_finance = true WHERE id = $1`, [org])
    expect((await um(db.como<{ r: { financeiro: unknown[] }[] }>(ana, `SELECT public.portal_overview() AS r`))).r[0].financeiro).toEqual([])
    expect((await um(db.como<{ r: unknown[] }>(estranho, `SELECT public.portal_overview() AS r`))).r).toEqual([])
  })

  it('aprova criativo pelo portal; não decide o de outro cliente', async () => {
    const mk = async (cli: string) => {
      const id = (await um(db.como<{ id: string }>(editor, `SELECT public.create_creative($1, $2) AS id`, [org, JSON.stringify({ client_id: cli, name: 'Post' })]))).id
      await db.como(editor, `SELECT public.move_creative($1, 'revisao_interna')`, [id])
      await db.como(revisor, `SELECT public.review_creative_internal($1, 1, 'aprovado')`, [id])
      return id
    }
    const c1 = await mk(cliente), c2 = await mk(outroCliente)
    const v = (await um(db.como<{ r: { aprovacoes: { id: string }[] }[] }>(ana, `SELECT public.portal_overview() AS r`))).r
    expect(v[0].aprovacoes.map((a) => a.id)).toEqual([c1])
    expect(await falha(db.como(ana, `SELECT public.portal_creative_decide($1, 'ajustes', '')`, [c1]))).toMatch(/precisa mudar/)
    await db.como(ana, `SELECT public.portal_creative_decide($1, 'aprovado')`, [c1])
    expect((await um(db.admin<{ status: string }>(`SELECT status FROM public.creatives WHERE id = $1`, [c1]))).status).toBe('aprovado')
    expect((await um(db.admin<{ reviewer_name: string }>(`SELECT reviewer_name FROM public.creative_reviews WHERE creative_id = $1 AND stage = 'cliente'`, [c1]))).reviewer_name).toBe('Ana (portal)')
    expect(await falha(db.como(ana, `SELECT public.portal_creative_decide($1, 'aprovado')`, [c2]))).toMatch(/Sem acesso/)
  })

  it('aceita proposta pelo portal (gera contrato) e responde formulário liberado no portal', async () => {
    const p = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.proposals(organization_id, title, client_id, create_project) VALUES ($1, 'Social', $2, false) RETURNING id`, [org, cliente]))).id
    await db.como(editor, `INSERT INTO public.proposal_items(organization_id, proposal_id, description, unit_price, billing) VALUES ($1, $2, 'Social media', 200000, 'mensal')`, [org, p])
    await db.como(editor, `SELECT public.proposal_send($1)`, [p])
    await db.como(ana, `SELECT public.portal_proposal_accept($1)`, [p])
    expect((await um(db.admin<{ status: string; accepted_name: string }>(`SELECT status, accepted_name FROM public.proposals WHERE id = $1`, [p])))).toEqual({ status: 'aceita', accepted_name: 'Ana (portal)' })
    expect(await db.admin(`SELECT id FROM public.contracts WHERE proposal_id = $1`, [p])).toHaveLength(1)
    const f = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.forms(organization_id, name, fields, portal_visible) VALUES ($1, 'Pedido', $2, true) RETURNING id`, [org, JSON.stringify([{ id: 'o_que', type: 'texto', label: 'O que precisa?', required: true }])]))).id
    await db.como(ana, `SELECT public.portal_form_submit($1, $2, $3)`, [cliente, f, JSON.stringify({ o_que: 'Arte de Natal' })])
    expect((await um(db.admin<{ client_id: string; submitter_name: string }>(`SELECT client_id, submitter_name FROM public.form_submissions WHERE form_id = $1`, [f])))).toEqual({ client_id: cliente, submitter_name: 'Ana' })
    expect(await falha(db.como(ana, `SELECT public.portal_form_submit($1, $2, '{}')`, [outroCliente, f]))).toMatch(/Sem acesso/)
  })

  it('conversa: autor e privacidade da equipe; só os envolvidos veem; prazo de resposta na caixa', async () => {
    await db.como(ana, `INSERT INTO public.portal_messages(organization_id, client_id, body) VALUES ($1, $2, 'Bom dia! Quando sai o site?')`, [org, cliente])
    await db.admin(`UPDATE public.portal_messages SET created_at = now() - interval '30 hours' WHERE client_id = $1`, [cliente])
    const cx = await db.como<{ company: string; nao_lidas: number; atrasada: boolean }>(revisor, `SELECT company, nao_lidas, atrasada FROM public.portal_inbox($1)`, [org])
    expect(cx).toEqual([{ company: 'Padaria Sol', nao_lidas: 1, atrasada: true }])
    const [m] = await db.como<{ author_kind: string; author_name: string }>(editor, `INSERT INTO public.portal_messages(organization_id, client_id, body) VALUES ($1, $2, 'Na sexta!') RETURNING author_kind, author_name`, [org, cliente])
    expect(m).toEqual({ author_kind: 'equipe', author_name: 'DFTARGET' }) // privacidade: só o nome da agência
    await db.como(admin, `UPDATE public.organizations SET portal_show_member_names = true WHERE id = $1`, [org])
    const [m2] = await db.como<{ author_name: string }>(editor, `INSERT INTO public.portal_messages(organization_id, client_id, body) VALUES ($1, $2, 'Confirmado') RETURNING author_name`, [org, cliente])
    expect(m2.author_name).toBe('Elisa · DFTARGET')
    expect((await db.como(ana, `SELECT body FROM public.portal_messages WHERE client_id = $1`, [cliente])).length).toBe(3)
    expect(await falha(db.como(ana, `INSERT INTO public.portal_messages(organization_id, client_id, body) VALUES ($1, $2, 'oi')`, [org, outroCliente]))).toMatch(/Sem acesso|row-level/)
    expect(await db.como(estranho, `SELECT id FROM public.portal_messages`)).toHaveLength(0)
    expect((await db.como<{ atrasada: boolean }>(revisor, `SELECT atrasada FROM public.portal_inbox($1)`, [org]))[0].atrasada).toBe(false) // respondido
  })

  it('arquivos: o cliente lê os do próprio criativo, não os de outro cliente', async () => {
    const meu = `${org}/${crypto.randomUUID()}/arte.png`, alheio = `${org}/${crypto.randomUUID()}/outro.png`
    await db.admin(`INSERT INTO storage.objects(bucket_id, name) VALUES ('criativos', $1), ('criativos', $2)`, [meu, alheio])
    const f = (p: string) => JSON.stringify([{ storage_path: p, name: 'a.png', mime_type: 'image/png', size_bytes: 10 }])
    await db.como(editor, `SELECT public.create_creative($1, $2, '{}', $3)`, [org, JSON.stringify({ client_id: cliente, name: 'Com arquivo' }), f(meu)])
    await db.como(editor, `SELECT public.create_creative($1, $2, '{}', $3)`, [org, JSON.stringify({ client_id: outroCliente, name: 'Alheio' }), f(alheio)])
    expect(await db.como(ana, `SELECT name FROM storage.objects WHERE name IN ($1, $2)`, [meu, alheio])).toEqual([{ name: meu }])
  })

  it('visão 360 para a equipe; financeiro só para quem pode', async () => {
    const e = (await um(db.como<{ r: { projetos: number; portal_usuarios: number; financeiro: unknown; linha_do_tempo: { tipo: string }[] } }>(revisor, `SELECT public.client_overview($1) AS r`, [cliente]))).r
    expect(e).toMatchObject({ projetos: 1, portal_usuarios: 2, financeiro: null })
    expect(e.linha_do_tempo.map((x) => x.tipo)).toEqual(expect.arrayContaining(['projeto', 'aprovacao', 'proposta', 'demanda']))
    const f = (await um(db.como<{ r: { financeiro: { mrr: number } } }>(fin, `SELECT public.client_overview($1) AS r`, [cliente]))).r
    expect(Number(f.financeiro.mrr)).toBe(200000)
    expect(await falha(db.como(ana, `SELECT public.client_overview($1)`, [cliente]))).toMatch(/permissão/)
  })
})
