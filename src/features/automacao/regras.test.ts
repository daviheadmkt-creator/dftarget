import { describe, expect, it } from 'vitest'
import { acoesPermitidas, aplicarTexto, descrever, MODELOS_PROCESSO, validarRegra, type Regra } from './regras'

describe('automação', () => {
  it('ações de tarefa só em gatilhos de tarefa; criar projeto só em venda/proposta', () => {
    expect(acoesPermitidas('tarefa_etapa')).toContain('mover_etapa')
    expect(acoesPermitidas('negocio_etapa')).not.toContain('mover_etapa')
    expect(acoesPermitidas('negocio_etapa')).toContain('criar_projeto')
    expect(acoesPermitidas('tarefa_criada')).not.toContain('criar_projeto')
  })
  it('descreve a regra em português', () => {
    const r: Regra = { name: 'x', active: true, trigger_type: 'tarefa_etapa', trigger_config: { etapa: 'em_revisao' }, actions: [{ tipo: 'notificar', user_ids: ['gerente'] }, { tipo: 'mover_etapa', etapa: 'em_andamento' }] }
    expect(descrever(r)).toBe('Quando uma tarefa mudar de etapa para "Em revisão", avisar o gerente do projeto e mover para "Em andamento".')
  })
  it('valida antes de salvar', () => {
    const r: Regra = { name: '', active: true, trigger_type: 'negocio_etapa', trigger_config: {}, actions: [{ tipo: 'mover_etapa' }, { tipo: 'criar_tarefa' }] }
    expect(validarRegra(r)).toEqual(['Dê um nome à regra.', '"Mover a tarefa de etapa" não combina com este gatilho.', 'Escolha a etapa de destino.', 'Informe o título da tarefa a criar.'])
  })
  it('substitui variáveis e os modelos prontos são válidos (exceto pessoas a escolher)', () => {
    expect(aplicarTexto('Ajustes: {{titulo}} — {{cliente}}', { titulo: 'Post', cliente: 'Sol' })).toBe('Ajustes: Post — Sol')
    for (const m of MODELOS_PROCESSO) expect(validarRegra({ ...m.regra, active: true })).toEqual([])
  })
})
