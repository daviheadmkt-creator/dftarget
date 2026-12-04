import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Loader2, Plus, Tags, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { chavesOp, excluirEtiqueta, listarEtiquetas, salvarEtiqueta, type Etiqueta } from './api'
import { cor, CORES, type CorEtiqueta } from './regras'

export function useEtiquetas() {
  const { org } = useAuth()
  const q = useQuery({ queryKey: chavesOp.etiquetas(org), queryFn: () => listarEtiquetas(org), staleTime: 5 * 60_000 })
  const lista = q.data ?? []
  return { lista, porId: (id: string) => lista.find((e) => e.id === id) }
}

export function Chip({ e, pequeno }: { e: Pick<Etiqueta, 'name' | 'color'>; pequeno?: boolean }) {
  return <span className={cn('inline-flex max-w-40 items-center truncate rounded font-medium', cor(e.color).suave, pequeno ? 'px-1.5 py-px text-[10px]' : 'px-2 py-0.5 text-xs')}>{e.name}</span>
}

/** Seletor de cor da paleta do sistema. */
export function SeletorCor({ valor, onChange, nenhuma }: { valor: CorEtiqueta | null; onChange: (c: CorEtiqueta | null) => void; nenhuma?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {nenhuma && (
        <button type="button" aria-label="Sem cor" onClick={() => onChange(null)}
          className={cn('size-7 rounded-md border-2 bg-card text-[10px] text-muted-foreground', valor === null ? 'border-foreground' : 'border-border')}>—</button>
      )}
      {CORES.map((c) => (
        <button key={c.id} type="button" title={c.nome} aria-label={c.nome} onClick={() => onChange(c.id)}
          className={cn('grid size-7 place-items-center rounded-md border-2', c.fundo, valor === c.id ? 'border-foreground' : 'border-transparent')}>
          {valor === c.id && <Check className="size-3.5 text-white" />}
        </button>
      ))}
    </div>
  )
}

/** Escolha das etiquetas da tarefa, com criação rápida. */
export function SeletorEtiquetas({ valor, onChange, desabilitado }: { valor: string[]; onChange: (ids: string[]) => void; desabilitado?: boolean }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const { lista } = useEtiquetas()
  const [nova, setNova] = useState('')
  const criar = useMutation({
    mutationFn: () => salvarEtiqueta(org, { name: nova, color: CORES[lista.length % CORES.length].id }),
    onSuccess: (id) => { setNova(''); onChange([...valor, id]); void qc.invalidateQueries({ queryKey: chavesOp.etiquetas(org) }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-1.5">
        {lista.map((e) => {
          const ativo = valor.includes(e.id)
          return (
            <button key={e.id} type="button" disabled={desabilitado} onClick={() => onChange(ativo ? valor.filter((x) => x !== e.id) : [...valor, e.id])}
              className={cn('rounded ring-offset-1 transition', ativo ? 'ring-2 ring-foreground/60' : 'opacity-60 hover:opacity-100', desabilitado && 'cursor-default')}>
              <Chip e={e} />
            </button>
          )
        })}
        {!lista.length && <span className="text-xs text-muted-foreground">Nenhuma etiqueta criada.</span>}
      </div>
      {pode.editar && !desabilitado && (
        <div className="flex gap-2">
          <Input className="h-8" placeholder="Nova etiqueta" maxLength={40} value={nova} onChange={(e) => setNova(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (nova.trim()) criar.mutate() } }} />
          <Button type="button" size="sm" variant="outline" disabled={!nova.trim() || criar.isPending} onClick={() => criar.mutate()}><Plus /> Criar</Button>
        </div>
      )}
    </div>
  )
}

export function GerenciarEtiquetas({ onFechar }: { onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const { lista } = useEtiquetas()
  const [nome, setNome] = useState('')
  const [c, setC] = useState<CorEtiqueta>('primary')
  const inval = () => void qc.invalidateQueries({ queryKey: chavesOp.etiquetas(org) })
  const salvar = useMutation({
    mutationFn: (v: { e?: Etiqueta; name: string; color: CorEtiqueta }) => salvarEtiqueta(org, { name: v.name, color: v.color }, v.e?.id),
    onSuccess: () => { setNome(''); inval() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({ mutationFn: excluirEtiqueta, onSuccess: () => { inval(); void qc.invalidateQueries({ queryKey: chavesOp.tarefas(org) }) }, onError: (e) => toast.error(mensagemErro(e)) })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Tags className="size-5 text-primary" /> Etiquetas</DialogTitle>
          <DialogDescription>Use para marcar tipo de entrega, cliente prioritário, bloqueios etc. Clique na cor para trocar.</DialogDescription>
        </DialogHeader>
        <ul className="max-h-72 space-y-2 overflow-y-auto">
          {lista.map((e) => (
            <li key={e.id} className="flex items-center gap-2">
              <Chip e={e} />
              <div className="ml-auto flex gap-1">
                {CORES.map((x) => (
                  <button key={x.id} type="button" aria-label={`${e.name}: ${x.nome}`} onClick={() => salvar.mutate({ e, name: e.name, color: x.id })}
                    className={cn('size-4 rounded-sm', x.fundo, e.color === x.id && 'ring-2 ring-foreground ring-offset-1')} />
                ))}
              </div>
              <button aria-label={`Excluir ${e.name}`} className="text-muted-foreground hover:text-destructive" onClick={() => window.confirm(`Excluir a etiqueta "${e.name}" de todas as tarefas?`) && excluir.mutate(e.id)}><Trash2 className="size-4" /></button>
            </li>
          ))}
        </ul>
        <form className="space-y-2 border-t pt-3" onSubmit={(e) => { e.preventDefault(); if (nome.trim()) salvar.mutate({ name: nome, color: c }) }}>
          <Input placeholder="Nome da etiqueta" maxLength={40} value={nome} onChange={(e) => setNome(e.target.value)} />
          <SeletorCor valor={c} onChange={(x) => x && setC(x)} />
          <Button type="submit" size="sm" disabled={!nome.trim() || salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Adicionar</Button>
        </form>
      </DialogContent>
    </Dialog>
  )
}
