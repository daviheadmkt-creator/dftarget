import type { ReactNode } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { ShieldAlert } from 'lucide-react'
import { Carregando } from '@/components/common/Estados'
import { Button } from '@/components/ui/button'
import { useAuth } from './AuthProvider'
import type { Permissoes } from './papeis'
import { OnboardingPage } from './OnboardingPage'

/** Exige sessão e vínculo com uma agência; sem vínculo mostra a tela de primeiro acesso. */
export function RequireAuth() {
  const { session, iniciando, carregandoConta, conta, erroConta, sair } = useAuth()
  const location = useLocation()

  if (iniciando || carregandoConta) return <Carregando texto="Verificando sessão…" />
  if (!session) return <Navigate to="/login" replace state={{ de: location.pathname + location.search }} />
  if (erroConta)
    return (
      <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-3 px-4 text-center">
        <ShieldAlert className="h-8 w-8 text-destructive" />
        <h1 className="text-lg font-semibold">Não foi possível carregar sua conta</h1>
        <p className="text-sm text-muted-foreground">{erroConta}</p>
        <Button variant="outline" onClick={() => void sair()}>
          Sair
        </Button>
      </div>
    )
  if (!conta) return <Carregando texto="Carregando conta…" />
  if (!conta.org && conta.portal) return <Navigate to="/portal" replace />
  if (!conta.org) return <OnboardingPage />
  return <Outlet />
}

/** Bloqueia a tela quando o papel não tem a permissão exigida. */
export function RequirePermission({ permissao, children }: { permissao: keyof Permissoes; children: ReactNode }) {
  const { pode } = useAuth()
  // convidado (freelancer) cai direto nas tarefas em vez de ver "acesso negado"
  if (permissao === 'interno' && !pode.interno) return <Navigate to="/tarefas" replace />
  if (!pode[permissao]) return <AcessoNegado />
  return <>{children}</>
}

export function AcessoNegado() {
  return (
    <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-3 text-center">
      <div className="rounded-full bg-destructive/10 p-4 text-destructive">
        <ShieldAlert className="h-8 w-8" />
      </div>
      <h1 className="text-xl font-semibold">Acesso não autorizado</h1>
      <p className="text-sm text-muted-foreground">Seu papel na equipe não permite acessar esta área. Fale com o administrador.</p>
    </div>
  )
}
