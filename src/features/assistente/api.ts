import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/AuthProvider'
import { chamarApi } from '@/lib/servidor'
import { modoVisualizacao, supabase, verificar } from '@/lib/supabase'
import type { Acao, MsgChat } from './regras'

export type RespostaIA = { texto: string; acoes: Acao[] }
export type CotaIA = { ativo: boolean; limite: number; usado: number; liberado: boolean }
export type UsoIA = { usado: number; pessoas: { user_id: string; nome: string; pedidos: number; tokens: number; acoes: number }[] }

/** chama a função do servidor com o login atual (a chave da IA nunca chega ao navegador) */
async function chamar(corpo: Record<string, unknown>): Promise<RespostaIA> {
  if (modoVisualizacao) throw new Error('Modo visualização: conecte o banco de dados e ative a chave da IA para usar o assistente.')
  const j = await chamarApi<Partial<RespostaIA>>('assistente', corpo)
  return { texto: j.texto ?? '', acoes: j.acoes ?? [] }
}

export const perguntar = (org: string, mensagens: Pick<MsgChat, 'papel' | 'texto'>[]) => chamar({ org, modo: 'conversa', mensagens })
export const analisarRelatorio = (org: string, periodo: { de: string; ate: string; cliente_id?: string | null }) => chamar({ org, modo: 'relatorio', periodo })

export const chavesIA = { cota: (org: string) => ['ia-cota', org] as const, uso: (org: string) => ['ia-uso', org] as const }

export function useCotaIA() {
  const { org, pode } = useAuth()
  return useQuery({
    queryKey: chavesIA.cota(org),
    enabled: Boolean(org) && pode.interno && !modoVisualizacao,
    queryFn: async () => verificar(await supabase.rpc('ai_quota', { _org: org })) as CotaIA,
    staleTime: 60_000,
  })
}

export async function lerUsoIA(org: string) {
  return verificar(await supabase.rpc('ai_usage_summary', { _org: org })) as UsoIA
}
export async function lerConfigIA(org: string) {
  return verificar(await supabase.from('organizations').select('ai_enabled,ai_monthly_tokens').eq('id', org).single()) as { ai_enabled: boolean; ai_monthly_tokens: number }
}
export async function salvarConfigIA(org: string, d: { ai_enabled: boolean; ai_monthly_tokens: number }) {
  verificar(await supabase.from('organizations').update(d).eq('id', org))
}
