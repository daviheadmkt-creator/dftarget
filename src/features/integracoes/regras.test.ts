import { describe, expect, it } from 'vitest'
import { csvContabil, documentoValido, exemploMcp, formatarDocumento, nomeEvento, nomeStatusAsaas } from './regras'

describe('integrações: regras', () => {
  it('planilha contábil com ; e vírgula decimal, protegida contra fórmulas', () => {
    const csv = csvContabil([
      { kind: 'receita', description: 'Mensalidade; nov', category: 'Honorários', amount: 150050, due_date: '2026-11-10', paid_date: '2026-11-12', paid_amount: 150050, party: '', cliente: 'Padaria "Sol"', conta: 'Itaú', notes: '' },
      { kind: 'despesa', description: '=HYPERLINK("x")', category: 'Ferramentas', amount: 9900, due_date: '2026-11-20', paid_date: null, paid_amount: null, party: 'Adobe', cliente: null, conta: null, notes: 'linha 1\nlinha 2' },
    ])
    const [cab, l1, l2] = csv.replace('﻿', '').split('\r\n')
    expect(cab).toBe('Tipo;Vencimento;Data de pagamento;Descrição;Cliente/Fornecedor;Categoria;Valor;Valor pago;Conta;Situação;Observações')
    expect(l1).toBe('Receita;10/11/2026;12/11/2026;"Mensalidade; nov";"Padaria ""Sol""";Honorários;1500,50;1500,50;Itaú;Pago;')
    expect(l2).toBe(`Despesa;20/11/2026;;"'=HYPERLINK(""x"")";Adobe;Ferramentas;99,00;;;Em aberto;linha 1 linha 2`)
    expect(csv.startsWith('﻿')).toBe(true)
  })

  it('documentos, nomes e exemplos', () => {
    expect(documentoValido('123.456.789-09')).toBe(true)
    expect(documentoValido('')).toBe(true)
    expect(documentoValido('123')).toBe(false)
    expect(formatarDocumento('12345678000190')).toBe('12.345.678/0001-90')
    expect(nomeEvento('lancamento_pago')).toBe('Pagamento registrado')
    expect(nomeStatusAsaas('PENDING')).toBe('Aguardando pagamento')
    expect(exemploMcp('https://erp.df.com', 'dft_x')).toBe('claude mcp add --transport http dftarget https://erp.df.com/api/mcp --header "Authorization: Bearer dft_x"')
  })
})
