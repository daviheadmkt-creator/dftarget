import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Loader2, Play, Square, Timer } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthProvider'
import { chavesOp, listarTarefas } from '@/features/operacao/api'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { chavesTs, iniciarCronometro, pararCronometro, RAIZ_TS, registroAberto } from './api'
import { horas, relogio } from './regras'

function useAberto() {
  const { org, conta } = useAuth()
  return useQuery({ queryKey: chavesTs.aberto(org), queryFn: () => registroAberto(org, conta!.id), enabled: Boolean(org && conta), refetchInterval: 60_000 })
}

function useSegundos(desde: string | null | undefined) {
  const [agora, setAgora] = useState(Date.now())
  useEffect(() => {
    if (!desde) return
    const t = setInterval(() => setAgora(Date.now()), 1000)
    return () => clearInterval(t)
  }, [desde])
  return desde ? Math.max(0, (agora - Date.parse(desde)) / 1000) : 0
}

function useAcoesCronometro() {
  const { org } = useAuth()
  const qc = useQueryClient()
  const inval = (tarefa?: string | null) => {
    void qc.invalidateQueries({ queryKey: chavesTs.aberto(org) })
    void qc.invalidateQueries({ queryKey: RAIZ_TS })
    if (tarefa) void qc.invalidateQueries({ queryKey: chavesTs.tarefa(tarefa) })
  }
  const iniciar = useMutation({
    mutationFn: (v: { tarefa: string | null; projeto?: string | null }) => iniciarCronometro(org, v.tarefa, v.projeto ?? null),
    onSuccess: (_, v) => { toast.success('Cronômetro iniciado.'); inval(v.tarefa) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const parar = useMutation({
    mutationFn: () => pararCronometro(org),
    onSuccess: (m) => { toast.success(`Registrado: ${horas(m)}.`); inval() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return { iniciar, parar }
}

/** Cronômetro no cabeçalho: mostra o que está rodando e para com um clique. */
export function CronometroCabecalho() {
  const { org } = useAuth()
  const aberto = useAberto()
  const tarefas = useQuery({ queryKey: chavesOp.tarefas(org), queryFn: () => listarTarefas(org), enabled: Boolean(aberto.data?.task_id), staleTime: 60_000 })
  const seg = useSegundos(aberto.data?.started_at)
  const { parar } = useAcoesCronometro()
  if (!aberto.data) return null
  const titulo = tarefas.data?.find((t) => t.id === aberto.data!.task_id)?.title ?? aberto.data.note ?? 'Sem tarefa'
  return (
    <div className="flex items-center gap-1.5 rounded-md border border-success/40 bg-success/10 px-2 py-1 text-xs">
      <span className="size-2 animate-pulse rounded-full bg-success" />
      <Link to="/timesheet" className="hidden max-w-36 truncate hover:underline md:inline" title={titulo}>{titulo || 'Sem tarefa'}</Link>
      <span className="font-mono tabular-nums">{relogio(seg)}</span>
      <button aria-label="Parar cronômetro" className="ml-1 rounded p-0.5 text-destructive hover:bg-destructive/10" disabled={parar.isPending} onClick={() => parar.mutate()}>
        {parar.isPending ? <Loader2 className="size-3.5 animate-spin" /> : <Square className="size-3.5 fill-current" />}
      </button>
    </div>
  )
}

/** Botão de cronômetro para uma tarefa (na janela da tarefa). */
export function BotaoCronometro({ tarefa, projeto, total }: { tarefa: string; projeto: string | null; total?: number }) {
  const aberto = useAberto()
  const { iniciar, parar } = useAcoesCronometro()
  const rodandoAqui = aberto.data?.task_id === tarefa
  const seg = useSegundos(rodandoAqui ? aberto.data?.started_at : null)
  return (
    <div className="flex flex-wrap items-center gap-2">
      {rodandoAqui ? (
        <Button type="button" size="sm" variant="outline" className="border-success/50 text-success" disabled={parar.isPending} onClick={() => parar.mutate()}>
          <Square className="fill-current" /> Parar · <span className="font-mono">{relogio(seg)}</span>
        </Button>
      ) : (
        <Button type="button" size="sm" variant="outline" disabled={iniciar.isPending} onClick={() => iniciar.mutate({ tarefa, projeto })} title={aberto.data ? 'O cronômetro atual será encerrado' : undefined}>
          <Play /> Iniciar cronômetro
        </Button>
      )}
      <span className={cn('flex items-center gap-1 text-xs text-muted-foreground')}><Timer className="size-3.5" /> {horas(total ?? 0)} registradas</span>
    </div>
  )
}
