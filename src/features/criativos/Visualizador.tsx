import { useState } from 'react'
import { FileText, ImageOff, MapPin } from 'lucide-react'
import { cn } from '@/lib/utils'
import { tipoArquivo } from './regras'

export interface ArquivoVisivel {
  id: string
  nome: string
  tipo: string
  url?: string
}
export interface Marcador {
  id: string
  numero: number
  file_id: string | null
  x: number | null
  y: number | null
}

/**
 * Prévia dos arquivos da versão (imagem, vídeo ou PDF) com miniaturas.
 * Em imagens, `onMarcar` liga o modo de comentário por ponto: o clique devolve x/y (0–1).
 */
export function Visualizador({ arquivos, marcadores = [], onMarcar, ponto, carregando }: {
  arquivos: ArquivoVisivel[]
  marcadores?: Marcador[]
  onMarcar?: (fileId: string, x: number, y: number) => void
  ponto?: { file_id: string; x: number; y: number } | null
  carregando?: boolean
}) {
  const [atual, setAtual] = useState(0)
  const a = arquivos[Math.min(atual, arquivos.length - 1)]
  if (!arquivos.length)
    return (
      <div className="flex aspect-[4/3] flex-col items-center justify-center gap-2 rounded-lg border border-dashed bg-muted/30 text-sm text-muted-foreground">
        <ImageOff className="size-8" /> Nenhum arquivo nesta versão.
      </div>
    )
  const tipo = tipoArquivo(a.tipo)
  const pinos = marcadores.filter((m) => m.file_id === a.id && m.x !== null && m.y !== null)
  return (
    <div className="space-y-2">
      <div className="relative flex min-h-64 items-center justify-center overflow-hidden rounded-lg bg-muted/40">
        {!a.url ? (
          <div className="flex aspect-[4/3] w-full items-center justify-center text-sm text-muted-foreground">{carregando ? 'Carregando arquivo…' : 'Arquivo indisponível.'}</div>
        ) : tipo === 'imagem' ? (
          <div className="relative inline-block">
            <img
              src={a.url}
              alt={a.nome}
              className={cn('max-h-[65vh] max-w-full select-none object-contain', onMarcar && 'cursor-crosshair')}
              draggable={false}
              onClick={(e) => {
                if (!onMarcar) return
                const r = e.currentTarget.getBoundingClientRect()
                onMarcar(a.id, Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)))
              }}
            />
            {pinos.map((m) => (
              <span key={m.id} className="pointer-events-none absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border-2 border-card bg-primary text-[11px] font-bold text-primary-foreground shadow" style={{ left: `${m.x! * 100}%`, top: `${m.y! * 100}%` }}>
                {m.numero}
              </span>
            ))}
            {ponto && ponto.file_id === a.id && (
              <MapPin className="pointer-events-none absolute size-7 -translate-x-1/2 -translate-y-full fill-warning text-card drop-shadow" style={{ left: `${ponto.x * 100}%`, top: `${ponto.y * 100}%` }} />
            )}
          </div>
        ) : tipo === 'video' ? (
          <video src={a.url} controls className="max-h-[65vh] max-w-full" preload="metadata" />
        ) : (
          <a href={a.url} target="_blank" rel="noopener noreferrer" className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-2 text-sm text-primary hover:underline">
            <FileText className="size-10" /> Abrir PDF: {a.nome}
          </a>
        )}
      </div>
      {arquivos.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {arquivos.map((f, i) => (
            <button
              key={f.id}
              onClick={() => setAtual(i)}
              className={cn('relative size-16 shrink-0 overflow-hidden rounded-md border-2 bg-muted', i === atual ? 'border-primary' : 'border-transparent opacity-70 hover:opacity-100')}
              aria-label={`Arquivo ${i + 1}: ${f.nome}`}
            >
              {f.url && tipoArquivo(f.tipo) === 'imagem' ? <img src={f.url} alt="" className="size-full object-cover" /> : <span className="flex size-full items-center justify-center text-[10px] text-muted-foreground">{tipoArquivo(f.tipo) === 'video' ? 'Vídeo' : 'PDF'}</span>}
              <span className="absolute bottom-0 right-0 rounded-tl bg-card/90 px-1 text-[10px]">{i + 1}</span>
            </button>
          ))}
        </div>
      )}
      <p className="truncate text-xs text-muted-foreground">{atual + 1}/{arquivos.length} · {a.nome}{onMarcar && tipo === 'imagem' && ' · clique na imagem para comentar num ponto'}</p>
    </div>
  )
}
