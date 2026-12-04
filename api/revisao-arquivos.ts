/**
 * Função serverless (Vercel): URLs temporárias dos arquivos de um link de aprovação.
 *
 * Toda a regra fica no banco: `review_file_paths(token)` só devolve os caminhos dos arquivos
 * das versões enviadas naquele link, e só se ele estiver válido (não expirado, não revogado,
 * aprovador ativo). Esta função apenas assina esses caminhos por 15 minutos, pois o bucket é
 * privado. A chave de serviço fica só no servidor (variável SUPABASE_SERVICE_ROLE_KEY).
 */
import { createClient } from '@supabase/supabase-js'

const VALIDADE_S = 15 * 60
const json = (corpo: unknown, status = 200) =>
  new Response(JSON.stringify(corpo), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })

export async function POST(request: Request): Promise<Response> {
  let token: unknown
  try {
    token = ((await request.json()) as { token?: unknown }).token
  } catch {
    return json({ erro: 'Requisição inválida.' }, 400)
  }
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return json({ erro: 'Link inválido.' }, 400)

  const url = process.env.SUPABASE_URL ?? process.env.VITE_SUPABASE_URL
  const chave = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !chave) return json({ erro: 'Servidor de arquivos não configurado.' }, 503)

  const admin = createClient(url, chave, { auth: { persistSession: false, autoRefreshToken: false } })
  const { data, error } = await admin.rpc('review_file_paths', { _token: token })
  if (error) return json({ erro: 'Não foi possível abrir os arquivos.' }, 500)
  const linhas = (data ?? []) as { file_id: string; storage_path: string }[]
  if (!linhas.length) return json({ urls: {} })

  const caminhos = [...new Set(linhas.map((l) => l.storage_path))]
  const assinadas = await admin.storage.from('criativos').createSignedUrls(caminhos, VALIDADE_S)
  if (assinadas.error) return json({ erro: 'Não foi possível abrir os arquivos.' }, 500)
  const porCaminho = new Map(assinadas.data.map((s) => [s.path, s.signedUrl]))
  const urls = Object.fromEntries(linhas.map((l) => [l.file_id, porCaminho.get(l.storage_path) ?? '']).filter(([, u]) => u))
  return json({ urls, validade_s: VALIDADE_S })
}

export function GET(): Response {
  return json({ erro: 'Use POST.' }, 405)
}
