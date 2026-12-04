import { useMemo } from 'react'
import { data } from '@/lib/format'
import { cn } from '@/lib/utils'
import { datasBarra, diasEntre, janelaGantt, posicaoBarra, somarDiasIso, type ItemGantt } from './regras'

export interface LinhaGantt extends ItemGantt {
  /** cabeçalho de grupo (ex.: fase) */
  grupo?: boolean
  cor: string
  concluido?: boolean
  atrasado?: boolean
  detalhe?: string
  onAbrir?: () => void
}

const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** Gráfico de Gantt: uma linha por item, barras do início ao prazo, linha do dia de hoje. */
export function Gantt({ linhas, hoje, vazio = 'Nada com datas para mostrar.' }: { linhas: LinhaGantt[]; hoje: string; vazio?: string }) {
  const comData = linhas.filter((l) => l.grupo || datasBarra(l))
  const j = useMemo(() => janelaGantt(linhas, hoje), [linhas, hoje])
  const larguraDia = j.dias > 120 ? 10 : j.dias > 60 ? 16 : 28
  const semDatas = linhas.filter((l) => !l.grupo && !datasBarra(l))
  if (!comData.some((l) => !l.grupo)) return <p className="py-6 text-center text-sm text-muted-foreground">{vazio}</p>

  const dias = Array.from({ length: j.dias }, (_, i) => somarDiasIso(j.de, i))
  const meses: { rotulo: string; dias: number }[] = []
  for (const d of dias) {
    const r = `${MESES[Number(d.slice(5, 7)) - 1]}/${d.slice(2, 4)}`
    if (meses.at(-1)?.rotulo === r) meses.at(-1)!.dias++
    else meses.push({ rotulo: r, dias: 1 })
  }
  const hojePos = posicaoBarra({ inicio: hoje, fim: hoje }, j)
  const largura = j.dias * larguraDia

  return (
    <div className="space-y-2">
      <div className="flex overflow-hidden rounded-lg border">
        <div className="w-56 shrink-0 border-r bg-card">
          <div className="h-12 border-b" />
          {comData.map((l) => (
            <button key={l.id} type="button" onClick={l.onAbrir} disabled={!l.onAbrir}
              className={cn('flex h-9 w-full items-center gap-2 truncate border-b px-3 text-left text-xs', l.grupo ? 'bg-muted/50 font-semibold' : 'hover:bg-muted/40', l.concluido && 'text-muted-foreground line-through')}>
              <span className="truncate">{l.titulo}</span>
            </button>
          ))}
        </div>
        <div className="min-w-0 flex-1 overflow-x-auto">
          <div style={{ width: largura }} className="relative">
            <div className="flex h-6 border-b text-[10px] text-muted-foreground">
              {meses.map((m, i) => <div key={i} style={{ width: m.dias * larguraDia }} className="truncate border-r px-1 leading-6">{m.rotulo}</div>)}
            </div>
            <div className="flex h-6 border-b text-[10px] text-muted-foreground">
              {dias.map((d) => {
                const fds = [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay())
                return <div key={d} style={{ width: larguraDia }} className={cn('shrink-0 text-center leading-6', fds && 'bg-muted/40')}>{larguraDia >= 16 || d.endsWith('01') ? Number(d.slice(8)) : ''}</div>
              })}
            </div>
            <div className="pointer-events-none absolute bottom-0 top-12 z-10 w-px bg-destructive" style={{ left: `calc(${hojePos.esquerda}% + ${larguraDia / 2}px)` }} title="Hoje" />
            {comData.map((l) => {
              const d = datasBarra(l)
              const p = d && posicaoBarra(d, j)
              return (
                <div key={l.id} className={cn('relative h-9 border-b', l.grupo && 'bg-muted/50')}>
                  {p && d && (
                    <button type="button" onClick={l.onAbrir} disabled={!l.onAbrir}
                      title={`${l.titulo}: ${data(d.inicio)} a ${data(d.fim)} (${diasEntre(d.inicio, d.fim) + 1} dia(s))${l.detalhe ? ` · ${l.detalhe}` : ''}`}
                      className={cn('absolute top-1.5 flex h-6 items-center overflow-hidden rounded-[4px] px-1.5 text-[10px] font-medium text-white', l.cor,
                        l.grupo && 'top-3 h-3 opacity-60', l.concluido && 'opacity-50', l.atrasado && 'ring-2 ring-destructive ring-offset-1')}
                      style={{ left: `${p.esquerda}%`, width: `max(${p.largura}%, 6px)` }}>
                      {!l.grupo && larguraDia * (diasEntre(d.inicio, d.fim) + 1) > 60 && <span className="truncate">{l.detalhe ?? ''}</span>}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
      <p className="text-[11px] text-muted-foreground">Linha vermelha = hoje · contorno vermelho = atrasada · barra clara = concluída{semDatas.length ? ` · ${semDatas.length} sem datas (não aparecem)` : ''}</p>
    </div>
  )
}
