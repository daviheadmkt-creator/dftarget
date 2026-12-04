import { describe, expect, it } from 'vitest'
import { csvRelatorio, indicadores, pct, periodo, type Relatorio } from './regras'

const base: Relatorio = {
  de: '2026-11-01', ate: '2026-11-29',
  comercial: { novos: 10, ganhos: 3, ganhos_valor: 450000, perdidos: 1, origens: [{ origem: 'Instagram', novos: 6, ganhos: 2 }], motivos_perda: [{ motivo: 'Preço', n: 1 }], por_responsavel: [] },
  operacao: { concluidas: 20, no_prazo: 15, criadas: 25, por_pessoa: [{ user_id: 'u1', concluidas: 20, no_prazo: 15 }], projetos_concluidos: 2 },
  criativos: { decididos: 8, aprovados_primeira: 6, ajustes: 2, reprovados: 0, publicados: 5, versoes_media: 1.4 },
  trafego: { total: { investimento: 100000, impressoes: 50000, cliques: 1000, leads: 40, vendas: 4, receita: 300000 }, campanhas: [{ id: 'c', nome: '=Leads', plataforma: 'meta', client_id: 'k', investimento: 100000, impressoes: 50000, cliques: 1000, leads: 40, vendas: 4, receita: 300000 }] },
  financeiro: { receitas: 800000, despesas: 300000, por_categoria: [], por_mes: [], inadimplencia: [{ client_id: 'k', cliente: 'Padaria', valor: 50000, cobrancas: 1 }] },
}

describe('relatórios', () => {
  it('períodos prontos a partir de hoje', () => {
    expect(periodo('mes', '2026-11-29')).toEqual({ de: '2026-11-01', ate: '2026-11-29' })
    expect(periodo('mes_passado', '2026-01-15')).toEqual({ de: '2025-12-01', ate: '2025-12-31' })
    expect(periodo('30d', '2026-03-01')).toEqual({ de: '2026-01-31', ate: '2026-03-01' })
    expect(periodo('trimestre', '2026-11-29')).toEqual({ de: '2026-10-01', ate: '2026-11-29' })
    expect(periodo('ano', '2026-11-29')).toEqual({ de: '2026-01-01', ate: '2026-11-29' })
  })
  it('indicadores derivados', () => {
    const i = indicadores(base)
    expect(i).toMatchObject({ conversao: 75, ticket: 150000, noPrazo: 75, aprovacaoPrimeira: 75, cpl: 2500, resultado: 500000, margem: 62.5 })
    expect(i.roas).toBe(3)
    expect(i.ctr).toBe(2)
    expect(pct(1, 0)).toBeNull()
    expect(indicadores({ ...base, financeiro: null }).resultado).toBeNull()
  })
  it('CSV em seções, com fórmulas neutralizadas e sem financeiro para quem não tem acesso', () => {
    const csv = csvRelatorio(base, () => 'Elisa', () => 'Padaria')
    expect(csv.startsWith('﻿"Relatório";"2026-11-01 a 2026-11-29"')).toBe(true)
    expect(csv).toContain(`"'=Leads";"Meta Ads";"Padaria";"1000,00"`)
    expect(csv).toContain('"Resultado (R$)";"5000,00"')
    expect(csvRelatorio({ ...base, financeiro: null }, () => '', () => '')).not.toContain('FINANCEIRO')
  })
})
