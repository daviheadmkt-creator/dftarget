import { Link, NavLink } from 'react-router-dom'
import { PanelLeftClose, PanelLeftOpen } from 'lucide-react'
import { Marca } from '@/features/auth/AuthLayout'
import { useAuth } from '@/features/auth/AuthProvider'
import { useNaoLidas } from '@/features/comunicacao/api'
import { useStatusWa } from '@/features/whatsapp/api'
import { cn } from '@/lib/utils'
import { ETAPA_ATUAL, NAV } from './nav'

interface Props {
  recolhido: boolean
  onAlternar?: () => void
  onNavegar?: () => void
}

export function Sidebar({ recolhido, onAlternar, onNavegar }: Props) {
  const { pode, conta } = useAuth()
  const chat = useNaoLidas()
  const wa = useStatusWa().data?.nao_lidas ?? 0
  return (
    <div className="flex h-full flex-col border-r bg-sidebar text-sidebar-foreground">
      <div className={cn('flex h-16 shrink-0 items-center', recolhido ? 'justify-center' : 'px-4')}>
        <Link to="/" onClick={onNavegar} aria-label="Início">
          {recolhido ? <span className="grid size-9 place-items-center rounded-md bg-brand font-display text-xs font-extrabold text-white">DF</span> : <Marca />}
        </Link>
      </div>
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2">
        {NAV.filter((i) => !i.permissao || pode[i.permissao]).map((item) => (
          <NavLink
            key={item.url}
            to={item.url}
            end={item.url === '/'}
            onClick={onNavegar}
            title={recolhido ? item.titulo : undefined}
            className={({ isActive }) =>
              cn(
                'flex h-10 items-center gap-3 rounded-md px-3 text-sm transition-colors',
                recolhido && 'justify-center px-0',
                isActive ? 'bg-primary font-medium text-primary-foreground' : 'hover:bg-sidebar-accent',
              )
            }
          >
            <span className="relative">
              <item.icone className="size-4 shrink-0" />
              {recolhido && item.url === '/comunicacao' && chat.total > 0 && <span className="absolute -right-1.5 -top-1.5 size-2 rounded-full bg-destructive" />}
              {recolhido && item.url === '/whatsapp' && wa > 0 && <span className="absolute -right-1.5 -top-1.5 size-2 rounded-full bg-success" />}
            </span>
            {!recolhido && (
              <>
                <span className="flex-1 truncate">{item.titulo}</span>
                {item.url === '/comunicacao' && chat.total > 0 && (
                  <span className={cn('rounded-full px-1.5 text-[10px] font-semibold', chat.mencoes ? 'bg-destructive text-white' : 'bg-primary/15 text-primary')}
                    title={chat.mencoes ? `${chat.mencoes} menção(ões) a você` : undefined}>
                    {chat.mencoes ? `@${chat.mencoes}` : chat.total > 99 ? '99+' : chat.total}
                  </span>
                )}
                {item.url === '/whatsapp' && wa > 0 && <span className="rounded-full bg-success px-1.5 text-[10px] font-semibold text-white">{wa > 99 ? '99+' : wa}</span>}
                {item.etapa > ETAPA_ATUAL && <span className="rounded bg-muted px-1.5 text-[10px] text-muted-foreground">em breve</span>}
              </>
            )}
          </NavLink>
        ))}
      </nav>
      {!recolhido && conta?.org && (
        <div className="border-t px-4 py-3 text-xs text-muted-foreground">
          <p className="truncate font-medium text-foreground">{conta.org.nome}</p>
          <p>Etapa {ETAPA_ATUAL} de 17 concluída</p>
        </div>
      )}
      {onAlternar && (
        <button
          onClick={onAlternar}
          className="flex h-11 shrink-0 items-center justify-center gap-2 border-t text-xs text-muted-foreground hover:bg-sidebar-accent"
          aria-label={recolhido ? 'Expandir menu' : 'Recolher menu'}
        >
          {recolhido ? <PanelLeftOpen className="size-4" /> : <><PanelLeftClose className="size-4" /> Recolher</>}
        </button>
      )}
    </div>
  )
}
