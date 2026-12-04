import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { LayoutTemplate, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Carregando } from '@/components/common/Estados'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { brlCurto } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { chavesOp, excluirModelo, listarModelos, salvarModelo, type Modelo } from './api'
import { PRIORIDADES, TIPOS_PROJETO } from './regras'

type Rascunho = Omit<Modelo, 'id'> & { id?: string }
const novo = (): Rascunho => ({ name: '', kind: 'site', scope: '', default_budget: 0, active: true, template_phases: [], template_tasks: [] })
const duracao = (m: Rascunho) => Math.max(0, ...m.template_phases.map((p) => p.offset_days + p.duration_days), ...m.template_tasks.map((t) => t.offset_days + t.duration_days))

/** Modelos de escopo de serviço: fases + tarefas com prazos relativos ao início do projeto. */
export function ModelosEscopo({ onFechar }: { onFechar: () => void }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesOp.modelos(org), queryFn: () => listarModelos(org) })
  const [edit, setEdit] = useState<Rascunho | null>(null)
  const excluir = useMutation({
    mutationFn: excluirModelo,
    onSuccess: () => { toast.success('Modelo excluído.'); void qc.invalidateQueries({ queryKey: chavesOp.modelos(org) }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  if (edit) return <EditorModelo inicial={edit} onFechar={() => setEdit(null)} />
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><LayoutTemplate className="size-5 text-primary" /> Modelos de escopo</DialogTitle>
          <DialogDescription>Padronize cada serviço (site, social media, tráfego…): ao aplicar num projeto, as fases e tarefas são criadas com datas.</DialogDescription>
        </DialogHeader>
        {q.isLoading ? <Carregando /> : (
          <ul className="max-h-[60vh] space-y-2 overflow-y-auto">
            {(q.data ?? []).map((m) => (
              <li key={m.id} className="flex items-center gap-3 rounded-md border p-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="font-medium">{m.name} {!m.active && <Badge variant="neutral" className="ml-1">Inativo</Badge>}</p>
                  <p className="text-xs text-muted-foreground">
                    {TIPOS_PROJETO.find((t) => t.id === m.kind)?.nome} · {m.template_phases.length} fase(s) · {m.template_tasks.length} tarefa(s) · {duracao(m)} dia(s){m.default_budget ? ` · ${brlCurto(m.default_budget)}` : ''}
                  </p>
                </div>
                {pode.editar && (
                  <>
                    <Button size="icon" variant="ghost" aria-label={`Editar ${m.name}`} onClick={() => setEdit(m)}><Pencil /></Button>
                    <Button size="icon" variant="ghost" aria-label={`Excluir ${m.name}`} className="hover:text-destructive" onClick={() => window.confirm(`Excluir o modelo "${m.name}"? Projetos já criados não mudam.`) && excluir.mutate(m.id)}><Trash2 /></Button>
                  </>
                )}
              </li>
            ))}
            {!q.data?.length && <p className="py-6 text-center text-sm text-muted-foreground">Nenhum modelo ainda.</p>}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Fechar</Button>
          {pode.editar && <Button onClick={() => setEdit(novo())}><Plus /> Novo modelo</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function EditorModelo({ inicial, onFechar }: { inicial: Rascunho; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const [m, setM] = useState<Rascunho>(inicial)
  const salvar = useMutation({
    mutationFn: () => salvarModelo(org, { ...m, template_tasks: m.template_tasks.map((t) => ({ ...t, checklist: t.checklist.map((c) => c.trim()).filter(Boolean) })) }),
    onSuccess: () => { toast.success('Modelo salvo.'); void qc.invalidateQueries({ queryKey: chavesOp.modelos(org) }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const setFase = (i: number, d: Partial<Rascunho['template_phases'][number]>) => setM({ ...m, template_phases: m.template_phases.map((p, j) => (j === i ? { ...p, ...d } : p)) })
  const setTarefa = (i: number, d: Partial<Rascunho['template_tasks'][number]>) => setM({ ...m, template_tasks: m.template_tasks.map((t, j) => (j === i ? { ...t, ...d } : t)) })
  const removerFase = (i: number) => setM({
    ...m,
    template_phases: m.template_phases.filter((_, j) => j !== i).map((p, j) => ({ ...p, position: j })),
    template_tasks: m.template_tasks.map((t) => ({ ...t, phase_position: t.phase_position === i ? null : t.phase_position !== null && t.phase_position > i ? t.phase_position - 1 : t.phase_position })),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[94vh] max-w-4xl overflow-y-auto">
        <DialogHeader><DialogTitle>{m.id ? 'Editar modelo' : 'Novo modelo de escopo'}</DialogTitle>
          <DialogDescription>Os prazos são em dias corridos contados a partir do início do projeto (dia 0). Duração total: {duracao(m)} dia(s).</DialogDescription></DialogHeader>
        <form id="form-modelo" className="space-y-5" onSubmit={(e) => {
          e.preventDefault()
          if (!m.name.trim()) return toast.error('Dê um nome ao modelo.')
          if (m.template_phases.some((p) => !p.name.trim()) || m.template_tasks.some((t) => !t.title.trim())) return toast.error('Toda fase e tarefa precisa de nome.')
          salvar.mutate()
        }}>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Nome" htmlFor="md-n" className="sm:col-span-2" obrigatorio><Input id="md-n" maxLength={150} value={m.name} onChange={(e) => setM({ ...m, name: e.target.value })} placeholder="Ex.: Social media — pacote mensal" /></Field>
            <Field label="Tipo de projeto" htmlFor="md-k">
              <NativeSelect id="md-k" value={m.kind} onChange={(e) => setM({ ...m, kind: e.target.value as Rascunho['kind'] })}>{TIPOS_PROJETO.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}</NativeSelect>
            </Field>
            <Field label="Escopo do serviço" htmlFor="md-s" className="sm:col-span-2"><Textarea id="md-s" rows={3} maxLength={20000} value={m.scope} onChange={(e) => setM({ ...m, scope: e.target.value })} placeholder="O que está incluído e o que não está." /></Field>
            <div className="space-y-3">
              <Field label="Orçamento padrão" htmlFor="md-b"><CampoDinheiro id="md-b" valor={m.default_budget} onChange={(c) => c !== null && setM({ ...m, default_budget: c })} /></Field>
              <label className="flex items-center gap-2 text-sm"><Checkbox checked={m.active} onCheckedChange={(x) => setM({ ...m, active: !!x })} /> Ativo</label>
            </div>
          </div>

          <section className="space-y-2">
            <div className="flex items-center justify-between"><p className="text-sm font-medium">Fases ({m.template_phases.length})</p>
              <Button type="button" size="sm" variant="outline" onClick={() => setM({ ...m, template_phases: [...m.template_phases, { name: '', position: m.template_phases.length, offset_days: duracao(m), duration_days: 5 }] })}><Plus /> Fase</Button></div>
            {m.template_phases.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_90px_90px_auto] items-end gap-2">
                <Input aria-label="Nome da fase" placeholder="Nome da fase" maxLength={100} value={p.name} onChange={(e) => setFase(i, { name: e.target.value })} />
                <Field label="Começa no dia" htmlFor={`fp-o-${i}`}><Input id={`fp-o-${i}`} type="number" min={0} max={730} value={p.offset_days} onChange={(e) => setFase(i, { offset_days: Number(e.target.value) })} /></Field>
                <Field label="Dura (dias)" htmlFor={`fp-d-${i}`}><Input id={`fp-d-${i}`} type="number" min={1} max={730} value={p.duration_days} onChange={(e) => setFase(i, { duration_days: Number(e.target.value) })} /></Field>
                <Button type="button" size="icon" variant="ghost" aria-label="Remover fase" onClick={() => removerFase(i)}><X /></Button>
              </div>
            ))}
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between"><p className="text-sm font-medium">Tarefas ({m.template_tasks.length})</p>
              <Button type="button" size="sm" variant="outline" onClick={() => setM({ ...m, template_tasks: [...m.template_tasks, { title: '', description: '', position: m.template_tasks.length, phase_position: m.template_phases.length ? m.template_phases.length - 1 : null, offset_days: 0, duration_days: 1, priority: 'normal', checklist: [] }] })}><Plus /> Tarefa</Button></div>
            {m.template_tasks.map((t, i) => (
              <div key={i} className="space-y-2 rounded-md border p-3">
                <div className="grid gap-2 sm:grid-cols-[1fr_160px_auto]">
                  <Input aria-label="Título da tarefa" placeholder="Título da tarefa" maxLength={200} value={t.title} onChange={(e) => setTarefa(i, { title: e.target.value })} />
                  <NativeSelect aria-label="Fase" value={t.phase_position ?? ''} onChange={(e) => setTarefa(i, { phase_position: e.target.value === '' ? null : Number(e.target.value) })}>
                    <option value="">Sem fase</option>
                    {m.template_phases.map((p, j) => <option key={j} value={j}>{p.name || `Fase ${j + 1}`}</option>)}
                  </NativeSelect>
                  <Button type="button" size="icon" variant="ghost" aria-label="Remover tarefa" onClick={() => setM({ ...m, template_tasks: m.template_tasks.filter((_, j) => j !== i).map((x, j) => ({ ...x, position: j })) })}><X /></Button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <Field label="Começa no dia" htmlFor={`ft-o-${i}`}><Input id={`ft-o-${i}`} type="number" min={0} max={730} value={t.offset_days} onChange={(e) => setTarefa(i, { offset_days: Number(e.target.value) })} /></Field>
                  <Field label="Dura (dias)" htmlFor={`ft-d-${i}`}><Input id={`ft-d-${i}`} type="number" min={1} max={730} value={t.duration_days} onChange={(e) => setTarefa(i, { duration_days: Number(e.target.value) })} /></Field>
                  <Field label="Prioridade" htmlFor={`ft-p-${i}`}>
                    <NativeSelect id={`ft-p-${i}`} value={t.priority} onChange={(e) => setTarefa(i, { priority: e.target.value as typeof t.priority })}>{PRIORIDADES.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</NativeSelect>
                  </Field>
                </div>
                <Textarea rows={2} aria-label="Checklist (um item por linha)" placeholder="Checklist: um item por linha" value={t.checklist.join('\n')} onChange={(e) => setTarefa(i, { checklist: e.target.value.split('\n').slice(0, 30) })} />
              </div>
            ))}
          </section>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-modelo" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar modelo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
