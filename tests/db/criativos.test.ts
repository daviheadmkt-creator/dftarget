import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, editor: string, revisor: string, estranho: string
let org: string, outraOrg: string, cliente: string, outroCliente: string, aprovador: string, aprovadorOutro: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
const arquivo = async (dono: string, nome = 'peca.png') => {
  const caminho = `${dono}/${crypto.randomUUID()}/${nome}`
  await db.admin(`INSERT INTO storage.objects(bucket_id, name) VALUES ('criativos', $1)`, [caminho])
  return { storage_path: caminho, name: nome, mime_type: 'image/png', size_bytes: 1000 }
}
const criar = (uid: string, dados: Record<string, unknown> = {}, files: unknown[] = []) =>
  db.como<{ id: string }>(uid, `SELECT public.create_creative($1, $2, $3, $4) AS id`, [
    org, JSON.stringify({ client_id: cliente, name: 'Post Black Friday', format: 'imagem', platform: 'instagram', ...dados }),
    JSON.stringify({ caption: 'Legenda v1' }), JSON.stringify(files),
  ])
const status = async (id: string) => (await um(db.admin<{ status: string }>(`SELECT status FROM public.creatives WHERE id = $1`, [id]))).status
const mover = (uid: string, id: string, s: string, url: string | null = null) => db.como(uid, `SELECT public.move_creative($1, $2, $3)`, [id, s, url])
const revisar = (uid: string, id: string, v: number, d: string, c = '') => db.como(uid, `SELECT public.review_creative_internal($1, $2, $3, $4)`, [id, v, d, c])
const enviar = async (id: string, ap = aprovador) =>
  (await um(db.como<{ r: { id: string; token: string } }>(editor, `SELECT public.create_review_link($1, $2, 7) AS r`, [ap, [id]]))).r
const abrir = async (token: string) => (await um(db.como<{ r: Pacote | null }>(null, `SELECT public.review_open($1) AS r`, [token]))).r
const historico = async (id: string) => (await db.admin<{ text: string; actor_name: string }>(`SELECT text, actor_name FROM public.creative_history WHERE creative_id = $1 ORDER BY id`, [id]))
type Pacote = { cliente: string; aprovador: string; itens: { creative_id: string; situacao: string; arquivos: { id: string }[]; comentarios: { texto: string; cliente: boolean }[]; versao: { numero: number } }[] }

/** criativo pronto para o cliente (v1 aprovada internamente) */
async function prontoParaCliente(dados: Record<string, unknown> = {}) {
  const id = (await um(criar(editor, dados, [await arquivo(org)]))).id
  await mover(editor, id, 'revisao_interna')
  await revisar(revisor, id, 1, 'aprovado')
  return id
}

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
  outroCliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Loja Lua') RETURNING id`, [org]))).id
  aprovador = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.creative_approvers(organization_id, client_id, name, email) VALUES ($1, $2, 'Ana (marketing)', 'ana@sol.com') RETURNING id`, [org, cliente]))).id
  aprovadorOutro = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.creative_approvers(organization_id, client_id, name) VALUES ($1, $2, 'Beto') RETURNING id`, [org, outroCliente]))).id
})

describe('arquivos privados', () => {
  it('editor envia na pasta da agência; revisor e outras agências não', async () => {
    const ins = (uid: string, dono: string) => db.como(uid, `INSERT INTO storage.objects(bucket_id, name) VALUES ('criativos', $1)`, [`${dono}/${crypto.randomUUID()}/a.png`])
    await ins(editor, org)
    expect(await falha(ins(revisor, org))).toMatch(/row-level security/)
    expect(await falha(ins(editor, outraOrg))).toMatch(/row-level security/)
    expect(await falha(ins(editor, 'nao-e-uuid'))).toMatch(/row-level security/)
  })

  it('só membros leem os arquivos da agência', async () => {
    const a = await arquivo(org)
    expect(await db.como(revisor, `SELECT name FROM storage.objects WHERE name = $1`, [a.storage_path])).toHaveLength(1)
    expect(await db.como(estranho, `SELECT name FROM storage.objects WHERE name = $1`, [a.storage_path])).toHaveLength(0)
    expect(await db.como(null, `SELECT name FROM storage.objects WHERE name = $1`, [a.storage_path]).catch(() => [])).toHaveLength(0)
  })
})

