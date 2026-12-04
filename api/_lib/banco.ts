/**
 * Acesso ao banco usado pelo assistente. Interface pequena para que as ferramentas possam ser
 * testadas com um banco falso; a implementação real usa o Supabase com o login (JWT) de quem
 * pergunta, então as políticas de segurança (RLS) valem exatamente como nas telas.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

export type Filtro = ['eq' | 'neq' | 'lt' | 'lte' | 'gte' | 'ilike' | 'in' | 'is', string, unknown]
export type OpcoesLista = { filtros?: Filtro[]; ordem?: [coluna: string, crescente: boolean]; limite?: number }

export interface Banco {
  rpc<T = unknown>(fn: string, args: Record<string, unknown>): Promise<T>
  listar<T = Record<string, unknown>>(tabela: string, colunas: string, opcoes?: OpcoesLista): Promise<T[]>
  inserir<T = Record<string, unknown>>(tabela: string, linha: Record<string, unknown>, colunas: string): Promise<T>
  atualizar<T = Record<string, unknown>>(tabela: string, id: string, campos: Record<string, unknown>, colunas: string): Promise<T | null>
}

const falhou = (e: { message: string } | null) => {
  if (e) throw new Error(e.message)
}

export function bancoSupabase(sb: SupabaseClient): Banco {
  return {
    async rpc(fn, args) {
      const { data, error } = await sb.rpc(fn, args)
      falhou(error)
      return data
    },
    async listar(tabela, colunas, opcoes = {}) {
      let q = sb.from(tabela).select(colunas)
      for (const [op, col, valor] of opcoes.filtros ?? []) {
        if (op === 'in') q = q.in(col, valor as unknown[])
        else if (op === 'is') q = q.is(col, valor as null)
        else if (op === 'eq') q = q.eq(col, valor as never)
        else if (op === 'neq') q = q.neq(col, valor as never)
        else if (op === 'lt') q = q.lt(col, valor as never)
        else if (op === 'lte') q = q.lte(col, valor as never)
        else if (op === 'gte') q = q.gte(col, valor as never)
        else q = q.ilike(col, valor as string)
      }
      if (opcoes.ordem) q = q.order(opcoes.ordem[0], { ascending: opcoes.ordem[1], nullsFirst: false })
      const { data, error } = await q.limit(opcoes.limite ?? 50)
      falhou(error)
      return (data ?? []) as never[]
    },
    async inserir(tabela, linha, colunas) {
      const { data, error } = await sb.from(tabela).insert(linha).select(colunas).single()
      falhou(error)
      return data as never
    },
    async atualizar(tabela, id, campos, colunas) {
      const { data, error } = await sb.from(tabela).update(campos).eq('id', id).select(colunas).maybeSingle()
      falhou(error)
      return data as never
    },
  }
}
