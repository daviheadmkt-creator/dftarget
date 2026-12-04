import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ExternalLink, Loader2, Receipt, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthProvider'
import { RAIZ_FIN, type Lancamento } from '@/features/financeiro/api'
import { modoVisualizacao } from '@/lib/supabase'
import { cancelarNoAsaas, chavesInt, cobrarNoAsaas, lerStatus } from './api'
import { copiar } from './Copiavel'
import { nomeStatusAsaas } from './regras'

/** Cobrança do Asaas dentro do lançamento a receber (boleto, Pix ou cartão, à escolha do cliente). */
export function CobrancaAsaas({ lancamento, onMudou }: { lancamento: Lancamento; onMudou?: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const st = useQuery({ queryKey: chavesInt.status(org), queryFn: () => lerStatus(org), enabled: !modoVisualizacao, staleTime: 60_000 })
  const depois = () => { void qc.invalidateQueries({ queryKey: RAIZ_FIN }); onMudou?.() }
  const gerar = useMutation({
    mutationFn: () => cobrarNoAsaas(lancamento.id),
    onSuccess: (r) => { toast.success('Cobrança gerada no Asaas.'); if (r.url) void copiar(r.url); depois() },
    onError: (e) => toast.error((e as Error).message),
  })
  const cancelar = useMutation({
    mutationFn: () => cancelarNoAsaas(lancamento.id),
    onSuccess: () => { toast.success('Cobrança cancelada no Asaas.'); depois() },
    onError: (e) => toast.error((e as Error).message),
  })
  if (lancamento.kind !== 'receita' || !st.data?.asaas.conectado) return null
  const tem = !!lancamento.asaas_payment_id

  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg border bg-muted/30 p-3 text-sm">
      <Receipt className="size-4 text-primary" />
      <span className="font-medium">Asaas</span>
      {lancamento.asaas_status && <Badge variant={lancamento.paid_date ? 'success' : 'neutral'}>{nomeStatusAsaas(lancamento.asaas_status)}</Badge>}
      <span className="flex-1" />
      {tem && lancamento.asaas_url && (
        <>
          <Button size="sm" variant="outline" onClick={() => void copiar(lancamento.asaas_url!)}>Copiar link</Button>
          <Button size="sm" variant="outline" asChild><a href={lancamento.asaas_url} target="_blank" rel="noreferrer"><ExternalLink /> Abrir fatura</a></Button>
        </>
      )}
      {!lancamento.paid_date && (tem ? (
        <Button size="sm" variant="ghost" className="text-destructive" disabled={cancelar.isPending}
          onClick={() => window.confirm('Cancelar a cobrança no Asaas? O link deixa de funcionar.') && cancelar.mutate()}>
          {cancelar.isPending ? <Loader2 className="animate-spin" /> : <XCircle />} Cancelar cobrança
        </Button>
      ) : (
        <Button size="sm" disabled={gerar.isPending} onClick={() => gerar.mutate()}>
          {gerar.isPending ? <Loader2 className="animate-spin" /> : <Receipt />} Gerar cobrança
        </Button>
      ))}
      {!tem && !lancamento.paid_date && <p className="w-full text-xs text-muted-foreground">O cliente escolhe boleto, Pix ou cartão. Quando pagar, a baixa entra sozinha.</p>}
    </div>
  )
}