describe('criação e versões', () => {
  let id: string
  it('editor cria com a versão 1 e os arquivos; revisor e outra agência não', async () => {
    id = (await um(criar(editor, { owner_id: editor }, [await arquivo(org), await arquivo(org, 'b.png')]))).id
    const c = await um(db.como<{ status: string; current_version: number; created_by: string }>(revisor, `SELECT status, current_version, created_by FROM public.creatives WHERE id = $1`, [id]))
    expect(c).toEqual({ status: 'briefing', current_version: 1, created_by: editor })
    expect(await db.como(revisor, `SELECT f.name FROM public.creative_files f WHERE f.creative_id = $1 ORDER BY position`, [id])).toEqual([{ name: 'peca.png' }, { name: 'b.png' }])
    expect(await falha(criar(revisor))).toMatch(/permissão/)
    expect(await falha(db.como(estranho, `SELECT public.create_creative($1, $2)`, [org, JSON.stringify({ client_id: cliente, name: 'x' })]))).toMatch(/permissão/)
    expect(await db.como(estranho, `SELECT id FROM public.creatives WHERE id = $1`, [id])).toHaveLength(0)
  })

  it('arquivo precisa existir no armazenamento e ser da agência', async () => {
    expect(await falha(criar(editor, {}, [await arquivo(outraOrg)]))).toMatch(/armazenamento da agência/)
    expect(await falha(criar(editor, {}, [{ storage_path: `${org}/nao/existe.png`, name: 'x', mime_type: 'image/png', size_bytes: 1 }]))).toMatch(/armazenamento/)
    expect(await falha(criar(editor, {}, [{ ...(await arquivo(org)), mime_type: 'application/x-msdownload' }]))).toMatch(/check/)
    expect(await falha(criar(editor, { client_id: outroCliente, owner_id: estranho }))).toMatch(/membro da equipe/)
  })

  it('etapa não muda por UPDATE direto; transições inválidas são barradas', async () => {
    expect(await falha(db.como(editor, `UPDATE public.creatives SET status = 'aprovado' WHERE id = $1`, [id]))).toMatch(/permission denied/)
    expect(await falha(mover(editor, id, 'aprovado'))).toMatch(/Não é possível/)
    expect(await falha(mover(revisor, id, 'criacao'))).toMatch(/permissão/)
    await mover(editor, id, 'revisao_interna')
    expect(await status(id)).toBe('revisao_interna')
  })

  it('versões e arquivos são imutáveis', async () => {
    expect(await falha(db.como(editor, `UPDATE public.creative_versions SET caption = 'x' WHERE creative_id = $1`, [id]))).toMatch(/permission denied/)
    expect(await falha(db.admin(`UPDATE public.creative_versions SET caption = 'x' WHERE creative_id = $1`, [id]))).toMatch(/não pode ser alterado/)
    expect(await falha(db.como(editor, `DELETE FROM public.creative_files WHERE creative_id = $1`, [id]))).toMatch(/permission denied/)
  })

  it('nova versão: confere a versão esperada, copia os arquivos e volta para a revisão interna', async () => {
    expect(await falha(db.como(editor, `SELECT public.new_creative_version($1, 7, '{}')`, [id]))).toMatch(/Recarregue/)
    const n = await um(db.como<{ n: number }>(editor, `SELECT public.new_creative_version($1, 1, $2, $3, true) AS n`, [id, JSON.stringify({ caption: 'Legenda v2', change_note: 'Logo maior' }), JSON.stringify([await arquivo(org, 'c.png')])]))
    expect(n.n).toBe(2)
    const arqs = await db.como<{ name: string; position: number }>(editor,
      `SELECT f.name, f.position FROM public.creative_files f JOIN public.creative_versions v ON v.id = f.version_id WHERE v.creative_id = $1 AND v.number = 2 ORDER BY position`, [id])
    expect(arqs.map((a) => a.name)).toEqual(['peca.png', 'b.png', 'c.png'])
    expect(await status(id)).toBe('revisao_interna')
    expect((await historico(id)).some((h) => h.text === 'Versão 2 criada: Logo maior')).toBe(true)
    // sem manter arquivos
    await db.como(editor, `SELECT public.new_creative_version($1, 2, '{}', '[]', false)`, [id])
    expect(await db.como(editor, `SELECT f.id FROM public.creative_files f JOIN public.creative_versions v ON v.id = f.version_id WHERE v.creative_id = $1 AND v.number = 3`, [id])).toHaveLength(0)
  })
})

