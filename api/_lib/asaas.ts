/**
 * Cliente mínimo da API v3 do Asaas (docs.asaas.com): clientes e cobranças.
 * Autenticação pelo cabeçalho `access_token`. Valores em reais (number); o ERP guarda centavos.
 */
export type Ambiente = 'sandbox' | 'producao'
export const BASE_ASAAS: Record<Ambiente, string> = {
  sandbox: 'https://api-sandbox.asaas.com/v3',
  producao: 'https://api.asaas.com/v3',
}

export class ErroAsaas extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

type Fetch = typeof fetch
export type DadosCobranca = {
  id: string
  descricao: string
  valor: number // centavos
  vencimento: string // AAAA-MM-DD
  cliente: { nome: string; documento: string; email: string; telefone: string }
}
export type Cobranca = { id: string; status: string; url: string }

export function clienteAsaas(ambiente: Ambiente, chave: string, f: Fetch = fetch) {
  const chamar = async <T,>(metodo: string, caminho: string, corpo?: unknown): Promise<T> => {
    const r = await f(`${BASE_ASAAS[ambiente]}${caminho}`, {
      method: metodo,
      headers: { access_token: chave, 'Content-Type': 'application/json', 'User-Agent': 'DFTARGET-ERP/1.0' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    })
    const j = (await r.json().catch(() => ({}))) as { errors?: { description?: string }[] }
    if (!r.ok) {
      const msg = j.errors?.map((e) => e.description).filter(Boolean).join(' ') || `Asaas respondeu ${r.status}.`
      throw new ErroAsaas(r.status === 401 ? 'Chave do Asaas inválida ou do ambiente errado (sandbox × produção).' : msg, r.status)
    }
    return j as T
  }

  return {
    /** o Asaas aceita clientes duplicados: procura pelo CPF/CNPJ antes de criar */
    async clientePorDocumento(c: DadosCobranca['cliente']): Promise<string> {
      const lista = await chamar<{ data?: { id: string }[] }>('GET', `/customers?cpfCnpj=${encodeURIComponent(c.documento)}&limit=1`)
      if (lista.data?.[0]?.id) return lista.data[0].id
      const novo = await chamar<{ id: string }>('POST', '/customers', {
        name: c.nome, cpfCnpj: c.documento, email: c.email || undefined, mobilePhone: c.telefone || undefined, notificationDisabled: false,
      })
      return novo.id
    },
    async criarCobranca(d: DadosCobranca, hoje: string): Promise<Cobranca> {
      const customer = await this.clientePorDocumento(d.cliente)
      const p = await chamar<{ id: string; status: string; invoiceUrl?: string }>('POST', '/payments', {
        customer,
        billingType: 'UNDEFINED', // o cliente escolhe boleto, Pix ou cartão na página da fatura
        value: Math.round(d.valor) / 100,
        dueDate: d.vencimento < hoje ? hoje : d.vencimento,
        description: d.descricao.slice(0, 500),
        externalReference: d.id,
      })
      return { id: p.id, status: p.status, url: p.invoiceUrl ?? '' }
    },
    async cancelarCobranca(id: string): Promise<void> {
      await chamar('DELETE', `/payments/${encodeURIComponent(id)}`)
    },
  }
}
