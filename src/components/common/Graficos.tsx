import { useState } from 'react'
import { cn } from '@/lib/utils'

/** Barras horizontais com rótulo e valor sempre visíveis (servem de tabela). Uma única escala. */
export function Barras({ itens, formatar = String, cor = 'bg-primary', vazio = 'Sem dados no período.' }: {
  itens: { rotulo: string; valor: number; detalhe?: string }[]
  formatar?: (v: number) => string
  cor?: string
  vazio?: string
}) {
  if (!itens.length) return <p className="py-4 text-center text-sm text-muted-foreground">{vazio}</p>
  const max = Math.max(1, ...itens.map((i) => i.valor))
  return (
    <ul className="space-y-2.5">
      {itens.map((i) => (
        <li key={i.rotulo} className="text-sm">
          <div className="flex justify-between gap-2">
            <span className="truncate">{i.rotulo}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{formatar(i.valor)}{i.detalhe && <span className="ml-1 text-[11px]">· {i.detalhe}</span>}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-muted">
            <div className={cn('h-full rounded-full', cor)} style={{ width: `${Math.max(i.valor > 0 ? 2 : 0, (i.valor / max) * 100)}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Colunas lado a lado por período (ex.: receita × despesa), mesma escala, legenda e valor no foco. */
export function Colunas({ grupos, series, formatar = String, altura = 180 }: {
  grupos: { rotulo: string; valores: number[] }[]
  series: { nome: string; cor: string }[]
  formatar?: (v: number) => string
  altura?: number
}) {
  const [foco, setFoco] = useState<number | null>(null)
  const max = Math.max(1, ...grupos.flatMap((g) => g.valores))
  return (
    <div>
      <div className="mb-2 flex flex-wrap gap-4 text-xs text-muted-foreground">
        {series.map((s) => <span key={s.nome} className="flex items-center gap-1.5"><span className={cn('size-2.5 rounded-sm', s.cor)} /> {s.nome}</span>)}
      </div>
      <div className="relative flex items-end gap-2 border-b border-border" style={{ height: altura }} onMouseLeave={() => setFoco(null)}>
        {grupos.map((g, i) => (
          <div key={g.rotulo} className="flex h-full flex-1 items-end justify-center gap-0.5" onMouseEnter={() => setFoco(i)}>
            {g.valores.map((v, j) => (
              <div key={j} className={cn('w-full max-w-6 rounded-t-[4px] transition-opacity', series[j].cor, foco !== null && foco !== i && 'opacity-40')}
                style={{ height: `${(v / max) * 100}%`, minHeight: v > 0 ? 2 : 0 }} aria-label={`${g.rotulo} · ${series[j].nome}: ${formatar(v)}`} />
            ))}
          </div>
        ))}
        {foco !== null && (
          <div className="pointer-events-none absolute top-0 z-10 rounded-md border bg-popover p-2 text-xs shadow-lg" style={{ left: `min(${(foco / grupos.length) * 100}%, calc(100% - 11rem))` }}>
            <p className="mb-1 font-medium">{grupos[foco].rotulo}</p>
            {series.map((s, j) => <p key={s.nome} className="flex justify-between gap-4"><span className="text-muted-foreground">{s.nome}</span><span className="tabular-nums">{formatar(grupos[foco].valores[j])}</span></p>)}
          </div>
        )}
      </div>
      <div className="mt-1 flex gap-2">{grupos.map((g) => <span key={g.rotulo} className="flex-1 text-center text-[11px] text-muted-foreground">{g.rotulo}</span>)}</div>
    </div>
  )
}

/** Indicador simples. */
export function Kpi({ rotulo, valor, detalhe, tom }: { rotulo: string; valor: string; detalhe?: React.ReactNode; tom?: 'pos' | 'neg' }) {
  return (
    <div className="rounded-lg bg-card p-4 shadow-card">
      <div className="text-xs text-muted-foreground">{rotulo}</div>
      <div className={cn('mt-1 font-display text-xl font-bold', tom === 'pos' && 'text-success', tom === 'neg' && 'text-destructive')}>{valor}</div>
      {detalhe && <div className="mt-0.5 text-[11px] text-muted-foreground">{detalhe}</div>}
    </div>
  )
}
