import { Copy } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

export async function copiar(texto: string) {
  try {
    await navigator.clipboard.writeText(texto)
    toast.success('Copiado.')
  } catch {
    toast.error('Não foi possível copiar; selecione e copie manualmente.')
  }
}

/** texto em fonte fixa com botão de copiar */
export function Copiavel({ texto, rotulo, className, bloco }: { texto: string; rotulo?: string; className?: string; bloco?: boolean }) {
  return (
    <div className={cn('space-y-1', className)}>
      {rotulo && <p className="text-xs text-muted-foreground">{rotulo}</p>}
      <div className="flex items-start gap-2">
        <code className={cn('min-w-0 flex-1 rounded-md border bg-muted/50 px-2 py-1.5 text-xs', bloco ? 'whitespace-pre-wrap break-all' : 'truncate')}>{texto}</code>
        <Button type="button" size="icon" variant="outline" className="size-8 shrink-0" aria-label="Copiar" onClick={() => void copiar(texto)}><Copy /></Button>
      </div>
    </div>
  )
}

/** segredo mostrado uma única vez */
export function SegredoUmaVez({ titulo, valor, onFechar, children }: { titulo: string; valor: string; onFechar: () => void; children?: React.ReactNode }) {
  return (
    <div className="space-y-2 rounded-lg border border-warning/50 bg-warning/10 p-3">
      <p className="text-sm font-medium">{titulo}</p>
      <p className="text-xs text-muted-foreground">Copie agora: por segurança ele não aparece de novo (o sistema guarda só uma impressão digital dele).</p>
      <Copiavel texto={valor} bloco />
      {children}
      <Button size="sm" variant="outline" onClick={onFechar}>Já copiei</Button>
    </div>
  )
}
