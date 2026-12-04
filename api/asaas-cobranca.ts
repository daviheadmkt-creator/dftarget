/**
 * Função serverless: gera ou cancela a cobrança do Asaas de um lançamento a receber.
 * A permissão é conferida no banco com o login de quem pede (asaas_charge_prepare);
 * a chave do Asaas sai do cofre só aqui no servidor (asaas_credentials, chave de serviço).
 */
import { clienteAsaas, ErroAsaas, type Ambiente, type DadosCobranca } from './_lib/asaas'
import { clienteServico, clienteUsuario, configSupabase, hojeSPServidor, json, tokenBearer, UUID } from './_lib/servidor'

export async function POST(request: Request): Promise<Response> {
  const { url, anon, servico } = configSupabase()
  if (!url || !anon || !servico) return json({ erro: 'Servidor não configurado (Supabase).' }, 503)
  const jwt = tokenBearer(request)
  if (!jwt) return json({ erro: 'Faça login novamente.' }, 401)
  let corpo: { lancamento?: unknown; acao?: unknown }
  try {
    corpo = (await request.json()) as typeof corpo
  } catch {
    return json({ erro: 'Requisição inválida.' }, 400)
  }
  const id = typeof corpo.lancamento === 'string' && UUID.test(corpo.lancamento) ? corpo.lancamento : null
  const acao = corpo.acao === 'cancelar' ? 'cancelar' : 'criar'
  if (!id) return json({ erro: 'Lançamento inválido.' }, 400)

  const sb = clienteUsuario(url, anon, jwt)
  const { data: prep, error } = await sb.rpc('asaas_charge_prepare', { _entry: id })
  // lançamento já pago não passa daqui: pagamento se estorna no próprio Asaas
  if (error) return json({ erro: error.message }, error.code === '42501' ? 403 : 400)
  const p = prep as DadosCobranca & { org: string; cobranca_atual: string | null; status_atual: string | null }

  const admin = clienteServico(url, servico)
  const { data: cred } = await admin.rpc('asaas_credentials', { _org: p.org })
  const c = cred as { ambiente: Ambiente; chave: string } | null
  if (!c?.chave) return json({ erro: 'Conecte o Asaas em Configurações → Integrações.' }, 400)
  const asaas = clienteAsaas(c.ambiente, c.chave)

  try {
    if (acao === 'cancelar') {
      if (!p.cobranca_atual) return json({ erro: 'Este lançamento não tem cobrança no Asaas.' }, 400)
      await asaas.cancelarCobranca(p.cobranca_atual)
      await admin.rpc('asaas_charge_saved', { _entry: id, _payment: null, _url: '', _status: 'DELETED' })
      return json({ ok: true })
    }
    if (p.cobranca_atual) return json({ erro: 'Já existe cobrança no Asaas para este lançamento.' }, 409)
    const cob = await asaas.criarCobranca(p, hojeSPServidor())
    const { error: e2 } = await admin.rpc('asaas_charge_saved', { _entry: id, _payment: cob.id, _url: cob.url, _status: cob.status })
    if (e2) return json({ erro: `Cobrança ${cob.id} criada no Asaas, mas não foi possível registrá-la: ${e2.message}` }, 500)
    return json({ id: cob.id, url: cob.url, status: cob.status })
  } catch (e) {
    if (e instanceof ErroAsaas) return json({ erro: `Asaas: ${e.message}` }, 502)
    console.error('asaas-cobranca', e)
    return json({ erro: 'Não foi possível falar com o Asaas agora.' }, 502)
  }
}

export function GET(): Response {
  return json({ erro: 'Use POST.' }, 405)
}
