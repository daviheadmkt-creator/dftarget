import { describe, expect, it } from 'vitest'
import { lerResultadosColados, metricas, pendencias, secoes, somar, type RascunhoBase } from './regras'

const base: RascunhoBase = { platform: 'meta', name: 'Leads', campaign_type: '', budget: 5000, start_date: '2026-12-01', end_date: null, ad_account: 'act_1', client_id: 'c', fields: {} }

describe('rascunho', () => {
  it('Meta exige conjunto, página, textos e o destino escolhido', () => {
    expect(pendencias(base)).toEqual(['Nome do conjunto', 'Página do Facebook', 'Texto principal', 'Título', 'URL de destino'])
    const ok = { ...base, fields: { adset: 'A', page: 'P', primaryText: 'T', headline: 'H', destination: 'WhatsApp', whatsapp: '11999' } }
    expect(pendencias(ok)).toEqual([])
  })
  it('Google Pesquisa exige palavras-chave e 3 títulos; URL precisa ser http(s)', () => {
    const g = { ...base, platform: 'google' as const, campaign_type: 'Pesquisa', fields: { url: 'site.com' } }
    const p = pendencias(g)
    expect(p).toContain('Palavras-chave')
    expect(p).toContain('Título 3')
    expect(p).toContain('URL deve começar com https://')
  })
  it('valida orçamento e datas', () => {
    expect(pendencias({ ...base, budget: 0, end_date: '2026-11-01' })).toEqual(expect.arrayContaining(['Orçamento maior que zero', 'Término depois do início']))
  })
  it('as seções mudam com o tipo de campanha do Google', () => {
    const chaves = (t: string) => secoes('google', t).flatMap((s) => s.campos.map((c) => c.chave))
    expect(chaves('Pesquisa')).toContain('keywords')
    expect(chaves('Shopping')).toContain('merchant')
    expect(chaves('Shopping')).not.toContain('keywords')
  })
})

describe('métricas', () => {
  it('calcula CTR, CPC, CPM, CPL e ROAS sem dividir por zero', () => {
    const t = somar([{ spend: 10000, impressions: 5000, clicks: 100, leads: 8, revenue: 40000 }, { spend: 5000, impressions: 5000, clicks: 50, leads: 2 }])
    expect(t).toEqual({ spend: 15000, impressions: 10000, clicks: 150, leads: 10, sales: 0, revenue: 40000 })
    const m = metricas(t)
    expect(m.ctr).toBeCloseTo(1.5)
    expect(m.cpc).toBe(100)
    expect(m.cpm).toBe(1500)
    expect(m.cpl).toBe(1500)
    expect(m.roas).toBeCloseTo(2.667, 2)
    expect(metricas(somar([])).cpl).toBeNull()
  })
  it('lê resultados colados da planilha (com cabeçalho, ; ou tab, DD/MM/AAAA)', () => {
    const r = lerResultadosColados('Data;Investimento;Impressões;Cliques;Leads\n01/11/2026;1.234,56;10.000;250;12\n2026-11-02\t50\t100\t200\t1\nxx;1;1;1;1\n')
    expect(r.linhas[0]).toEqual({ day: '2026-11-01', spend: 123456, impressions: 10000, clicks: 250, leads: 12, sales: 0, revenue: 0 })
    expect(r.erros).toEqual(['Linha 3: mais cliques que impressões.', 'Linha 4: data inválida "xx".'])
  })
})
