import { beforeAll, describe, expect, it } from 'vitest'
import { createHash, createHmac } from 'node:crypto'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, fin: string, editor: string, revisor: string, convidado: string, estranho: string
let org: string, outraOrg: string, cliente: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
/** chamada como o servidor (chave de serviço) */
const servico = <T,>(sql: string, params: unknown[] = []) =>
  db.pg.transaction(async (tx) => {
    await tx.exec(`SET LOCAL ROLE service_role`)
    return (await tx.query<T>(sql, params)).rows
  })
/** como a página pública (anônimo), com cabeçalhos da requisição como o PostgREST passa */
const anonimo = <T,>(sql: string, params: unknown[] = []) =>
  db.pg.transaction(async (tx) => {
    await tx.query(`SELECT set_config('request.headers', $1, true)`, [JSON.stringify({ 'x-forwarded-for': '200.1.2.3', 'user-agent': 'Teste/1.0' })])
    await tx.exec(`SET LOCAL ROLE anon`)
    return (await tx.query<T>(sql, params)).rows
  })
const lancar = async (campos: Record<string, unknown>) =>
  (await um(db.como<{ ids: string[] }>(fin, `SELECT public.create_entries($1, $2, 1) AS ids`, [org, JSON.stringify({ kind: 'receita', description: 'Mensalidade', category: 'Honorários', amount: 150000, due_date: hojeSP(), ...campos })]))).ids[0]

