import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { KeyRound, LogOut, Menu, Search, UserRound } from 'lucide-react'
import { useAuth } from '@/features/auth/AuthProvider'
import { nomePapel } from '@/features/auth/papeis'
import { iniciais } from '@/lib/format'
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { NAV } from './nav'
import { CronometroCabecalho } from '@/features/timesheet/Cronometro'
import { SinoNotificacoes } from '@/features/automacao/Notificacoes'

function Relogio() {
  const [agora, setAgora] = useState(() => new Date())
  useEffect(() => {
    const t = window.setInterval(() => setAgora(new Date()), 15_000)
    return () => window.clearInterval(t)
  }, [])
  return (
    <span className="hidden font-display text-2xl font-light tabular-nums text-white md:inline">
      {agora.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })}
    </span>
  )
}

/** Busca rápida por módulo (atalho de navegação). */
function BuscaModulos() {
  const navigate = useNavigate()
  const [texto, setTexto] = useState('')
  const { pode } = useAuth()
  const termo = texto.trim().toLowerCase()
  const achados = termo ? NAV.filter((n) => (!n.permissao || pode[n.permissao]) && (n.titulo.toLowerCase().includes(termo) || n.descricao.toLowerCase().includes(termo))).slice(0, 6) : []
  return (
    <div className="relative max-w-md flex-1">
      <input
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && achados[0]) {
            navigate(achados[0].url)
            setTexto('')
          }
        }}
        placeholder="Ir para um módulo…"
        aria-label="Buscar módulo"
        className="h-9 w-full rounded-full border-0 bg-white/15 pl-4 pr-10 text-sm text-white outline-none placeholder:text-white/60 focus:bg-white/25"
      />
      <Search className="absolute right-3 top-1/2 size-4 -translate-y-1/2 text-white/70" />
      {achados.length > 0 && (
        <ul className="absolute left-0 right-0 top-11 z-30 overflow-hidden rounded-lg border bg-card py-1 text-sm shadow-card">
          {achados.map((a) => (
            <li key={a.url}>
              <Link to={a.url} onClick={() => setTexto('')} className="flex items-center gap-3 px-3 py-2 hover:bg-accent">
                <a.icone className="size-4 text-primary" />
                <span>
                  {a.titulo}
                  <span className="block text-xs text-muted-foreground">{a.descricao}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function Header({ onAbrirMenu }: { onAbrirMenu: () => void }) {
  const { conta, sair } = useAuth()
  const navigate = useNavigate()
  return (
    <header className="sticky top-0 z-20 flex h-16 items-center gap-4 bg-topbar px-4 print:hidden">
      <button onClick={onAbrirMenu} className="rounded-md p-2 text-white hover:bg-white/10 lg:hidden" aria-label="Abrir menu">
        <Menu className="size-5" />
      </button>
      <BuscaModulos />
      <CronometroCabecalho />
      <Relogio />
      <SinoNotificacoes />
      <DropdownMenu>
        <DropdownMenuTrigger className="ml-auto flex items-center gap-2 rounded-full py-1 pl-1 pr-3 text-left text-sm text-white hover:bg-white/10">
          <span className="grid size-9 place-items-center rounded-full bg-primary text-xs font-semibold">{iniciais(conta?.nome ?? '')}</span>
          <span className="hidden leading-tight sm:block">
            {conta?.nome}
            <span className="block text-xs text-white/70">{conta?.sistemaAdmin ? 'Administrador geral' : nomePapel(conta?.papel ?? '')}</span>
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel>
            <span className="block truncate">{conta?.email}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => navigate('/configuracoes?aba=perfil')}>
            <UserRound /> Meu perfil
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => navigate('/configuracoes?aba=perfil')}>
            <KeyRound /> Alterar senha
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void sair()} className="text-destructive">
            <LogOut /> Sair
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  )
}