describe('revisão interna', () => {
  it('só admin/revisor; ajustes exigem explicação; vale só para a versão atual', async () => {
    const id = (await um(criar(editor))).id
    await mover(editor, id, 'revisao_interna')
    expect(await falha(revisar(editor, id, 1, 'aprovado'))).toMatch(/revisores/)
    expect(await falha(revisar(revisor, id, 1, 'ajustes'))).toMatch(/Explique/)
    expect(await falha(revisar(revisor, id, 2, 'aprovado'))).toMatch(/mais nova/)
    await revisar(revisor, id, 1, 'ajustes', 'Trocar a foto')
    expect(await status(id)).toBe('ajustes')
    expect(await falha(revisar(revisor, id, 1, 'aprovado'))).toMatch(/não está em revisão/)
    const h = await historico(id)
    expect(h.at(-2)).toEqual({ text: 'Revisão interna (v1): Pediu ajustes — Trocar a foto', actor_name: 'Rui' })
  })

  it('aprovado vai para o cliente; sem aprovação do cliente vai direto a aprovado', async () => {
    const a = await prontoParaCliente()
    expect(await status(a)).toBe('aguardando_cliente')
    const b = await prontoParaCliente({ client_approval: false })
    expect(await status(b)).toBe('aprovado')
  })
})

