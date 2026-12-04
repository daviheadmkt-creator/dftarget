import { modoVisualizacao, supabase } from './supabase'

/** Chama uma função do servidor (pasta api/) com o login atual. Segredos nunca passam pelo navegador. */
export async function chamarApi<T>(rota: string, corpo: Record<string, unknown>): Promise<T> {
  if (modoVisualizacao) throw new Error('Modo visualização: conecte o banco de dados para usar esta função.')
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Faça login novamente.')
  let r: Response
  try {
    r = await fetch(`/api/${rota}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(corpo),
    })
  } catch {
    throw new Error('Sem conexão com o servidor.')
  }
  const j = (await r.json().catch(() => ({}))) as T & { erro?: string }
  if (!r.ok) throw new Error(j.erro ?? 'O servidor não respondeu.')
  return j
}
