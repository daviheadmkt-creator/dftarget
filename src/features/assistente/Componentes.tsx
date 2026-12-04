import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Loader2, Sparkles, X } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthProvider'
import { cn } from '@/lib/utils'
import { analisarRelatorio } from './api'
import { blocos, linkInterno, type Acao, type Trecho } from './regras'

const Linha = ({ t }: { t: Trecho[] }) => <>{t.map((x, i) => (x.negrito ? <strong key={i}>{x.texto}</strong> : <span key={i}>{x.texto}</span>))}</>

/** texto da IA com markdown mínimo, sem HTML injetado */
export function TextoIA({ texto, className }: { texto: string; className?: string }) {
  return (
    <div className={cn('space-y-2 text-sm leading-relaxed', className)}>
      {blocos(texto).map((b, i) =>
        b.tipo === 'titulo' ? <p key={i} className="pt-1 font-semibold"><Linha t={b.trechos} /></p>
          : b.tipo === 'paragrafo' ? <p key={i}><Linha t={b.trechos} /></p>
            : b.ordenada
              ? <ol key={i} className="list-decimal space-y-1 pl-5">{b.itens.map((it, k) => <li key={k}><Linha t={it} /></li>)}</ol>
              : <ul key={i} className="list-disc space-y-1 pl-5">{b.itens.map((it, k) => <li key={k}><Linha t={it} /></li>)}</ul>,
      )}
    </div>
  )
}

/** ações que o assistente executou, com link para conferir */
export function AcoesIA({ acoes, onAbrir }: { acoes: Acao[]; onAbrir?: () => void }) {
  if (!acoes.length) return null
  return (
    <ul className="mt-2 space-y-1 rounded-md border border-success/30 bg-success/10 p-2 text-xs">
      {acoes.map((a, i) => (
        <li key={i} className="flex items-center gap-1.5">
          <span aria-hidden>✓</span>
          {a.link && linkInterno(a.link) ? <Link to={a.link} onClick={onAbrir} className="underline-offset-2 hover:underline">{a.resumo}</Link> : <span>{a.resumo}</span>}
        </li>
      ))}
    </ul>
  )
}

/** botão + quadro de "Análise por IA" na tela de relatórios */
export function AnaliseIA({ de, ate, cliente }: { de: string; ate: string; cliente: string }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const [texto, setTexto] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(false)
  if (!pode.interno) return null
  const gerar = async () => {
    setCarregando(true)
    try {
      setTexto((await analisarRelatorio(org, { de, ate, cliente_id: cliente || null })).texto)
      void qc.invalidateQueries({ queryKey: ['ia-cota', org] })
    } catch (e) {
      toast.error((e as Error).message)
    } finally {
      setCarregando(false)
    }
  }
  return (
    <>
      <Button variant="outline" disabled={carregando || !de || !ate || de > ate} onClick={() => void gerar()} className="print:hidden">
        {carregando ? <Loader2 className="animate-spin" /> : <Sparkles />} Análise por IA
      </Button>
      {texto !== null && (
        <div className="fixed inset-x-0 bottom-0 z-40 max-h-[70vh] overflow-y-auto border-t bg-card p-5 shadow-card print:static print:max-h-none print:border-0 print:shadow-none sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[32rem] sm:rounded-lg sm:border">
          <div className="mb-3 flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <h2 className="flex-1 font-display text-lg font-semibold">Análise por IA</h2>
            <Button variant="ghost" size="icon" className="print:hidden" aria-label="Fechar análise" onClick={() => setTexto(null)}><X /></Button>
          </div>
          <TextoIA texto={texto} />
          <p className="mt-3 text-xs text-muted-foreground">Gerada por IA a partir dos números deste relatório. Confira antes de enviar ao cliente.</p>
        </div>
      )}
    </>
  )
}