describe('link do cliente', () => {
  let id: string, token: string, linkId: string
  it('só envia o que passou pela revisão interna, do mesmo cliente do aprovador', async () => {
    const rascunho = (await um(criar(editor))).id
    expect(await falha(enviar(rascunho))).toMatch(/revisão interna/)
    id = await prontoParaCliente()
    expect(await falha(enviar(id, aprovadorOutro))).toMatch(/cliente deste aprovador/)
    expect(await falha(db.como(revisor, `SELECT public.create_review_link($1, $2, 7)`, [aprovador, [id]]))).toMatch(/permissão/)
    expect(await falha(db.como(editor, `SELECT public.create_review_link($1, $2, 90)`, [aprovador, [id]]))).toMatch(/1 a 60 dias/)
    const r = await enviar(id)
    token = r.token
    linkId = r.id
    expect(token).toMatch(/^[a-f0-9]{64}$/)
  })

  it('o hash do token não pode ser lido pela equipe', async () => {
    expect(await falha(db.como(editor, `SELECT token_hash FROM public.creative_links`))).toMatch(/permission denied/)
    expect(await db.como(editor, `SELECT id FROM public.creative_links WHERE id = $1`, [linkId])).toHaveLength(1)
  })

  it('sem login, o cliente abre o pacote com o token; token errado não abre nada', async () => {
    expect(await abrir('a'.repeat(64))).toBeNull()
    expect(await abrir('nao-e-token')).toBeNull()
    const p = (await abrir(token))!
    expect(p.cliente).toBe('Padaria Sol')
    expect(p.aprovador).toBe('Ana (marketing)')
    expect(p.itens).toHaveLength(1)
    expect(p.itens[0]).toMatchObject({ creative_id: id, situacao: 'pendente', versao: { numero: 1 } })
    expect(p.itens[0].arquivos).toHaveLength(1)
    await abrir(token)
    const l = await um(db.admin<{ views: number; first_viewed_at: string }>(`SELECT views, first_viewed_at FROM public.creative_links WHERE id = $1`, [linkId]))
    expect(l.views).toBe(2)
    expect((await historico(id)).filter((h) => h.text === 'Cliente abriu o link de aprovação')).toHaveLength(1)
  })

  it('anônimo não lê as tabelas diretamente', async () => {
    expect(await falha(db.como(null, `SELECT id FROM public.creatives`))).toMatch(/permission denied/)
    expect(await falha(db.como(null, `SELECT public.create_review_link($1, $2, 7)`, [aprovador, [id]]))).toMatch(/permission denied/)
  })

  it('comentários: cliente comenta pelo link; comentário interno da equipe não aparece para ele', async () => {
    await db.como(null, `SELECT public.review_comment($1, $2, 'Pode aumentar o logo?')`, [token, id])
    const v = (await um(db.admin<{ id: string }>(`SELECT id FROM public.creative_versions WHERE creative_id = $1 AND number = 1`, [id]))).id
    await db.como(editor, `INSERT INTO public.creative_comments(organization_id, creative_id, version_id, body) VALUES ($1, $2, $3, 'nota interna')`, [org, id, v])
    await db.como(editor, `INSERT INTO public.creative_comments(organization_id, creative_id, version_id, body, internal) VALUES ($1, $2, $3, 'Claro, ajustamos!', false)`, [org, id, v])
    const p = (await abrir(token))!
    expect(p.itens[0].comentarios.map((c) => [c.texto, c.cliente])).toEqual([['Pode aumentar o logo?', true], ['Claro, ajustamos!', false]])
    const [c] = await db.admin<{ author_name: string; author_id: string | null }>(`SELECT author_name, author_id FROM public.creative_comments WHERE body = 'Pode aumentar o logo?'`)
    expect(c).toEqual({ author_name: 'Ana (marketing)', author_id: null })
    // falsificar autor: a equipe não consegue gravar como cliente
    expect(await falha(db.como(editor, `INSERT INTO public.creative_comments(organization_id, creative_id, version_id, body, approver_id) VALUES ($1, $2, $3, 'x', $4)`, [org, id, v, aprovador]))).toMatch(/permission denied/)
  })

  it('resolver comentário: editor sim, revisor não', async () => {
    const [c] = await db.admin<{ id: string }>(`SELECT id FROM public.creative_comments WHERE body = 'Pode aumentar o logo?'`)
    expect(await db.como(revisor, `UPDATE public.creative_comments SET resolved = true WHERE id = $1 RETURNING id`, [c.id])).toHaveLength(0)
    const [r] = await db.como<{ resolved_at: string | null; resolved_by: string }>(editor, `UPDATE public.creative_comments SET resolved = true WHERE id = $1 RETURNING resolved_at, resolved_by`, [c.id])
    expect(r.resolved_at).toBeTruthy()
    expect(r.resolved_by).toBe(editor)
  })

  it('arquivos liberados só para token válido', async () => {
    // só a função do servidor (chave de serviço) lê os caminhos; o navegador recebe URLs assinadas
    expect(await falha(db.como(null, `SELECT * FROM public.review_file_paths($1)`, [token]))).toMatch(/permission denied/)
    const servico = (t: string) => db.pg.transaction(async (tx) => { await tx.exec('SET LOCAL ROLE service_role'); return (await tx.query(`SELECT * FROM public.review_file_paths($1)`, [t])).rows })
    expect(await servico(token)).toHaveLength(1)
    expect(await servico('b'.repeat(64))).toHaveLength(0)
  })

  it('decisão do cliente: ajustes exigem explicação; aprovação muda a etapa e vale uma vez só', async () => {
    expect(await falha(db.como(null, `SELECT public.review_decide($1, $2, 'ajustes', '')`, [token, id]))).toMatch(/Conte o que precisa mudar/)
    expect(await falha(db.como(null, `SELECT public.review_decide($1, $2, 'aprovado')`, ['c'.repeat(64), id]))).toMatch(/inválido/)
    await db.como(null, `SELECT public.review_decide($1, $2, 'aprovado')`, [token, id])
    expect(await status(id)).toBe('aprovado')
    expect(await falha(db.como(null, `SELECT public.review_decide($1, $2, 'reprovado', 'mudei de ideia')`, [token, id]))).toMatch(/não está mais aguardando/)
    expect((await abrir(token))!.itens[0].situacao).toBe('aprovado')
    const h = await historico(id)
    expect(h.some((x) => x.text === 'Cliente (v1): Aprovado' && x.actor_name === 'Ana (marketing)')).toBe(true)
  })

  it('material de outro link não pode ser decidido com este token', async () => {
    const outro = await prontoParaCliente()
    expect(await falha(db.como(null, `SELECT public.review_decide($1, $2, 'aprovado')`, [token, outro]))).toMatch(/não faz parte/)
  })

  it('nova versão substitui a do link; o cliente não decide sobre versão velha', async () => {
    const c2 = await prontoParaCliente()
    const t2 = (await enviar(c2)).token
    await db.como(null, `SELECT public.review_decide($1, $2, 'ajustes', 'Mudar a cor')`, [t2, c2])
    expect(await status(c2)).toBe('ajustes')
    await db.como(editor, `SELECT public.new_creative_version($1, 1, '{}')`, [c2])
    const p = (await abrir(t2))!
    expect(p.itens[0].situacao).toBe('ajustes') // a decisão sobre a v1 continua registrada
    await revisar(revisor, c2, 2, 'aprovado')
    expect(await status(c2)).toBe('aguardando_cliente')
    // link antigo aponta a v1: não decide a v2
    const c3 = await prontoParaCliente()
    const t3 = (await enviar(c3)).token
    await db.como(editor, `SELECT public.new_creative_version($1, 1, '{}')`, [c3])
    expect((await abrir(t3))!.itens[0].situacao).toBe('substituido')
    expect(await falha(db.como(null, `SELECT public.review_decide($1, $2, 'aprovado')`, [t3, c3]))).toMatch(/não está mais aguardando/)
  })

  it('link revogado, expirado ou com aprovador desativado não abre', async () => {
    const a = await prontoParaCliente(); const ra = await enviar(a)
    await db.como(editor, `SELECT public.revoke_review_link($1)`, [ra.id])
    expect(await abrir(ra.token)).toBeNull()
    const b = await prontoParaCliente(); const rb = await enviar(b)
    await db.admin(`UPDATE public.creative_links SET expires_at = now() - interval '1 minute' WHERE id = $1`, [rb.id])
    expect(await abrir(rb.token)).toBeNull()
    const c = await prontoParaCliente(); const rc = await enviar(c)
    await db.como(editor, `UPDATE public.creative_approvers SET active = false WHERE id = $1`, [aprovador])
    expect(await abrir(rc.token)).toBeNull()
    expect(await falha(enviar(c))).toMatch(/desativado/)
    await db.como(editor, `UPDATE public.creative_approvers SET active = true WHERE id = $1`, [aprovador])
    expect(await falha(db.como(editor, `DELETE FROM public.creative_approvers WHERE id = $1`, [aprovador]))).toMatch(/foreign key/)
  })
})

