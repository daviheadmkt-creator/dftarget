import { createClient, type PostgrestError } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseConfigurado = Boolean(url && anonKey && !url.includes('SEU-PROJETO'))

/**
 * Modo visualização: somente em desenvolvimento e SEM banco configurado.
 * Permite navegar pelas telas; leituras voltam vazias e gravações são recusadas.
 * Desliga automaticamente quando o Supabase é configurado em .env.local.
 */
export const modoVisualizacao = !supabaseConfigurado && import.meta.env.DEV
export const MSG_VISUALIZACAO = 'Modo visualização: conecte o banco de dados para salvar.'

const AGENCIA_VISUAL = { id: 'visualizacao', name: 'DFTARGET (visualização)', document: '', email: '', phone: '', monthly_revenue_goal: 0 }

const fetchVisualizacao: typeof fetch = async (entrada, init) => {
  const metodo = (init?.method ?? (entrada instanceof Request ? entrada.method : 'GET')).toUpperCase()
  const endereco = entrada instanceof Request ? entrada.url : String(entrada)
  const cabecalhos = new Headers(init?.headers ?? (entrada instanceof Request ? entrada.headers : undefined))
  const json = { 'Content-Type': 'application/json' }
  const leituraRpc = /\/rest\/v1\/rpc\/(organization_team|is_system_admin|can_create_workspace|accept_pending_invites|accept_portal_invites|account_balances)/.test(endereco)
  if (endereco.includes('/rest/v1/') && (metodo === 'GET' || metodo === 'HEAD' || leituraRpc)) {
    const umRegistro = cabecalhos.get('Accept')?.includes('vnd.pgrst.object')
    const corpo = umRegistro ? JSON.stringify(endereco.includes('/organizations') ? AGENCIA_VISUAL : null) : /is_system_admin|can_create_workspace/.test(endereco) ? 'false' : /accept_pending/.test(endereco) ? '0' : '[]'
    return new Response(metodo === 'HEAD' ? null : corpo, { status: 200, headers: { ...json, 'Content-Range': '*/0' } })
  }
  return new Response(JSON.stringify({ message: MSG_VISUALIZACAO, code: 'VISUALIZACAO' }), { status: 503, headers: json })
}

export const supabase = createClient(url ?? 'http://localhost:54321', anonKey ?? 'nao-configurado', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
  ...(modoVisualizacao ? { global: { fetch: fetchVisualizacao } } : {}),
})

/** Lança o erro do Supabase ou devolve os dados. */
export function verificar<T>(r: { data: T; error: PostgrestError | null }): T {
  if (r.error) throw r.error
  return r.data
}

/** Traduz erros do PostgreSQL/PostgREST em mensagens claras para o usuário. */
export function mensagemErro(erro: unknown): string {
  const e = erro as Partial<PostgrestError> & { message?: string }
  const msg = e?.message ?? ''
  switch (e?.code) {
    case '23505':
      return 'Já existe um registro com estes dados.'
    case '23514':
      return 'Algum campo não atende às regras de validação.'
    case '23503':
      return 'Registro vinculado a outro cadastro inexistente ou em uso.'
    case '22023':
    case 'P0001':
      return msg || 'Dados inválidos.'
    case '42501':
      // mensagens de regra de negócio são exibidas; as técnicas do banco, não
      if (msg && !/permission denied|row-level security|violates/i.test(msg)) return msg
      return 'Você não tem permissão para executar esta operação.'
    case 'PGRST116':
      return 'Registro não encontrado.'
  }
  if (e?.code === 'VISUALIZACAO') return MSG_VISUALIZACAO
  if (msg.includes('row-level security')) return 'Você não tem permissão para executar esta operação.'
  if (msg.includes('Failed to fetch')) return 'Sem conexão com o servidor. Verifique sua internet.'
  return msg || 'Ocorreu um erro inesperado.'
}
