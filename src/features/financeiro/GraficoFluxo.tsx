import { useEffect, useRef, useState } from 'react'
import { brl, brlCurto, data } from '@/lib/format'
import type { DiaFluxo } from './regras'

function useLargura() {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(600)
  useEffect(() => {
    if (!ref.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.floor(e.contentRect.width))))
    ro.observe(ref.current)
    return () => ro.disconnect()
  }, [])
  return [ref, w] as const
}

const ESQ = 64, DIR = 12, TOPO = 10, BASE = 22

/** Escala "bonita" com ~4 marcas. */
function marcas(min: number, max: number) {
  if (min === max) { min -= 100; max += 100 }
  const bruto = (max - min) / 4
  const pot = 10 ** Math.floor(Math.log10(bruto))
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * pot).find((p) => p >= bruto) ?? bruto
  const ini = Math.floor(min / passo) * passo
  const fim = Math.ceil(max / passo) * passo
  const r: number[] = []
  for (let v = ini; v <= fim + passo / 2; v += passo) r.push(Math.round(v))
  return r
}

/** Dois painéis com a mesma régua de dias: saldo acumulado (linhas) e movimento diário (barras). Cada painel tem um único eixo. */
export function GraficoFluxo({ fluxo }: { fluxo: DiaFluxo[] }) {
  const [ref, largura] = useLargura()
  const [foco, setFoco] = useState<number | null>(null)
  const n = fluxo.length
  const passoX = (largura - ESQ - DIR) / n
  const xc = (i: number) => ESQ + passoX * (i + 0.5)
  const hoverProps = {
    onMouseMove: (e: React.MouseEvent<SVGSVGElement>) => {
      const x = e.clientX - e.currentTarget.getBoundingClientRect().left
      const i = Math.floor((x - ESQ) / passoX)
      setFoco(i >= 0 && i < n ? i : null)
    },
    onMouseLeave: () => setFoco(null),
  }

  // painel 1 — saldo
  const H1 = 190
  const vals = fluxo.flatMap((d) => [d.realizado, d.previsto])
  const t1 = marcas(Math.min(0, ...vals), Math.max(0, ...vals))
  const y1 = (v: number) => TOPO + (H1 - TOPO - BASE) * (1 - (v - t1[0]) / (t1.at(-1)! - t1[0]))
  const linha = (k: 'realizado' | 'previsto') => fluxo.map((d, i) => `${i ? 'L' : 'M'}${xc(i).toFixed(1)},${y1(d[k]).toFixed(1)}`).join(' ')

  // painel 2 — entradas (acima de zero) e saídas (abaixo)
  const H2 = 150
  const maxMov = Math.max(1, ...fluxo.map((d) => Math.max(d.entradas, d.saidas)))
  const t2 = marcas(-maxMov, maxMov)
  const y2 = (v: number) => TOPO + (H2 - TOPO - BASE) * (1 - (v - t2[0]) / (t2.at(-1)! - t2[0]))
  const larg = Math.max(2, Math.min(14, passoX - 4))
  const d = foco !== null ? fluxo[foco] : null

  const eixoDias = (H: number) =>
    fluxo.map((dd, i) => (i % Math.ceil(n / Math.max(4, Math.floor(largura / 48))) === 0 || i === n - 1 ? (
      <text key={dd.dia} x={xc(i)} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[10px]">{Number(dd.dia.slice(8))}</text>
    ) : null))
  const grade = (ts: number[], y: (v: number) => number) =>
    ts.map((v) => (
      <g key={v}>
        <line x1={ESQ} x2={largura - DIR} y1={y(v)} y2={y(v)} className={v === 0 ? 'stroke-muted-foreground/60' : 'stroke-border'} strokeDasharray={v === 0 ? undefined : '2 3'} />
        <text x={ESQ - 6} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground text-[10px] tabular-nums">{brlCurto(v)}</text>
      </g>
    ))
  const cursor = (H: number) => foco !== null && <line x1={xc(foco)} x2={xc(foco)} y1={TOPO} y2={H - BASE} className="stroke-muted-foreground/50" />

  return (
    <div ref={ref} className="relative rounded-lg bg-card p-4 shadow-card">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Saldo acumulado</p>
        <div className="flex gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><svg width="18" height="6"><line x1="0" x2="18" y1="3" y2="3" className="stroke-primary" strokeWidth="2" /></svg> Realizado</span>
          <span className="flex items-center gap-1.5"><svg width="18" height="6"><line x1="0" x2="18" y1="3" y2="3" className="stroke-primary/60" strokeWidth="2" strokeDasharray="4 3" /></svg> Previsto (com o que está em aberto)</span>
        </div>
      </div>
      <svg width={largura} height={H1} role="img" aria-label="Saldo acumulado realizado e previsto por dia" {...hoverProps}>
        {grade(t1, y1)}
        <path d={linha('previsto')} fill="none" className="stroke-primary/60" strokeWidth="2" strokeDasharray="4 3" />
        <path d={linha('realizado')} fill="none" className="stroke-primary" strokeWidth="2" />
        {cursor(H1)}
        {d && foco !== null && (
          <>
            <circle cx={xc(foco)} cy={y1(d.previsto)} r="4" className="fill-card stroke-primary/60" strokeWidth="2" />
            <circle cx={xc(foco)} cy={y1(d.realizado)} r="4" className="fill-primary stroke-card" strokeWidth="2" />
          </>
        )}
        {eixoDias(H1)}
      </svg>

      <div className="mb-1 mt-4 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Movimento do dia</p>
        <div className="flex gap-4 text-xs text-muted-foreground">
          <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-success" /> Entradas</span>
          <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-destructive" /> Saídas</span>
        </div>
      </div>
      <svg width={largura} height={H2} role="img" aria-label="Entradas e saídas por dia" {...hoverProps}>
        {grade(t2, y2)}
        {fluxo.map((dd, i) => (
          <g key={dd.dia}>
            {dd.entradas > 0 && <rect x={xc(i) - larg / 2} y={y2(dd.entradas)} width={larg} height={Math.max(1, y2(0) - y2(dd.entradas))} rx="2" className="fill-success" opacity={foco === null || foco === i ? 1 : 0.45} />}
            {dd.saidas > 0 && <rect x={xc(i) - larg / 2} y={y2(0)} width={larg} height={Math.max(1, y2(-dd.saidas) - y2(0))} rx="2" className="fill-destructive" opacity={foco === null || foco === i ? 1 : 0.45} />}
          </g>
        ))}
        {cursor(H2)}
        {eixoDias(H2)}
      </svg>

      {d && foco !== null && (
        <div
          className="pointer-events-none absolute top-10 z-10 w-52 rounded-md border bg-popover p-2.5 text-xs shadow-lg"
          style={{ left: Math.min(Math.max(8, xc(foco) + 16), largura - 216) }}
        >
          <p className="mb-1 font-medium">{data(d.dia)}</p>
          <p className="flex justify-between"><span className="text-muted-foreground">Entradas</span><span className="tabular-nums">{brl(d.entradas)}</span></p>
          <p className="flex justify-between"><span className="text-muted-foreground">Saídas</span><span className="tabular-nums">{brl(d.saidas)}</span></p>
          <p className="mt-1 flex justify-between border-t pt-1"><span className="text-muted-foreground">Saldo realizado</span><span className="tabular-nums">{brl(d.realizado)}</span></p>
          <p className="flex justify-between"><span className="text-muted-foreground">Saldo previsto</span><span className="tabular-nums">{brl(d.previsto)}</span></p>
        </div>
      )}
    </div>
  )
}
