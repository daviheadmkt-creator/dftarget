import { chamarApi } from '@/lib/servidor'
import { supabase, verificar } from '@/lib/supabase'
import type { LinhaContabil, PapelAssinatura } from './regras'

export const chavesInt = {
  status: (org: string) => ['int-status', org] as const,
  webhooks: (org: string) => ['int-webhooks', org] as const,
  entregas: (org: string) => ['int-entregas', org] as const,
  tokens: (org: string) => ['int-tokens', org] as const,
  assinaturas: (contrato: string) => ['int-assinaturas', contrato] as const,
}

export type StatusIntegracoes = { asaas: { conectado: boolean; ambiente: 'sandbox' | 'producao'; final_chave: string; webhook: boolean }; entrada_leads: boolean }
export const lerStatus = async (org: string) => verificar(await supabase.rpc('integration_status', { _org: org })) as StatusIntegracoes

// ---------------------------------------------------------------- Asaas
export const configurarAsaas = async (org: string, ambiente: string, chave: string | null) =>
  verificar(await supabase.rpc('asaas_configure', { _org: org, _env: ambiente, _api_key: chave }))
export const desconectarAsaas = async (org: string) => verificar(await supabase.rpc('asaas_disconnect', { _org: org }))
export const gerarTokenAsaas = async (org: string) => verificar(await supabase.rpc('asaas_webhook_token', { _org: org })) as string
export const cobrarNoAsaas = (lancamento: string) => chamarApi<{ id: string; url: string; status: string }>('asaas-cobranca', { lancamento, acao: 'criar' })
export const cancelarNoAsaas = (lancamento: string) => chamarApi<{ ok: true }>('asaas-cobranca', { lancamento, acao: 'cancelar' })

// ---------------------------------------------------------------- webhooks
export type Webhook = { id: string; url: string; description: string; events: string[]; active: boolean; failures: number; created_at: string }
export type Entrega = { id: string; endpoint_id: string; event: string; status: 'pendente' | 'enviando' | 'ok' | 'falhou'; attempts: number; response_status: number | null; error: string; created_at: string }
export const listarWebhooks = async (org: string) =>
  (verificar(await supabase.from('webhook_endpoints').select('id,url,description,events,active,failures,created_at').eq('organization_id', org).order('created_at')) ?? []) as Webhook[]
export const listarEntregas = async (org: string) =>
  (verificar(await supabase.from('webhook_deliveries').select('id,endpoint_id,event,status,attempts,response_status,error,created_at').eq('organization_id', org).order('created_at', { ascending: false }).limit(30)) ?? []) as Entrega[]
export const salvarWebhook = async (org: string, w: { id?: string; url: string; description: string; events: string[]; active: boolean }) =>
  verificar(await supabase.rpc('webhook_save', { _org: org, _id: w.id ?? null, _url: w.url, _description: w.description, _events: w.events, _active: w.active })) as { id: string; segredo?: string }
export const trocarSegredo = async (id: string) => verificar(await supabase.rpc('webhook_rotate_secret', { _id: id })) as string
export const excluirWebhook = async (id: string) => verificar(await supabase.rpc('webhook_delete', { _id: id }))
export const testarWebhook = async (id: string) => verificar(await supabase.rpc('webhook_test', { _id: id }))

// ---------------------------------------------------------------- entrada de leads
export const gerarTokenLeads = async (org: string) => verificar(await supabase.rpc('inbound_token_new', { _org: org })) as string
export const revogarTokenLeads = async (org: string) => verificar(await supabase.rpc('inbound_token_revoke', { _org: org }))

// ---------------------------------------------------------------- tokens pessoais (MCP)
export type TokenApi = { id: string; user_id: string; name: string; prefix: string; can_write: boolean; expires_at: string | null; last_used_at: string | null; revoked_at: string | null; created_at: string }
export const listarTokens = async (org: string) =>
  (verificar(await supabase.from('api_tokens').select('id,user_id,name,prefix,can_write,expires_at,last_used_at,revoked_at,created_at').eq('organization_id', org).order('created_at', { ascending: false })) ?? []) as TokenApi[]
export const criarToken = async (org: string, nome: string, escrita: boolean, dias: number | null) =>
  verificar(await supabase.rpc('api_token_create', { _org: org, _name: nome, _write: escrita, _days: dias })) as string
export const revogarToken = async (id: string) => verificar(await supabase.rpc('api_token_revoke', { _id: id }))

// ---------------------------------------------------------------- exportação contábil
export async function linhasContabeis(org: string, de: string, ate: string): Promise<LinhaContabil[]> {
  const r = verificar(await supabase.from('finance_entries')
    .select('kind,description,category,amount,due_date,paid_date,paid_amount,party,notes,clients(company),finance_accounts(name)')
    .eq('organization_id', org).gte('due_date', de).lte('due_date', ate).order('due_date')) as unknown as
    (Omit<LinhaContabil, 'cliente' | 'conta'> & { clients: { company: string } | null; finance_accounts: { name: string } | null })[]
  return (r ?? []).map(({ clients, finance_accounts, ...l }) => ({ ...l, amount: Number(l.amount), paid_amount: l.paid_amount === null ? null : Number(l.paid_amount), cliente: clients?.company ?? null, conta: finance_accounts?.name ?? null }))
}

// ---------------------------------------------------------------- assinatura de contratos
export type Signatario = {
  id: string; name: string; email: string; document: string; role: PapelAssinatura; expires_at: string; viewed_at: string | null; signed_at: string | null
  signed_name: string | null; signed_document: string | null; signed_ip: string | null; signed_user_agent: string | null; document_hash: string | null; revoked_at: string | null; created_at: string
}
export const listarSignatarios = async (contrato: string) =>
  (verificar(await supabase.from('contract_signers').select('id,name,email,document,role,expires_at,viewed_at,signed_at,signed_name,signed_document,signed_ip,signed_user_agent,document_hash,revoked_at,created_at')
    .eq('contract_id', contrato).order('created_at')) ?? []) as Signatario[]
export const adicionarSignatario = async (contrato: string, s: { nome: string; email: string; documento: string; papel: PapelAssinatura; dias: number }) =>
  verificar(await supabase.rpc('contract_add_signer', { _contract: contrato, _name: s.nome, _email: s.email, _document: s.documento, _role: s.papel, _days: s.dias })) as string
export const revogarSignatario = async (id: string) => verificar(await supabase.rpc('contract_revoke_signer', { _signer: id }))

export type DocumentoContrato = {
  contrato: string; titulo: string; tipo: 'mensal' | 'pontual'; valor_centavos: number; inicio: string; fim: string | null; clausulas: string
  contratada: { nome: string; documento: string }; contratante: { nome: string; documento: string; contato: string }
  signatarios: { nome: string; papel: string; documento: string }[]
}
export type AberturaAssinatura = {
  documento: DocumentoContrato; hash: string
  voce: { nome: string; papel: string; pede_documento: boolean; assinado_em: string | null; expira_em: string }
  assinaturas: { nome: string; papel: string; assinado_em: string | null }[]
}
export const abrirAssinatura = async (token: string) => verificar(await supabase.rpc('signature_open', { _token: token })) as AberturaAssinatura
export const assinar = async (token: string, nome: string, documento: string) =>
  verificar(await supabase.rpc('signature_sign', { _token: token, _name: nome, _document: documento, _accept: true })) as { hash: string; faltam: number }
