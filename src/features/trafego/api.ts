import { supabase, verificar } from '@/lib/supabase'
import type { PlataformaAds, StatusCampanha, Totais } from './regras'

export interface Campanha {
  id: string
  client_id: string
  creative_id: string | null
  platform: PlataformaAds
  name: string
  objective: string
  campaign_type: string
  status: StatusCampanha
  budget_type: 'diario' | 'total'
  budget: number
  start_date: string | null
  end_date: string | null
  ad_account: string
  fields: Record<string, string>
  owner_id: string | null
  notes: string
  launched_at: string | null
  updated_at: string
  ad_results: (Totais & { day: string })[]
}
export type DadosCampanha = Omit<Campanha, 'id' | 'launched_at' | 'updated_at' | 'ad_results'>
export type Resultado = Totais & { id: string; day: string }

export const chavesAds = {
  lista: (org: string) => ['ads', org] as const,
  resultados: (id: string) => ['ads-resultados', id] as const,
}

const num = (r: Totais & { day: string }) => ({ ...r, spend: Number(r.spend), impressions: Number(r.impressions), clicks: Number(r.clicks), leads: Number(r.leads), sales: Number(r.sales), revenue: Number(r.revenue) })

export async function listarCampanhas(org: string): Promise<Campanha[]> {
  const r = verificar(
    await supabase
      .from('ad_campaigns')
      .select('id,client_id,creative_id,platform,name,objective,campaign_type,status,budget_type,budget,start_date,end_date,ad_account,fields,owner_id,notes,launched_at,updated_at,ad_results(day,spend,impressions,clicks,leads,sales,revenue)')
      .eq('organization_id', org)
      .order('updated_at', { ascending: false }),
  ) as unknown as Campanha[]
  return (r ?? []).map((c) => ({ ...c, budget: Number(c.budget), fields: c.fields ?? {}, ad_results: (c.ad_results ?? []).map(num) }))
}

export async function salvarCampanha(org: string, dados: DadosCampanha, id?: string) {
  if (id) {
    const { client_id: _c, platform: _p, ...resto } = dados
    verificar(await supabase.from('ad_campaigns').update(resto).eq('id', id))
    return id
  }
  const r = verificar(await supabase.from('ad_campaigns').insert({ ...dados, organization_id: org }).select('id').single()) as { id: string }
  return r.id
}

export async function mudarStatus(id: string, status: StatusCampanha) {
  verificar(await supabase.from('ad_campaigns').update({ status }).eq('id', id))
}

export async function excluirCampanha(id: string) {
  const r = verificar(await supabase.from('ad_campaigns').delete().eq('id', id).select('id'))
  if (!r?.length) throw new Error('Só rascunhos sem resultados lançados podem ser excluídos. Encerre a campanha.')
}

export async function listarResultados(id: string): Promise<Resultado[]> {
  const r = verificar(await supabase.from('ad_results').select('id,day,spend,impressions,clicks,leads,sales,revenue').eq('campaign_id', id).order('day', { ascending: false })) as Resultado[]
  return (r ?? []).map((x) => ({ ...num(x), id: x.id }))
}

/** Grava (ou substitui) os resultados de cada dia. */
export async function gravarResultados(org: string, campanha: string, linhas: (Totais & { day: string })[]) {
  if (!linhas.length) return
  verificar(await supabase.from('ad_results').upsert(linhas.map((l) => ({ ...l, organization_id: org, campaign_id: campanha })), { onConflict: 'campaign_id,day' }))
}

export async function excluirResultado(id: string) {
  verificar(await supabase.from('ad_results').delete().eq('id', id))
}