describe('agendar, publicar e excluir', () => {
  it('agendar exige data; publicar exige o link real; publicado não recebe versão', async () => {
    const id = await prontoParaCliente({ client_approval: false })
    expect(await falha(mover(editor, id, 'agendado'))).toMatch(/data de publicação/)
    await db.como(editor, `UPDATE public.creatives SET publish_at = now() + interval '2 days' WHERE id = $1`, [id])
    await mover(editor, id, 'agendado')
    expect(await falha(mover(editor, id, 'publicado', 'instagram.com/p/1'))).toMatch(/endereço/)
    await mover(editor, id, 'publicado', 'https://instagram.com/p/abc')
    const c = await um(db.admin<{ status: string; published_url: string; published_at: string }>(`SELECT status, published_url, published_at FROM public.creatives WHERE id = $1`, [id]))
    expect(c.status).toBe('publicado')
    expect(c.published_at).toBeTruthy()
    expect(await falha(db.como(editor, `SELECT public.new_creative_version($1, 1, '{}')`, [id]))).toMatch(/publicado/)
  })

  it('só admin exclui, e não o que já foi ao cliente', async () => {
    const rascunho = (await um(criar(editor))).id
    expect(await db.como(editor, `DELETE FROM public.creatives WHERE id = $1 RETURNING id`, [rascunho])).toHaveLength(0)
    expect(await db.como(admin, `DELETE FROM public.creatives WHERE id = $1 RETURNING id`, [rascunho])).toHaveLength(1)
    const enviado = await prontoParaCliente()
    await enviar(enviado)
    expect(await falha(db.como(admin, `DELETE FROM public.creatives WHERE id = $1`, [enviado]))).toMatch(/já foi enviado/)
  })
})
