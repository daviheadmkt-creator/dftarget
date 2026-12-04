import { describe, expect, it } from 'vitest'
import { atrasada, contagemTarefas, diaHoraSP, gradeMes, montarAgenda, ordenarTarefas, progresso, projetoAtrasado, somarMes, type TarefaBase } from './regras'

const t = (p: Partial<TarefaBase & { id: string }>) => ({ id: 'x', stage: 'a_fazer', due_date: null, priority: 'normal', ...p }) as TarefaBase & { id: string }

describe('tarefas', () => {
  it('atrasada só se o prazo passou e não está concluída', () => {
    expect(atrasada(t({ due_date: '2026-03-01' }), '2026-03-02')).toBe(true)
    expect(atrasada(t({ due_date: '2026-03-02' }), '2026-03-02')).toBe(false)
    expect(atrasada(t({ due_date: '2026-03-01', stage: 'concluida' }), '2026-03-02')).toBe(false)
    expect(atrasada(t({}), '2026-03-02')).toBe(false)
  })
  it('conta abertas, em andamento, atrasadas e concluídas', () => {
    expect(contagemTarefas([t({ stage: 'em_andamento', due_date: '2026-01-01' }), t({ stage: 'concluida' }), t({})], '2026-02-01')).toEqual({ abertas: 2, andamento: 1, atrasadas: 1, concluidas: 1 })
  })
  it('ordena por abertas, prioridade e prazo', () => {
    const r = ordenarTarefas([
      t({ id: 'feita', stage: 'concluida', priority: 'urgente' }),
      t({ id: 'normal-sem-prazo' }),
      t({ id: 'normal-cedo', due_date: '2026-01-01' }),
      t({ id: 'urgente', priority: 'urgente', due_date: '2026-09-01' }),
    ])
    expect(r.map((x) => (x as { id: string }).id)).toEqual(['urgente', 'normal-cedo', 'normal-sem-prazo', 'feita'])
  })
})

describe('projetos', () => {
  it('progresso pelas tarefas concluídas', () => {
    expect(progresso([])).toBe(0)
    expect(progresso([{ stage: 'concluida' }, { stage: 'a_fazer' }, { stage: 'concluida' }])).toBe(67)
  })
  it('atraso ignora concluídos e cancelados', () => {
    expect(projetoAtrasado({ status: 'em_andamento', due_date: '2026-01-01' }, '2026-02-01')).toBe(true)
    expect(projetoAtrasado({ status: 'concluido', due_date: '2026-01-01' }, '2026-02-01')).toBe(false)
  })
})

describe('agenda', () => {
  it('converte para o horário de São Paulo (inclusive virada de dia)', () => {
    expect(diaHoraSP('2026-12-02T13:00:00Z')).toEqual({ dia: '2026-12-02', hora: '10:00' })
    expect(diaHoraSP('2026-12-03T01:30:00Z')).toEqual({ dia: '2026-12-02', hora: '22:30' })
    expect(diaHoraSP('2026-12-03T03:00:00Z')).toEqual({ dia: '2026-12-03', hora: '00:00' })
    // ida e volta do horário digitado (UTC-3 fixo, sem horário de verão)
    expect(diaHoraSP(new Date('2026-12-02T09:00:00-03:00').toISOString())).toEqual({ dia: '2026-12-02', hora: '09:00' })
  })
  it('junta eventos, prazos de tarefas, entregas de projetos e atividades do CRM, em ordem', () => {
    const itens = montarAgenda({
      eventos: [{ id: '1', title: 'Kickoff', kind: 'reuniao', starts_at: '2026-12-02T13:00:00Z', all_day: false }],
      tarefas: [{ id: '2', title: 'Posts', due_date: '2026-12-01', stage: 'a_fazer' }, { id: '3', title: 'Sem prazo', due_date: null, stage: 'a_fazer' }],
      projetos: [{ id: '4', name: 'Site', due_date: '2026-12-02', status: 'em_andamento' }, { id: '5', name: 'Cancelado', due_date: '2026-12-02', status: 'cancelado' }],
      atividades: [{ id: '6', deal_id: 'd', type: 'Ligação', description: 'Follow-up', due_at: '2026-12-02T12:00:00Z', done_at: null }],
    })
    expect(itens.map((i) => [i.dia, i.hora, i.origem])).toEqual([
      ['2026-12-01', '', 'tarefa'],
      ['2026-12-02', '', 'projeto'],
      ['2026-12-02', '09:00', 'crm'],
      ['2026-12-02', '10:00', 'evento'],
    ])
  })
  it('grade do mês começa no domingo e cobre o mês inteiro', () => {
    const g = gradeMes('2026-12')
    expect(g[0][0]).toEqual({ dia: '2026-11-29', doMes: false })
    expect(g.flat().filter((d) => d.doMes)).toHaveLength(31)
    expect(g.every((s) => s.length === 7)).toBe(true)
    expect(gradeMes('2026-02').flat().filter((d) => d.doMes)).toHaveLength(28)
  })
  it('navega meses virando o ano', () => {
    expect(somarMes('2026-12', 1)).toBe('2027-01')
    expect(somarMes('2026-01', -1)).toBe('2025-12')
  })
})

import { datasBarra, diasEntre, janelaGantt, posicaoBarra, somarDiasIso } from './regras'

describe('gantt', () => {
  it('datas da barra usam início/prazo e ignoram itens sem data', () => {
    expect(datasBarra({ id: '1', titulo: '', inicio: '2026-12-01', fim: '2026-12-05' })).toEqual({ inicio: '2026-12-01', fim: '2026-12-05' })
    expect(datasBarra({ id: '1', titulo: '', inicio: null, fim: '2026-12-05' })).toEqual({ inicio: '2026-12-05', fim: '2026-12-05' })
    expect(datasBarra({ id: '1', titulo: '', inicio: null, fim: null })).toBeNull()
  })
  it('janela inclui hoje e a folga; posição em %', () => {
    const j = janelaGantt([{ id: '1', titulo: '', inicio: '2026-12-10', fim: '2026-12-12' }], '2026-12-05', 0)
    expect(j).toEqual({ de: '2026-12-05', ate: '2026-12-12', dias: 8 })
    expect(posicaoBarra({ inicio: '2026-12-10', fim: '2026-12-12' }, j)).toEqual({ esquerda: 62.5, largura: 37.5 })
    expect(diasEntre('2026-02-27', '2026-03-01')).toBe(2)
    expect(somarDiasIso('2026-12-31', 1)).toBe('2027-01-01')
  })
})