beforeAll(async () => {
  db = await criarBanco()
  admin = await db.criarUsuario('admin@df.com', 'Davi')
  fin = await db.criarUsuario('fin@df.com', 'Fernanda')
  editor = await db.criarUsuario('editor@df.com', 'Elisa')
  revisor = await db.criarUsuario('rev@df.com', 'Rui')
  convidado = await db.criarUsuario('free@df.com', 'Fábio')
  estranho = await db.criarUsuario('x@outra.com', 'Xavier')
  org = (await um(db.como<{ id: string }>(admin, `SELECT public.create_workspace('DFTARGET') AS id`))).id
  for (const [e, p] of [['fin@df.com', 'financeiro'], ['editor@df.com', 'editor'], ['rev@df.com', 'revisor'], ['free@df.com', 'convidado']]) {
    await db.como(admin, `SELECT public.invite_member($1, $2, $3)`, [org, e, p])
  }
  outraOrg = (await um(db.admin<{ id: string }>(`INSERT INTO public.organizations(name, owner_id) VALUES ('Outra', $1) RETURNING id`, [estranho]))).id
  await db.admin(`INSERT INTO public.organization_members VALUES ($1, $2, 'admin')`, [outraOrg, estranho])
  cliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company, contact_name) VALUES ($1, 'Padaria Sol', 'Ana') RETURNING id`, [org]))).id
})

describe('HMAC-SHA256', () => {
  it('confere com o vetor da RFC 4231 e com o Node', async () => {
    const r = await um(db.admin<{ h: string }>(`SELECT encode(public.hmac_sha256(convert_to('Jefe', 'UTF8'), convert_to('what do ya want for nothing?', 'UTF8')), 'hex') AS h`))
    expect(r.h).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843')
    const chave = 'k'.repeat(100) // chave maior que o bloco
    const r2 = await um(db.admin<{ h: string }>(`SELECT encode(public.hmac_sha256(convert_to($1, 'UTF8'), convert_to('olá', 'UTF8')), 'hex') AS h`, [chave]))
    expect(r2.h).toBe(createHmac('sha256', chave).update('olá').digest('hex'))
  })
})

describe('Asaas', () => {
  let entrada: string, tokenWebhook: string
  const evento = (id: string, ev: string, pagamento: Record<string, unknown>, token = tokenWebhook) =>
    servico<{ r: string }>(`SELECT public.asaas_webhook($1, $2, $3, $4, $5) AS r`, [org, token, id, ev, JSON.stringify(pagamento)])

  it('só admin/financeiro configuram; a chave vai para o cofre e não aparece', async () => {
    expect(await falha(db.como(editor, `SELECT public.asaas_configure($1, 'sandbox', $2)`, [org, '$aact_' + 'x'.repeat(30)]))).toMatch(/Apenas/)
    expect(await falha(db.como(fin, `SELECT public.asaas_configure($1, 'sandbox', 'curta')`, [org]))).toMatch(/inválida/)
    await db.como(fin, `SELECT public.asaas_configure($1, 'sandbox', $2)`, [org, '$aact_' + 'x'.repeat(30) + 'ABCD'])
    const st = (await um(db.como<{ s: { asaas: Record<string, unknown> } }>(editor, `SELECT public.integration_status($1) AS s`, [org]))).s
    expect(st.asaas).toEqual({ conectado: true, ambiente: 'sandbox', final_chave: 'ABCD', webhook: false })
    expect(await falha(db.como(fin, `SELECT public.asaas_credentials($1)`, [org]))).toMatch(/permission denied/)
    expect((await um(servico<{ c: { chave: string } }>(`SELECT public.asaas_credentials($1) AS c`, [org]))).c.chave).toMatch(/ABCD$/)
    expect(await falha(db.como(fin, `SELECT * FROM public.org_integrations`))).toMatch(/permission denied/)
    tokenWebhook = (await um(db.como<{ t: string }>(fin, `SELECT public.asaas_webhook_token($1) AS t`, [org]))).t
    expect(tokenWebhook).toMatch(/^[a-f0-9]{64}$/)
  })

  it('preparar cobrança exige receita em aberto, cliente com CPF/CNPJ', async () => {
    const semCliente = await lancar({})
    expect(await falha(db.como(fin, `SELECT public.asaas_charge_prepare($1)`, [semCliente]))).toMatch(/Vincule um cliente/)
    entrada = await lancar({ client_id: cliente })
    expect(await falha(db.como(fin, `SELECT public.asaas_charge_prepare($1)`, [entrada]))).toMatch(/CPF ou CNPJ/)
    await db.como(editor, `UPDATE public.clients SET document = '12.345.678/0001-90', email = 'ana@sol.com' WHERE id = $1`, [cliente])
    expect(await falha(db.como(editor, `SELECT public.asaas_charge_prepare($1)`, [entrada]))).toMatch(/não encontrado/)
    const p = (await um(db.como<{ p: Record<string, unknown> }>(fin, `SELECT public.asaas_charge_prepare($1) AS p`, [entrada]))).p
    expect(p).toMatchObject({ valor: 150000, cliente: { nome: 'Padaria Sol', documento: '12345678000190', email: 'ana@sol.com' } })
    await servico(`SELECT public.asaas_charge_saved($1, 'pay_123', 'https://sandbox.asaas.com/i/123', 'PENDING')`, [entrada])
    expect(await falha(db.como(fin, `DELETE FROM public.finance_entries WHERE id = $1`, [entrada]))).toMatch(/Cancele a cobrança/)
  })

  it('webhook: token errado recusa; pagamento dá baixa uma vez; estorno desfaz; tudo no histórico', async () => {
    expect(await falha(evento('evt_0', 'PAYMENT_RECEIVED', { id: 'pay_123' }, 'errado'))).toMatch(/Token inválido/)
    const pag = { id: 'pay_123', externalReference: entrada, value: 1500, status: 'RECEIVED', paymentDate: hojeSP(), clientPaymentDate: '2020-01-02' }
    expect((await um(evento('evt_1', 'PAYMENT_RECEIVED', pag))).r).toBe('baixa registrada')
    expect((await um(evento('evt_1', 'PAYMENT_RECEIVED', pag))).r).toBe('repetido')
    expect((await um(evento('evt_2', 'PAYMENT_CONFIRMED', pag))).r).toBe('já estava pago')
    const e = await um(db.como<{ paid_date: string; paid_amount: number; asaas_status: string }>(fin, `SELECT paid_date::text, paid_amount, asaas_status FROM public.finance_entries WHERE id = $1`, [entrada]))
    expect(e).toEqual({ paid_date: '2020-01-02', paid_amount: 150000, asaas_status: 'RECEIVED' })
    expect((await um(evento('evt_3', 'PAYMENT_REFUNDED', { ...pag, status: 'REFUNDED' }))).r).toBe('baixa estornada')
    expect((await um(db.admin<{ paid_date: string | null }>(`SELECT paid_date FROM public.finance_entries WHERE id = $1`, [entrada]))).paid_date).toBeNull()
    expect((await um(evento('evt_4', 'PAYMENT_RECEIVED', { id: 'pay_nao_existe' }))).r).toBe('lançamento não encontrado')
    const hist = (await db.admin<{ text: string; actor_name: string }>(`SELECT text, actor_name FROM public.finance_history WHERE entity_id = $1 ORDER BY id`, [entrada])).map((h) => h.text)
    expect(hist).toEqual(expect.arrayContaining(['Cobrança gerada no Asaas (pay_123)', 'Pagamento confirmado pelo Asaas', 'Pagamento estornado no Asaas']))
    expect(await db.como(fin, `SELECT event_id FROM public.asaas_events`)).toHaveLength(4)
    expect(await db.como(editor, `SELECT event_id FROM public.asaas_events`)).toHaveLength(0)
  })

  it('cobrança removida no Asaas libera o lançamento', async () => {
    expect((await um(evento('evt_5', 'PAYMENT_DELETED', { id: 'pay_123', externalReference: entrada }))).r).toBe('cobrança removida')
    await db.como(fin, `DELETE FROM public.finance_entries WHERE id = $1`, [entrada])
    expect(await db.admin(`SELECT 1 FROM public.finance_entries WHERE id = $1`, [entrada])).toHaveLength(0)
  })
})

describe('webhooks de saída', () => {
  let ep: string, segredo: string
  const salvar = (uid: string, url: string, eventos = ['tarefa_criada', 'lancamento_pago', 'lead_recebido', 'contrato_assinado']) =>
    db.como<{ r: { id: string; segredo?: string } }>(uid, `SELECT public.webhook_save($1, NULL, $2, 'Zapier', $3) AS r`, [org, url, eventos])
  const fila = () => db.admin<{ id: string; event: string; status: string; attempts: number; request_id: number; payload: { evento: string; dados: Record<string, unknown> } }>(
    `SELECT id, event, status, attempts, request_id, payload FROM public.webhook_deliveries ORDER BY created_at, event`)

  it('só admin; endereço precisa ser https público', async () => {
    expect(await falha(salvar(editor, 'https://hooks.zapier.com/x'))).toMatch(/Apenas administradores/)
    for (const u of ['http://hooks.zapier.com/x', 'https://localhost/x', 'https://10.0.0.1/x', 'https://192.168.0.10/x', 'https://servidor.internal/x', 'https://[::1]/x']) {
      expect(await falha(salvar(admin, u))).toMatch(/Endereço inválido/)
    }
    expect(await falha(salvar(admin, 'https://hooks.zapier.com/x', ['apagar_tudo']))).toMatch(/eventos válidos/)
    const r = (await um(salvar(admin, 'https://hooks.zapier.com/hooks/catch/1/abc'))).r
    ep = r.id
    segredo = r.segredo!
    expect(segredo).toMatch(/^whsec_[a-f0-9]{64}$/)
    expect(await db.como(editor, `SELECT id FROM public.webhook_endpoints`)).toHaveLength(0)
    expect(await falha(db.como(admin, `SELECT secret_id FROM public.webhook_endpoints`))).toMatch(/permission denied/)
  })

  it('eventos do sistema entram na fila; outros eventos não', async () => {
    await db.como(editor, `INSERT INTO public.tasks(organization_id, title) VALUES ($1, 'Post de Natal')`, [org])
    await db.como(editor, `SELECT public.create_deal($1, '{"title":"Site","company":"Loja X"}')`, [org])
    const f = await fila()
    expect(f.map((x) => x.event)).toEqual(['tarefa_criada'])
    expect(f[0].payload).toMatchObject({ evento: 'tarefa_criada', dados: { titulo: 'Post de Natal' } })
    expect(f[0].payload.dados).not.toHaveProperty('link')
  })

  it('envio assinado pelo banco; 2xx entrega; erro agenda nova tentativa', async () => {
    expect(await falha(db.como(admin, `SELECT public.webhook_dispatch()`))).toMatch(/permission denied/)
    expect((await um(servico<{ n: number }>(`SELECT public.webhook_dispatch() AS n`))).n).toBe(1)
    const req = await um(db.admin<{ id: number; url: string; body: unknown; headers: Record<string, string> }>(`SELECT id, url, body, headers FROM net.requests`))
    expect(req.url).toBe('https://hooks.zapier.com/hooks/catch/1/abc')
    // quem recebe confere: HMAC(segredo, timestamp + "." + corpo)
    const corpo = (await um(db.admin<{ t: string }>(`SELECT body::text AS t FROM net.requests WHERE id = $1`, [req.id]))).t
    const esperado = 'sha256=' + createHmac('sha256', segredo).update(`${req.headers['X-DFTARGET-Timestamp']}.${corpo}`).digest('hex')
    expect(req.headers['X-DFTARGET-Signature']).toBe(esperado)
    expect(req.headers['X-DFTARGET-Event']).toBe('tarefa_criada')

    await db.admin(`INSERT INTO net._http_response(id, status_code) VALUES ($1, 200)`, [req.id])
    await servico(`SELECT public.webhook_collect()`)
    expect((await fila())[0]).toMatchObject({ status: 'ok', attempts: 1 })

    await db.como(admin, `SELECT public.webhook_test($1)`, [ep])
    await servico(`SELECT public.webhook_dispatch()`)
    const teste = (await fila()).find((x) => x.event === 'teste')!
    await db.admin(`INSERT INTO net._http_response(id, status_code) VALUES ($1, 500)`, [teste.request_id])
    await servico(`SELECT public.webhook_collect()`)
    const depois = await um(db.admin<{ status: string; error: string; espera: boolean }>(`SELECT status, error, next_attempt_at > now() AS espera FROM public.webhook_deliveries WHERE id = $1`, [teste.id]))
    expect(depois).toEqual({ status: 'pendente', error: 'Resposta HTTP 500', espera: true })
    expect((await um(servico<{ n: number }>(`SELECT public.webhook_dispatch() AS n`))).n).toBe(0) // ainda não é hora
  })

  it('trocar segredo e excluir', async () => {
    expect(await falha(db.como(editor, `SELECT public.webhook_rotate_secret($1)`, [ep]))).toMatch(/não encontrado/)
    expect((await um(db.como<{ s: string }>(admin, `SELECT public.webhook_rotate_secret($1) AS s`, [ep]))).s).not.toBe(segredo)
  })

  describe('entrada de leads', () => {
    let token: string
    it('token só para admin; lead vira negócio e sai no webhook', async () => {
      expect(await falha(db.como(fin, `SELECT public.inbound_token_new($1)`, [org]))).toMatch(/Apenas/)
      token = (await um(db.como<{ t: string }>(admin, `SELECT public.inbound_token_new($1) AS t`, [org]))).t
      expect(await falha(servico(`SELECT public.inbound_lead('lead_errado', '{}')`))).toMatch(/Token inválido/)
      expect(await falha(servico(`SELECT public.inbound_lead($1, '{}')`, [token]))).toMatch(/nome ou a empresa/)
      const id = (await um(servico<{ id: string }>(`SELECT public.inbound_lead($1, $2) AS id`, [token, JSON.stringify({
        nome: 'Bruno Lima', empresa: 'Ótica Visão', email: 'BRUNO@otica.com', telefone: '(11) 99999-0000', origem: 'Site', valor: '2500,50', mensagem: 'Quero tráfego pago',
      })]))).id
      const d = await um(db.como<Record<string, unknown>>(editor, `SELECT title, company, contact_name, email, source, value, stage, description FROM public.crm_deals WHERE id = $1`, [id]))
      expect(d).toEqual({ title: 'Lead: Ótica Visão', company: 'Ótica Visão', contact_name: 'Bruno Lima', email: 'bruno@otica.com', source: 'Site', value: 250050, stage: 'prospeccao', description: 'Quero tráfego pago' })
      expect((await fila()).filter((x) => x.event === 'lead_recebido')).toHaveLength(1)
      await db.como(admin, `SELECT public.inbound_token_revoke($1)`, [org])
      expect(await falha(servico(`SELECT public.inbound_lead($1, '{"nome":"x"}')`, [token]))).toMatch(/Token inválido/)
    })
  })

  it('pagamento manual também emite lancamento_pago', async () => {
    const id = await lancar({ client_id: cliente })
    await db.como(fin, `UPDATE public.finance_entries SET paid_date = $2 WHERE id = $1`, [id, hojeSP()])
    const ev = (await fila()).filter((x) => x.event === 'lancamento_pago')
    expect(ev).toHaveLength(1)
    expect(ev[0].payload.dados).toMatchObject({ cliente: 'Padaria Sol', valor_centavos: 150000, via_asaas: false })
  })
})

describe('tokens pessoais (MCP)', () => {
  const auth = async (t: string) => (await um(servico<{ a: Record<string, unknown> | null }>(`SELECT public.api_token_auth($1) AS a`, [t]))).a

  it('cria, autentica, respeita papel e revogação', async () => {
    expect(await falha(db.como(convidado, `SELECT public.api_token_create($1, 'Claude', false)`, [org]))).toMatch(/Sem acesso/)
    expect(await falha(db.como(revisor, `SELECT public.api_token_create($1, 'Claude', true)`, [org]))).toMatch(/não permite/)
    const t = (await um(db.como<{ t: string }>(editor, `SELECT public.api_token_create($1, 'Claude Desktop', true, 30) AS t`, [org]))).t
    expect(t).toMatch(/^dft_[a-f0-9]{64}$/)
    expect(await auth(t)).toMatchObject({ user_id: editor, org, escrita: true, nome: 'Elisa', papel: 'editor' })
    expect(await auth('dft_' + '0'.repeat(64))).toBeNull()
    const lista = await db.como<{ id: string; prefix: string; last_used_at: string | null }>(editor, `SELECT id, prefix, last_used_at FROM public.api_tokens`)
    expect(lista).toHaveLength(1)
    expect(lista[0].prefix).toBe(t.slice(0, 10))
    expect(lista[0].last_used_at).not.toBeNull()
    expect(await falha(db.como(editor, `SELECT token_hash FROM public.api_tokens`))).toMatch(/permission denied/)
    expect(await db.como(revisor, `SELECT id FROM public.api_tokens`)).toHaveLength(0)
    expect(await db.como(admin, `SELECT id FROM public.api_tokens`)).toHaveLength(1)
    // papel rebaixado: perde escrita; desativado: perde acesso
    await db.como(admin, `SELECT public.update_member($1, $2, 'revisor', true)`, [org, editor])
    expect((await auth(t))!.escrita).toBe(false)
    await db.como(admin, `SELECT public.update_member($1, $2, 'revisor', false)`, [org, editor])
    expect(await auth(t)).toBeNull()
    await db.como(admin, `SELECT public.update_member($1, $2, 'editor', true)`, [org, editor])
    expect(await falha(db.como(revisor, `SELECT public.api_token_revoke($1)`, [lista[0].id]))).toMatch(/não encontrado/)
    await db.como(editor, `SELECT public.api_token_revoke($1)`, [lista[0].id])
    expect(await auth(t)).toBeNull()
  })
})

describe('assinatura eletrônica de contratos', () => {
  let contrato: string, tCliente: string, tAgencia: string
  it('envio para assinatura trava a edição; só financeiro/admin', async () => {
    contrato = (await um(db.como<{ id: string }>(fin, `INSERT INTO public.contracts(organization_id, client_id, title, kind, amount, start_date, terms)
      VALUES ($1, $2, 'Gestão de redes', 'mensal', 200000, $3, 'Cláusula 1: a agência fará 12 posts por mês.') RETURNING id`, [org, cliente, hojeSP()]))).id
    expect(await falha(db.como(editor, `SELECT public.contract_add_signer($1, 'Ana Souza', '', '', 'contratante')`, [contrato]))).toMatch(/não encontrado/)
    expect(await falha(db.como(fin, `SELECT public.contract_add_signer($1, 'Ana Souza', '', '123', 'contratante')`, [contrato]))).toMatch(/CPF\/CNPJ inválido/)
    tCliente = (await um(db.como<{ t: string }>(fin, `SELECT public.contract_add_signer($1, 'Ana Souza', 'ana@sol.com', '123.456.789-09', 'contratante') AS t`, [contrato]))).t
    tAgencia = (await um(db.como<{ t: string }>(fin, `SELECT public.contract_add_signer($1, 'Davi Silva', '', '', 'contratada') AS t`, [contrato]))).t
    expect(await falha(db.como(fin, `UPDATE public.contracts SET terms = 'outra coisa' WHERE id = $1`, [contrato]))).toMatch(/em assinatura/)
    await db.como(fin, `UPDATE public.contracts SET notes = 'observação interna' WHERE id = $1`, [contrato]) // fora do documento: pode
  })

  it('página pública abre o documento; CPF precisa conferir; evidências gravadas', async () => {
    expect(await falha(anonimo(`SELECT public.signature_open('0000')`))).toMatch(/Link inválido/)
    const ab = (await um(anonimo<{ r: { documento: { clausulas: string; contratante: { nome: string } }; voce: { nome: string; pede_documento: boolean }; hash: string } }>(`SELECT public.signature_open($1) AS r`, [tCliente]))).r
    expect(ab.documento.clausulas).toMatch(/12 posts/)
    expect(ab.documento.contratante.nome).toBe('Padaria Sol')
    expect(ab.voce).toMatchObject({ nome: 'Ana Souza', pede_documento: true })
    expect(await falha(anonimo(`SELECT public.signature_sign($1, 'Ana Souza', '', false)`, [tCliente]))).toMatch(/Confirme/)
    expect(await falha(anonimo(`SELECT public.signature_sign($1, 'Ana Souza', '111.111.111-11', true)`, [tCliente]))).toMatch(/não confere/)
    const r = (await um(anonimo<{ r: { hash: string; faltam: number } }>(`SELECT public.signature_sign($1, 'Ana Souza', '123.456.789-09', true) AS r`, [tCliente]))).r
    expect(r).toEqual({ hash: ab.hash, faltam: 1 })
    const doc = (await um(db.como<{ d: string }>(fin, `SELECT public.contract_document($1)::text AS d`, [contrato]))).d
    expect(r.hash).toBe(createHash('sha256').update(doc, 'utf8').digest('hex'))
    const s = await um(db.como<Record<string, unknown>>(fin, `SELECT signed_name, signed_document, signed_ip, signed_user_agent, document_hash FROM public.contract_signers WHERE name = 'Ana Souza'`))
    expect(s).toEqual({ signed_name: 'Ana Souza', signed_document: '12345678909', signed_ip: '200.1.2.3', signed_user_agent: 'Teste/1.0', document_hash: r.hash })
    expect(await falha(anonimo(`SELECT public.signature_sign($1, 'Ana Souza', '12345678909', true)`, [tCliente]))).toMatch(/já assinou/)
    expect(await falha(db.como(fin, `SELECT public.contract_add_signer($1, 'Testemunha', '', '', 'testemunha')`, [contrato]))).toMatch(/Já há assinaturas/)
    const ana = (await um(db.admin<{ id: string }>(`SELECT id FROM public.contract_signers WHERE name = 'Ana Souza'`))).id
    expect(await falha(db.como(fin, `SELECT public.contract_revoke_signer($1)`, [ana]))).toMatch(/não pode ser revogada/)
  })

  it('última assinatura conclui o contrato, avisa quem criou e emite contrato_assinado', async () => {
    const r = (await um(anonimo<{ r: { faltam: number } }>(`SELECT public.signature_sign($1, 'Davi Silva', '', true) AS r`, [tAgencia]))).r
    expect(r.faltam).toBe(0)
    expect((await um(db.admin<{ ok: boolean }>(`SELECT signed_at IS NOT NULL AS ok FROM public.contracts WHERE id = $1`, [contrato]))).ok).toBe(true)
    expect(await db.como(fin, `SELECT title FROM public.notifications`)).toEqual([{ title: 'Contrato assinado: Gestão de redes' }])
    expect(await db.admin(`SELECT 1 FROM public.webhook_deliveries WHERE event = 'contrato_assinado'`)).toHaveLength(1)
    const hist = (await db.admin<{ text: string }>(`SELECT text FROM public.finance_history WHERE entity_id = $1 ORDER BY id`, [contrato])).map((h) => h.text)
    expect(hist).toEqual(expect.arrayContaining(['Assinado por Ana Souza (contratante)', 'Contrato assinado por todos']))
  })

  it('link de outro contrato revogado não abre', async () => {
    const c2 = (await um(db.como<{ id: string }>(fin, `INSERT INTO public.contracts(organization_id, client_id, title, kind, amount, start_date) VALUES ($1, $2, 'Site', 'pontual', 500000, $3) RETURNING id`, [org, cliente, hojeSP()]))).id
    const t = (await um(db.como<{ t: string }>(fin, `SELECT public.contract_add_signer($1, 'Ana Souza', '', '', 'contratante') AS t`, [c2]))).t
    const id = (await um(db.admin<{ id: string }>(`SELECT id FROM public.contract_signers WHERE contract_id = $1`, [c2]))).id
    await db.como(fin, `SELECT public.contract_revoke_signer($1)`, [id])
    expect(await falha(anonimo(`SELECT public.signature_open($1)`, [t]))).toMatch(/Link inválido/)
    await db.como(fin, `UPDATE public.contracts SET terms = 'agora pode editar' WHERE id = $1`, [c2])
  })
})
