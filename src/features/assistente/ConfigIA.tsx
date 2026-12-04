import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import { chavesIA, lerConfigIA, lerUsoIA, salvarConfigIA, useCotaIA } from './api'

const mil = (n: number) => Number(n).toLocaleString('pt-BR')

/** Configurações do assistente: liga/desliga, limite mensal e consumo por pessoa. */
export function ConfigIA() {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const cota = useCotaIA()
  const cfg = useQuery({ queryKey: ['config-ia', org], queryFn: () => lerConfigIA(org), enabled: !modoVisualizacao })
  const uso = useQuery({ queryKey: chavesIA.uso(org), queryFn: () => lerUsoIA(org), enabled: pode.administrar && !modoVisualizacao })
  const [f, setF] = useState({ ai_enabled: true, ai_monthly_tokens: 2_000_000 })
  useEffect(() => {
    if (cfg.data) setF({ ai_enabled: cfg.data.ai_enabled ?? true, ai_monthly_tokens: cfg.data.ai_monthly_tokens ?? 2_000_000 })
  }, [cfg.data])
  const salvar = useMutation({
    mutationFn: () => salvarConfigIA(org, f),
    onSuccess: () => {
      toast.success('Configuração do assistente salva.')
      void qc.invalidateQueries({ queryKey: ['config-ia', org] })
      void qc.invalidateQueries({ queryKey: chavesIA.cota(org) })
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const c = cota.data
  const pct = c && c.limite ? Math.min(100, Math.round((c.usado / c.limite) * 100)) : 0

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <div className="space-y-4 rounded-lg bg-card p-5 shadow-card">
        <p className="text-sm text-muted-foreground">
          O Assistente DFTARGET usa o Claude (Anthropic). Ele consulta e altera dados sempre com as permissões de quem pergunta, e as conversas não ficam guardadas.
          A chave da Anthropic é configurada no servidor (variável <code>ANTHROPIC_API_KEY</code>) e o uso é cobrado por tokens.
        </p>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox className="mt-0.5" disabled={!pode.administrar} checked={f.ai_enabled} onCheckedChange={(x) => setF({ ...f, ai_enabled: !!x })} />
          <span>Assistente ligado <span className="block text-xs text-muted-foreground">Desligado: o botão some para a equipe e a análise de relatórios fica indisponível.</span></span>
        </label>
        <Field label="Limite mensal de tokens da agência" htmlFor="ia-lim" ajuda="0 = sem limite. Como referência, uma pergunta simples usa de 5 a 20 mil tokens.">
          <Input id="ia-lim" type="number" min={0} step={100000} disabled={!pode.administrar} value={f.ai_monthly_tokens}
            onChange={(e) => setF({ ...f, ai_monthly_tokens: Math.min(1_000_000_000, Math.max(0, Math.round(Number(e.target.value) || 0))) })} />
        </Field>
        {pode.administrar && <Button disabled={salvar.isPending || modoVisualizacao} onClick={() => salvar.mutate()}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>}
      </div>

      <div className="space-y-4 rounded-lg bg-card p-5 shadow-card">
        <p className="text-sm font-medium">Consumo neste mês</p>
        {modoVisualizacao ? <p className="text-sm text-muted-foreground">Disponível quando o banco estiver conectado.</p> : c ? (
          <>
            <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
              <div className={pct >= 90 ? 'h-full bg-destructive' : 'h-full bg-primary'} style={{ width: `${c.limite ? pct : 0}%` }} />
            </div>
            <p className="text-sm">{mil(c.usado)} tokens {c.limite ? `de ${mil(c.limite)} (${pct}%)` : '(sem limite)'}</p>
          </>
        ) : <Loader2 className="size-4 animate-spin" />}
        {pode.administrar && !!uso.data?.pessoas.length && (
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted-foreground"><th className="py-1 font-normal">Pessoa</th><th className="text-right font-normal">Pedidos</th><th className="text-right font-normal">Ações</th><th className="text-right font-normal">Tokens</th></tr></thead>
            <tbody>
              {uso.data.pessoas.map((p) => (
                <tr key={p.user_id} className="border-t"><td className="py-1.5">{p.nome}</td><td className="text-right tabular-nums">{mil(p.pedidos)}</td><td className="text-right tabular-nums">{mil(p.acoes)}</td><td className="text-right tabular-nums">{mil(p.tokens)}</td></tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
