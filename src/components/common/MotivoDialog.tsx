import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/input'

/** Pede uma justificativa obrigatória antes de confirmar a ação. */
export function MotivoDialog({
  aberto,
  titulo,
  descricao,
  sugestoes = [],
  confirmar = 'Confirmar',
  onFechar,
  onConfirmar,
}: {
  aberto: boolean
  titulo: string
  descricao?: string
  sugestoes?: string[]
  confirmar?: string
  onFechar: () => void
  onConfirmar: (motivo: string) => Promise<unknown> | void
}) {
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  useEffect(() => {
    if (aberto) setMotivo('')
  }, [aberto])
  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && onFechar()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          {descricao && <DialogDescription>{descricao}</DialogDescription>}
        </DialogHeader>
        {sugestoes.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {sugestoes.map((s) => (
              <button key={s} type="button" onClick={() => setMotivo(s)} className="rounded-full border px-2.5 py-1 text-xs hover:border-primary">
                {s}
              </button>
            ))}
          </div>
        )}
        <Textarea autoFocus maxLength={1000} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Descreva o motivo" />
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>
            Cancelar
          </Button>
          <Button
            variant="destructive"
            disabled={!motivo.trim() || ocupado}
            onClick={async () => {
              setOcupado(true)
              try {
                await onConfirmar(motivo.trim())
                onFechar()
              } finally {
                setOcupado(false)
              }
            }}
          >
            {ocupado && <Loader2 className="animate-spin" />} {confirmar}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
