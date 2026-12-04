import { Link, useLocation } from 'react-router-dom'
import { Construction, SearchX } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { Button } from '@/components/ui/button'
import { NAV } from '@/components/layout/nav'

/** Módulo ainda não entregue: mostra em qual etapa do plano ele entra (sem dados fictícios). */
export function EmConstrucaoPage() {
  const { pathname } = useLocation()
  const item = NAV.find((n) => n.url === pathname)
  if (!item) return <NaoEncontradoPage />
  return (
    <div>
      <PageHeader titulo={item.titulo} descricao={item.descricao} />
      <div className="grid place-items-center rounded-lg border border-dashed bg-card p-12 text-center shadow-card">
        <Construction className="size-10 text-primary" />
        <p className="mt-4 font-display text-lg font-bold">Módulo em construção</p>
        <p className="mt-1 max-w-sm text-sm text-muted-foreground">
          Este módulo será entregue na <b>Etapa {item.etapa}</b> do plano, já com banco de dados, regras de acesso e testes.
        </p>
      </div>
    </div>
  )
}

export function NaoEncontradoPage() {
  return (
    <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-3 text-center">
      <SearchX className="size-10 text-muted-foreground" />
      <h1 className="text-xl font-semibold">Página não encontrada</h1>
      <p className="text-sm text-muted-foreground">O endereço acessado não existe.</p>
      <Button asChild variant="outline">
        <Link to="/">Voltar ao início</Link>
      </Button>
    </div>
  )
}
