import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { Bell, CheckCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useAuth } from '@/features/auth/AuthProvider'
import { dataHora } from '@/lib/format'
import { cn } from '@/lib/utils'
import { chavesAuto, listarNotificacoes, marcarNotificacoes } from './api'

/** Sininho do cabeçalho: avisos das automações e do sistema para a pessoa logada. */
export function SinoNotificacoes() {
  const { conta } = useAuth()
  const qc = useQueryClient()
  const nav = useNavigate()
  const q = useQuery({ queryKey: chavesAuto.notificacoes(conta?.id ?? ''), queryFn: listarNotificacoes, enabled: Boolean(conta), refetchInterval: 60_000 })
  const ler = useMutation({ mutationFn: (ids?: string[]) => marcarNotificacoes(ids), onSuccess: () => void qc.invalidateQueries({ queryKey: chavesAuto.notificacoes(conta?.id ?? '') }) })
  const lista = q.data ?? []
  const novas = lista.filter((n) => !n.read_at).length
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notificações${novas ? ` (${novas} novas)` : ''}`}>
          <Bell />
          {novas > 0 && <span className="absolute right-1 top-1 grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] font-bold text-white">{novas > 9 ? '9+' : novas}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <span className="text-sm font-medium">Notificações</span>
          {novas > 0 && <button className="flex items-center gap-1 text-xs text-primary hover:underline" onClick={() => ler.mutate(undefined)}><CheckCheck className="size-3.5" /> Marcar todas como lidas</button>}
        </div>
        <ul className="max-h-96 overflow-y-auto">
          {lista.map((n) => (
            <li key={n.id}>
              <button className={cn('w-full border-b px-3 py-2 text-left text-sm hover:bg-muted/50', !n.read_at && 'bg-primary/5')}
                onClick={() => { if (!n.read_at) ler.mutate([n.id]); if (n.link) nav(n.link) }}>
                <p className={cn(!n.read_at && 'font-medium')}>{n.title}</p>
                {n.body && <p className="text-xs text-muted-foreground">{n.body}</p>}
                <p className="text-[11px] text-muted-foreground">{dataHora(n.created_at)}</p>
              </button>
            </li>
          ))}
          {!lista.length && <li className="px-3 py-6 text-center text-sm text-muted-foreground">Nenhuma notificação.</li>}
        </ul>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
