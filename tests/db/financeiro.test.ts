import { beforeAll, describe, expect, it } from 'vitest'
import { criarBanco, falha, type Db } from './harness'

let db: Db
let admin: string, fin: string, editor: string, estranho: string
let org: string, outraOrg: string, cliente: string, clienteAlheio: string, conta: string, contaAlheia: string

const um = async <T,>(p: Promise<T[]>) => (await p)[0]

/** Datas relativas ao "hoje" de São Paulo (as regras do banco usam o relógio real). */
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
function somarMeses(mesAAAAMM: string, n: number) {
  const [a, m] = mesAAAAMM.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7)
}
const mesAtual = () => hojeSP().slice(0, 7)

beforeAll(async () => {
  db = await criarBanco()
  admin = await db.criarUsuario('admin@df.com', 'Davi')
  fin = await db.criarUsuario('fin@df.com', 'Fernanda')
  editor = await db.criarUsuario('editor@df.com', 'Elisa')
  estranho = await db.criarUsuario('x@outra.com', 'Xavier')
  org = (await um(db.como<{ id: string }>(admin, `SELECT public.create_workspace('DFTARGET') AS id`))).id
  await db.como(admin, `SELECT public.invite_member($1, 'fin@df.com', 'financeiro')`, [org])
  await db.como(admin, `SELECT public.invite_member($1, 'editor@df.com', 'editor')`, [org])
  outraOrg = (await um(db.admin<{ id: string }>(`INSERT INTO public.organizations(name, owner_id) VALUES ('Outra', $1) RETURNING id`, [estranho]))).id
  await db.admin(`INSERT INTO public.organization_members VALUES ($1, $2, 'admin')`, [outraOrg, estranho])
  cliente = (await um(db.como<{ id: string }>(editor, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Padaria Sol') RETURNING id`, [org]))).id
  clienteAlheio = (await um(db.como<{ id: string }>(estranho, `INSERT INTO public.clients(organization_id, company) VALUES ($1, 'Alheio') RETURNING id`, [outraOrg]))).id
  conta = (await um(db.admin<{ id: string }>(`SELECT id FROM public.finance_accounts WHERE organization_id = $1`, [org]))).id
  contaAlheia = (await um(db.admin<{ id: string }>(`SELECT id FROM public.finance_accounts WHERE organization_id = $1`, [outraOrg]))).id
})

const lancar = (uid: string, campos: Record<string, unknown>, parcelas = 1) =>
  db.como<{ ids: string[] }>(uid, `SELECT public.create_entries($1, $2, $3) AS ids`, [org, JSON.stringify({ kind: 'despesa', description: 'Hospedagem', category: 'Ferramentas e assinaturas', amount: 10000, due_date: hojeSP(), ...campos }), parcelas])
const historico = (id: string) => db.admin<{ text: string; actor_name: string }>(`SELECT text, actor_name FROM public.finance_history WHERE entity_id = $1 ORDER BY id`, [id])

describe('contas', () => {
  it('toda agência nasce com a "Conta principal"', async () => {
    expect(await db.como(fin, `SELECT name FROM public.finance_accounts WHERE organization_id = $1`, [org])).toEqual([{ name: 'Conta principal' }])
    expect(contaAlheia).toBeTruthy()
  })

  it('só admin e financeiro veem e mexem no financeiro', async () => {
    expect(await db.como(editor, `SELECT id FROM public.finance_accounts WHERE organization_id = $1`, [org])).toHaveLength(0)
    expect(await falha(lancar(editor, {}))).toMatch(/row-level security/)
    expect(await falha(db.como(editor, `INSERT INTO public.finance_accounts(organization_id, name) VALUES ($1, 'Caixa')`, [org]))).toMatch(/row-level security/)
    expect(await db.como(estranho, `SELECT id FROM public.finance_accounts WHERE organization_id = $1`, [org])).toHaveLength(0)
  })

  it('nome de conta não se repete na agência', async () => {
    await db.como(fin, `INSERT INTO public.finance_accounts(organization_id, name, kind, opening_balance) VALUES ($1, 'Caixa', 'caixa', 5000)`, [org])
    expect(await falha(db.como(fin, `INSERT INTO public.finance_accounts(organization_id, name) VALUES ($1, ' caixa ')`, [org]))).toMatch(/duplicate|unique/)
  })
})

describe('lançamentos', () => {
  let id: string
  it('usa a conta padrão quando nenhuma é informada; não aceita conta nem cliente de outra agência', async () => {
    id = (await um(lancar(fin, {}))).ids[0]
    expect((await um(db.como<{ account_id: string; created_by: string }>(fin, `SELECT account_id, created_by FROM public.finance_entries WHERE id = $1`, [id])))).toEqual({ account_id: conta, created_by: fin })
    expect(await falha(lancar(fin, { account_id: contaAlheia }))).toMatch(/foreign key/)
    expect(await falha(lancar(fin, { kind: 'receita', client_id: clienteAlheio }))).toMatch(/foreign key/)
  })

  it('baixa: valor pago assume o previsto, pode ter juros/desconto, não pode ser no futuro; estorno limpa', async () => {
    const [b] = await db.como<{ paid_amount: string }>(fin, `UPDATE public.finance_entries SET paid_date = $2 WHERE id = $1 RETURNING paid_amount`, [id, hojeSP()])
    expect(Number(b.paid_amount)).toBe(10000)
    await db.como(fin, `UPDATE public.finance_entries SET paid_amount = 10250 WHERE id = $1`, [id])
    const [e] = await db.como<{ paid_amount: string | null }>(fin, `UPDATE public.finance_entries SET paid_date = NULL WHERE id = $1 RETURNING paid_amount`, [id])
    expect(e.paid_amount).toBeNull()
    expect(await falha(db.como(fin, `UPDATE public.finance_entries SET paid_date = (public.sp_today() + 3) WHERE id = $1`, [id]))).toMatch(/futuro/)
    const textos = (await historico(id)).map((h) => h.text)
    expect(textos[0]).toMatch(/^Lançamento criado: Hospedagem · R\$ 100,00/)
    expect(textos.some((t) => /^Baixa registrada: R\$ 100,00/.test(t))).toBe(true)
    expect(textos.some((t) => /^Baixa corrigida: R\$ 102,50/.test(t))).toBe(true)
    expect(textos.some((t) => /^Baixa estornada/.test(t))).toBe(true)
    expect((await historico(id))[0].actor_name).toBe('Fernanda')
  })

  it('liquidado não pode ser excluído; em aberto pode, e a exclusão fica no histórico', async () => {
    await db.como(fin, `UPDATE public.finance_entries SET paid_date = public.sp_today() WHERE id = $1`, [id])
    expect(await db.como(fin, `DELETE FROM public.finance_entries WHERE id = $1 RETURNING id`, [id])).toHaveLength(0)
    await db.como(fin, `UPDATE public.finance_entries SET paid_date = NULL WHERE id = $1`, [id])
    expect(await db.como(fin, `DELETE FROM public.finance_entries WHERE id = $1 RETURNING id`, [id])).toHaveLength(1)
    expect((await historico(id)).at(-1)?.text).toMatch(/^Lançamento excluído/)
  })

  it('parcelamento divide o total, numera e mantém o dia (31 → fim do mês)', async () => {
    const { ids } = await um(lancar(fin, { description: 'Notebook', amount: 10000, due_date: '2026-01-31' }, 3))
    const rows = await db.como<{ description: string; amount: string; due_date: string }>(fin,
      `SELECT description, amount, to_char(due_date, 'YYYY-MM-DD') AS due_date FROM public.finance_entries WHERE id = ANY($1) ORDER BY due_date`, [ids])
    expect(rows.map((r) => [r.description, Number(r.amount), r.due_date])).toEqual([
      ['Notebook (1/3)', 3334, '2026-01-31'],
      ['Notebook (2/3)', 3333, '2026-02-28'],
      ['Notebook (3/3)', 3333, '2026-03-31'],
    ])
    expect(await falha(lancar(fin, { paid_date: hojeSP() }, 2))).toMatch(/parcelado/)
    expect(await falha(lancar(fin, {}, 61))).toMatch(/1 a 60/)
  })

  it('não aceita lançar em conta desativada', async () => {
    const caixa = (await um(db.como<{ id: string }>(fin, `UPDATE public.finance_accounts SET active = false WHERE organization_id = $1 AND name = 'Caixa' RETURNING id`, [org]))).id
    expect(await falha(lancar(fin, { account_id: caixa }))).toMatch(/desativada/)
    await db.como(fin, `UPDATE public.finance_accounts SET active = true WHERE id = $1`, [caixa])
  })

  it('usuário não cria lançamento "de contrato" nem troca a agência', async () => {
    expect(await falha(db.como(fin, `INSERT INTO public.finance_entries(organization_id, kind, description, amount, due_date, contract_id, period) VALUES ($1, 'receita', 'x', 1, now(), gen_random_uuid(), now())`, [org]))).toMatch(/permission denied/)
    expect(await falha(db.como(fin, `UPDATE public.finance_entries SET organization_id = $1`, [outraOrg]))).toMatch(/permission denied/)
  })
})

describe('contratos', () => {
  const contratar = (uid: string, campos: Record<string, unknown>) => {
    const c = { organization_id: org, client_id: cliente, title: 'Gestão de tráfego', kind: 'mensal', amount: 250000, start_date: hojeSP(), ...campos }
    const cols = Object.keys(c)
    return db.como<{ id: string }>(uid, `INSERT INTO public.contracts(${cols.join(',')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, Object.values(c))
  }
  const cobrancas = (contrato: string) =>
    db.como<{ period: string; due_date: string; amount: string; paid_date: string | null; description: string; party: string }>(fin,
      `SELECT to_char(period, 'YYYY-MM') AS period, to_char(due_date, 'YYYY-MM-DD') AS due_date, amount, paid_date, description, party
         FROM public.finance_entries WHERE contract_id = $1 ORDER BY period`, [contrato])

  it('só financeiro/admin cria; cliente precisa ser da agência', async () => {
    expect(await falha(contratar(editor, {}))).toMatch(/row-level security/)
    expect(await falha(contratar(fin, { client_id: clienteAlheio }))).toMatch(/foreign key/)
  })

  it('mensal gera as cobranças desde o início até o mês seguinte, sem duplicar', async () => {
    const inicio = `${somarMeses(mesAtual(), -2)}-15`
    const id = (await um(contratar(fin, { start_date: inicio }))).id
    const c = await cobrancas(id)
    expect(c.map((x) => x.period)).toEqual([-2, -1, 0, 1].map((n) => somarMeses(mesAtual(), n)))
    expect(c.every((x) => x.due_date.endsWith('-15') && Number(x.amount) === 250000 && x.party === 'Padaria Sol')).toBe(true)
    expect(c[0].description).toBe(`Gestão de tráfego · ${inicio.slice(5, 7)}/${inicio.slice(0, 4)}`)
    expect((await um(db.como<{ n: number }>(fin, `SELECT public.sync_contracts($1) AS n`, [org]))).n).toBe(0)
    expect(await falha(db.como(editor, `SELECT public.sync_contracts($1)`, [org]))).toMatch(/permissão/)
  })

  it('vencimento dia 31 vira o último dia nos meses curtos; término limita as cobranças', async () => {
    const id = (await um(contratar(fin, { start_date: '2026-01-31', end_date: '2026-04-10' }))).id
    expect((await cobrancas(id)).map((x) => x.due_date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
    await db.como(fin, `UPDATE public.contracts SET end_date = '2026-02-01' WHERE id = $1`, [id])
    expect((await cobrancas(id)).map((x) => x.period)).toEqual(['2026-01', '2026-02'])
    expect(await falha(contratar(fin, { kind: 'pontual', end_date: '2026-12-01' }))).toMatch(/check/)
  })

  it('pontual gera uma única cobrança', async () => {
    const id = (await um(contratar(fin, { kind: 'pontual', title: 'Site institucional', amount: 800000, start_date: '2026-03-10' }))).id
    expect((await cobrancas(id)).map((x) => [x.period, x.description, Number(x.amount)])).toEqual([['2026-03', 'Site institucional', 800000]])
  })

  it('reajuste muda só as cobranças em aberto que ainda vão vencer', async () => {
    const inicio = `${somarMeses(mesAtual(), -1)}-01`
    const id = (await um(contratar(fin, { start_date: inicio, amount: 100000 }))).id
    const proximo = somarMeses(mesAtual(), 1)
    // a do mês passado já venceu e segue em aberto; a do mês que vem é paga antecipadamente
    await db.admin(`UPDATE public.finance_entries SET paid_date = public.sp_today() WHERE contract_id = $1 AND to_char(period, 'YYYY-MM') = $2`, [id, proximo])
    await db.como(fin, `UPDATE public.contracts SET amount = 120000 WHERE id = $1`, [id])
    const c = await cobrancas(id)
    const valor = (p: string) => Number(c.find((x) => x.period === p)!.amount)
    expect(valor(somarMeses(mesAtual(), -1))).toBe(100000) // vencida: valor original
    expect(valor(proximo)).toBe(100000) // liquidada: intocada
    const atual = c.find((x) => x.period === mesAtual())!
    expect(Number(atual.amount)).toBe(atual.due_date >= hojeSP() ? 120000 : 100000)
    expect((await historico(id)).some((h) => /^Valor: R\$ 1\.000,00 → R\$ 1\.200,00/.test(h.text))).toBe(true)
  })

  it('cancelar exige motivo, remove as cobranças a vencer, mantém vencidas e pagas, e trava o contrato', async () => {
    const inicio = `${somarMeses(mesAtual(), -2)}-01`
    const id = (await um(contratar(fin, { start_date: inicio, title: 'Social media' }))).id
    const primeiro = somarMeses(mesAtual(), -2)
    await db.admin(`UPDATE public.finance_entries SET paid_date = public.sp_today() WHERE contract_id = $1 AND to_char(period, 'YYYY-MM') = $2`, [id, primeiro])
    expect(await falha(db.como(fin, `SELECT public.cancel_contract($1, '')`, [id]))).toMatch(/motivo/)
    expect(await falha(db.como(editor, `SELECT public.cancel_contract($1, 'Cliente encerrou')`, [id]))).toMatch(/permissão/)
    await db.como(fin, `SELECT public.cancel_contract($1, 'Cliente encerrou')`, [id])
    const restantes = (await cobrancas(id)).map((x) => x.period)
    expect(restantes).toContain(primeiro) // paga
    expect(restantes).toContain(somarMeses(mesAtual(), -1)) // vencida em aberto: continua devida
    expect(restantes).not.toContain(somarMeses(mesAtual(), 1)) // a vencer: removida
    expect(await falha(db.como(fin, `UPDATE public.contracts SET amount = 1 WHERE id = $1`, [id]))).toMatch(/cancelado/)
    expect(await falha(db.como(fin, `SELECT public.cancel_contract($1, 'de novo')`, [id]))).toMatch(/já está cancelado/)
    await db.como(fin, `SELECT public.sync_contracts($1)`, [org])
    expect((await cobrancas(id)).map((x) => x.period)).toEqual(restantes) // não volta a gerar
    expect((await historico(id)).at(-1)?.text).toMatch(/^Contrato cancelado: Cliente encerrou/)
  })

  it('cancelar pode remover também as vencidas em aberto (contrato lançado por engano)', async () => {
    const id = (await um(contratar(fin, { start_date: `${somarMeses(mesAtual(), -3)}-05` }))).id
    expect((await um(db.como<{ n: number }>(fin, `SELECT public.cancel_contract($1, 'Lançado por engano', true) AS n`, [id]))).n).toBe(5)
    expect(await cobrancas(id)).toHaveLength(0)
  })

  it('cobranças de contrato não podem ser excluídas à mão nem convertidas em despesa', async () => {
    const id = (await um(contratar(fin, {}))).id
    const [c] = await db.como<{ id: string }>(fin, `SELECT id FROM public.finance_entries WHERE contract_id = $1 LIMIT 1`, [id])
    expect(await db.como(fin, `DELETE FROM public.finance_entries WHERE id = $1 RETURNING id`, [c.id])).toHaveLength(0)
    expect(await falha(db.como(fin, `UPDATE public.finance_entries SET kind = 'despesa' WHERE id = $1`, [c.id]))).toMatch(/check/)
  })

  it('a rotina geral não pode ser chamada pelo usuário', async () => {
    expect(await falha(db.como(admin, `SELECT public.run_monthly_contracts()`))).toMatch(/permission denied/)
    expect((await um(db.admin<{ n: number }>(`SELECT public.run_monthly_contracts() AS n`))).n).toBe(0)
  })
})

describe('saldos e isolamento', () => {
  it('saldo = inicial + recebido − pago, por conta e até uma data', async () => {
    const o = (await um(db.admin<{ id: string }>(`INSERT INTO public.organizations(name, owner_id) VALUES ('Saldo', $1) RETURNING id`, [estranho]))).id
    await db.admin(`INSERT INTO public.organization_members VALUES ($1, $2, 'financeiro')`, [o, admin])
    const [c] = await db.como<{ id: string }>(admin, `UPDATE public.finance_accounts SET opening_balance = 100000 WHERE organization_id = $1 RETURNING id`, [o])
    const ins = (kind: string, amount: number, due: string, paid: string | null) =>
      db.como(admin, `INSERT INTO public.finance_entries(organization_id, kind, description, amount, due_date, paid_date) VALUES ($1, $2, 'x', $3, $4, $5)`, [o, kind, amount, due, paid])
    await ins('receita', 50000, '2026-01-10', '2026-01-10')
    await ins('despesa', 20000, '2026-01-15', '2026-01-20')
    await ins('receita', 99999, '2026-01-30', null) // em aberto: não entra
    const saldo = async (ate: string | null) => Number((await um(db.como<{ balance: string }>(admin, `SELECT balance FROM public.account_balances($1, $2) WHERE account_id = $3`, [o, ate, c.id]))).balance)
    expect(await saldo(null)).toBe(130000)
    expect(await saldo('2026-01-15')).toBe(150000)
    expect(await saldo('2025-12-31')).toBe(100000)
    // outra agência não enxerga nada
    expect(await db.como(fin, `SELECT * FROM public.account_balances($1)`, [o])).toHaveLength(0)
  })

  it('histórico financeiro é restrito e imutável', async () => {
    expect(await db.como(editor, `SELECT id FROM public.finance_history WHERE organization_id = $1`, [org])).toHaveLength(0)
    expect((await db.como(fin, `SELECT id FROM public.finance_history WHERE organization_id = $1`, [org])).length).toBeGreaterThan(5)
    expect(await falha(db.como(fin, `UPDATE public.finance_history SET text = 'x' WHERE organization_id = $1`, [org]))).toMatch(/permission denied/)
    expect(await falha(db.admin(`UPDATE public.finance_history SET text = 'x' WHERE organization_id = $1`, [org]))).toMatch(/imut|não pode|histórico/i)
  })
})
