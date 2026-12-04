import type { ReactNode } from 'react'
import { BarChart3, LockKeyhole, Palette, Target } from 'lucide-react'

export function Marca({ claro = false }: { claro?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <span className="grid size-10 place-items-center rounded-md bg-brand font-display text-sm font-extrabold text-white">DF</span>
      <span className={`font-display text-2xl font-extrabold tracking-tight ${claro ? 'text-white' : ''}`}>
        DF<span className={claro ? 'text-sky-300' : 'text-primary'}>TARGET</span>
      </span>
    </div>
  )
}

/** Tela de acesso: painel da marca à esquerda (desktop) e formulário à direita. */
export function AuthLayout({ titulo, subtitulo, children }: { titulo: string; subtitulo: string; children: ReactNode }) {
  return (
    <div className="grid min-h-full lg:grid-cols-[1fr_minmax(420px,520px)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-topbar p-12 text-white lg:flex">
        <Marca claro />
        <div className="max-w-lg">
          <h2 className="font-display text-4xl font-light leading-tight">
            A operação inteira da agência <b className="font-bold">em um só lugar.</b>
          </h2>
          <ul className="mt-8 space-y-4 text-sm text-white/80">
            <li className="flex items-center gap-3"><Target className="size-5 text-sky-300" /> Funil de vendas com cadências de prospecção</li>
            <li className="flex items-center gap-3"><Palette className="size-5 text-sky-300" /> Criativos com versões e aprovação do cliente por link</li>
            <li className="flex items-center gap-3"><BarChart3 className="size-5 text-sky-300" /> Contratos, financeiro e relatórios com dados reais</li>
          </ul>
        </div>
        <p className="text-xs text-white/50">© DFTARGET · ERP para agências</p>
        <div className="pointer-events-none absolute -right-24 -top-24 size-96 rounded-full bg-white/5" />
        <div className="pointer-events-none absolute -bottom-32 right-24 size-80 rounded-full bg-sky-300/10" />
      </aside>
      <main className="flex items-center justify-center bg-background px-5 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-10 lg:hidden">
            <Marca />
          </div>
          <LockKeyhole className="mb-4 size-7 text-primary" />
          <h1 className="font-display text-2xl font-bold">{titulo}</h1>
          <p className="mb-7 mt-2 text-sm text-muted-foreground">{subtitulo}</p>
          {children}
        </div>
      </main>
    </div>
  )
}
