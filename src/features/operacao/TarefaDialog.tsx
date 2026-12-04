import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { History, Loader2, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { MotivoDialog } from '@/components/common/MotivoDialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { dataHora } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import {
  adicionarItem, chavesOp, definirEtiquetas, detalheTarefa, excluirTarefa, listarFases, listarProjetos, marcarItem, pedirRefacao, removerItem, salvarTarefa,
  type DadosTarefa, type Tarefa,
} from './api'
import { SeletorCor, SeletorEtiquetas } from './Etiquetas'
import { BotaoCronometro } from '@/features/timesheet/Cronometro'
import { useDepartamentos } from '@/features/configuracoes/Administracao'
import { chavesTs, minutosDaTarefa } from '@/features/timesheet/api'
import { ETAPAS_TAREFA, PRIORIDADES } from './regras'

export function TarefaDialog({ tarefa, projetoInicial, onFechar }: { tarefa?: Tarefa; projetoInicial?: string; onFechar: () => void }) {
  const { org, conta, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const det = useQuery({ queryKey: chavesOp.tarefa(tarefa?.id ?? ''), queryFn: () => detalheTarefa(tarefa!.id), enabled: Boolean(tarefa) })
  const [f, setF] = useState<DadosTarefa>(
    tarefa
      ? { project_id: tarefa.project_id, title: tarefa.title, description: tarefa.description, owner_id: tarefa.owner_id, due_date: tarefa.due_date, priority: tarefa.priority, stage: tarefa.stage,
          start_date: tarefa.start_date, phase_id: tarefa.phase_id, cover_color: tarefa.cover_color, department_id: tarefa.department_id }
      : { project_id: projetoInicial ?? null, title: '', description: '', owner_id: conta?.id ?? null, due_date: null, priority: 'normal', stage: 'a_fazer', start_date: null, phase_id: null, cover_color: null, department_id: null },
  )
  const etiquetasAtuais = tarefa?.etiquetas.map((e) => e.label_id) ?? []
  const [etiquetas, setEtiquetas] = useState<string[]>(etiquetasAtuais)
  const [refazer, setRefazer] = useState(false)
  const deps = useDepartamentos()
  const tempo = useQuery({ queryKey: chavesTs.tarefa(tarefa?.id ?? ''), queryFn: () => minutosDaTarefa(tarefa!.id), enabled: Boolean(tarefa) })
  const fases = useQuery({ queryKey: chavesOp.fases(f.project_id ?? ''), queryFn: () => listarFases(f.project_id!), enabled: Boolean(f.project_id) })
  const [rascunho, setRascunho] = useState<string[]>([])
  const [item, setItem] = useState('')
  const [erro, setErro] = useState('')
  const responsavel = tarefa?.owner_id === conta?.id
  const editavel = pode.editar
  const podeEtapa = editavel || responsavel

  const recarregar = () => {
    void qc.invalidateQueries({ queryKey: chavesOp.tarefas(org) })
    void qc.invalidateQueries({ queryKey: chavesOp.projetos(org) })
    if (tarefa) void qc.invalidateQueries({ queryKey: chavesOp.tarefa(tarefa.id) })
  }
  const salvar = useMutation({
    mutationFn: async () => {
      if (!editavel) return salvarTarefa(org, { stage: f.stage } as DadosTarefa, tarefa!.id)
      const id = await salvarTarefa(org, { ...f, title: f.title.trim(), description: f.description.trim() }, tarefa?.id, rascunho)
      await definirEtiquetas(org, id, etiquetasAtuais, etiquetas)
      return id
    },
    onSuccess: () => {
      toast.success(tarefa ? 'Tarefa atualizada.' : 'Tarefa criada.')
      recarregar()
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const refacao = useMutation({
    mutationFn: (motivo: string) => pedirRefacao(tarefa!.id, motivo),
    onSuccess: (n) => { toast.success(`Refação nº ${n} registrada; a tarefa voltou para "Em andamento".`); recarregar(); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const podeRefacao = tarefa && (pode.editar || pode.revisar) && ['em_revisao', 'concluida'].includes(tarefa.stage)
  const acao = useMutation({ mutationFn: (fn: () => Promise<unknown>) => fn(), onSuccess: recarregar, onError: (e) => toast.error(mensagemErro(e)) })
  const excluir = useMutation({
    mutationFn: () => excluirTarefa(tarefa!.id),
    onSuccess: () => {
      toast.success('Tarefa excluída.')
      recarregar()
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  function adicionar() {
    const texto = item.trim()
    if (!texto) return
    if (tarefa) acao.mutate(() => adicionarItem(org, tarefa.id, texto, det.data?.itens.length ?? 0).then(() => setItem('')))
    else {
      setRascunho((r) => [...r, texto])
      setItem('')
    }
  }

  const itens = tarefa ? det.data?.itens ?? [] : rascunho.map((text, i) => ({ id: String(i), text, done: false, position: i }))

  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{tarefa ? (editavel ? 'Editar tarefa' : tarefa.title) : 'Nova tarefa'}</DialogTitle>
          <DialogDescription>{!editavel && (responsavel ? 'Você é o responsável: pode mudar a etapa e marcar o checklist.' : 'Somente leitura.')}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault()
            if (!f.title.trim()) return setErro('Informe o título da tarefa.')
            salvar.mutate()
          }}
        >
          <Field label="Título" htmlFor="tf-titulo" obrigatorio>
            <Input id="tf-titulo" maxLength={200} disabled={!editavel} value={f.title} onChange={(e) => { setF({ ...f, title: e.target.value }); setErro('') }} />
          </Field>
          <Field label="Descrição" htmlFor="tf-desc">
            <Textarea id="tf-desc" maxLength={5000} disabled={!editavel} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Responsável" htmlFor="tf-resp">
              <NativeSelect id="tf-resp" disabled={!editavel} value={f.owner_id ?? ''} onChange={(e) => setF({ ...f, owner_id: e.target.value || null })}>
                <option value="">Não atribuído</option>
                {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Projeto" htmlFor="tf-proj">
              <NativeSelect id="tf-proj" disabled={!editavel} value={f.project_id ?? ''} onChange={(e) => setF({ ...f, project_id: e.target.value || null, phase_id: null })}>
                <option value="">Sem projeto</option>
                {projetos.data?.filter((p) => p.status !== 'cancelado' || p.id === f.project_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </NativeSelect>
            </Field>
            {f.project_id && !!fases.data?.length && (
              <Field label="Fase do projeto" htmlFor="tf-fase">
                <NativeSelect id="tf-fase" disabled={!editavel} value={f.phase_id ?? ''} onChange={(e) => setF({ ...f, phase_id: e.target.value || null })}>
                  <option value="">Sem fase</option>
                  {fases.data.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                </NativeSelect>
              </Field>
            )}
            {deps.length > 0 && (
              <Field label="Departamento" htmlFor="tf-dep">
                <NativeSelect id="tf-dep" disabled={!editavel} value={f.department_id ?? ''} onChange={(e) => setF({ ...f, department_id: e.target.value || null })}>
                  <option value="">Nenhum</option>
                  {deps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </NativeSelect>
              </Field>
            )}
            <Field label="Início" htmlFor="tf-ini" ajuda="Usado no cronograma (Gantt).">
              <Input id="tf-ini" type="date" disabled={!editavel} value={f.start_date ?? ''} onChange={(e) => setF({ ...f, start_date: e.target.value || null })} />
            </Field>
            <Field label="Prazo" htmlFor="tf-prazo">
              <Input id="tf-prazo" type="date" disabled={!editavel} min={f.start_date ?? undefined} value={f.due_date ?? ''} onChange={(e) => setF({ ...f, due_date: e.target.value || null })} />
            </Field>
            <Field label="Prioridade" htmlFor="tf-prio">
              <NativeSelect id="tf-prio" disabled={!editavel} value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value as DadosTarefa['priority'] })}>
                {PRIORIDADES.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </NativeSelect>
            </Field>
          </div>
          {tarefa && <BotaoCronometro tarefa={tarefa.id} projeto={tarefa.project_id} total={tempo.data} />}
          <Field label="Etiquetas" htmlFor="tf-etq">
            <SeletorEtiquetas valor={etiquetas} onChange={setEtiquetas} desabilitado={!editavel} />
          </Field>
          {editavel && (
            <Field label="Capa do cartão" htmlFor="tf-capa">
              <SeletorCor valor={f.cover_color} onChange={(c) => setF({ ...f, cover_color: c })} nenhuma />
            </Field>
          )}
          {tarefa && (tarefa.rework_count > 0 || podeRefacao) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/30 p-2.5 text-sm">
              <span className={tarefa.rework_count ? 'font-medium text-warning' : 'text-muted-foreground'}>
                {tarefa.rework_count ? `${tarefa.rework_count} refação(ões)` : 'Nenhuma refação'}
              </span>
              {podeRefacao && <Button type="button" size="sm" variant="outline" onClick={() => setRefazer(true)}><RotateCcw /> Pedir refação</Button>}
            </div>
          )}
          <Field label="Etapa" htmlFor="tf-etapa">
            <NativeSelect id="tf-etapa" disabled={!podeEtapa} value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value as DadosTarefa['stage'] })}>
              {ETAPAS_TAREFA.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </NativeSelect>
          </Field>

          <div className="space-y-2">
            <p className="text-sm font-medium">
              Checklist {itens.length > 0 && <span className="text-xs text-muted-foreground">{itens.filter((i) => i.done).length}/{itens.length}</span>}
            </p>
            {itens.map((i, idx) => (
              <div key={i.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  aria-label={i.text}
                  className="size-4 accent-primary"
                  checked={i.done}
                  disabled={!tarefa || !podeEtapa || acao.isPending}
                  onChange={(e) => acao.mutate(() => marcarItem(i.id, e.target.checked))}
                />
                <span className={`min-w-0 flex-1 break-words text-sm ${i.done ? 'text-muted-foreground line-through' : ''}`}>{i.text}</span>
                {editavel && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`Remover ${i.text}`}
                    onClick={() => (tarefa ? acao.mutate(() => removerItem(i.id)) : setRascunho((r) => r.filter((_, j) => j !== idx)))}
                  >
                    <X />
                  </Button>
                )}
              </div>
            ))}
            {editavel && (
              <div className="flex gap-2">
                <Input
                  aria-label="Item do checklist"
                  placeholder="Adicionar item"
                  maxLength={300}
                  value={item}
                  onChange={(e) => setItem(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      adicionar()
                    }
                  }}
                />
                <Button type="button" variant="outline" size="icon" aria-label="Adicionar item" disabled={!item.trim()} onClick={adicionar}>
                  <Plus />
                </Button>
              </div>
            )}
          </div>

          {tarefa && det.data && det.data.historico.length > 0 && (
            <div className="border-t pt-3">
              <p className="mb-2 text-xs font-semibold text-muted-foreground">Histórico</p>
              <ol className="max-h-40 space-y-1.5 overflow-y-auto">
                {det.data.historico.map((h) => (
                  <li key={h.id} className="flex gap-2 text-xs">
                    <History className="mt-0.5 size-3 shrink-0 text-muted-foreground" />
                    <span>
                      {h.text} <span className="text-muted-foreground">· {h.actor_name} · {dataHora(h.created_at)}</span>
                    </span>
                  </li>
                ))}
              </ol>
            </div>
          )}

          {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
          <div className="flex justify-between gap-2 border-t pt-4">
            {tarefa && editavel ? (
              <Button type="button" variant="ghost" className="text-destructive" disabled={excluir.isPending} onClick={() => window.confirm('Excluir a tarefa, o checklist e o histórico?') && excluir.mutate()}>
                <Trash2 /> Excluir
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={onFechar}>{podeEtapa ? 'Cancelar' : 'Fechar'}</Button>
              {podeEtapa && (
                <Button type="submit" disabled={salvar.isPending}>
                  {salvar.isPending && <Loader2 className="animate-spin" />} Salvar tarefa
                </Button>
              )}
            </div>
          </div>
        </form>
        <MotivoDialog
          aberto={refazer}
          titulo="Pedir refação"
          descricao="A tarefa volta para Em andamento e o motivo fica no histórico e nos relatórios de refação."
          sugestoes={['Fora do briefing', 'Erro de ortografia', 'Identidade visual do cliente', 'Pedido do cliente']}
          confirmar="Pedir refação"
          onFechar={() => setRefazer(false)}
          onConfirmar={async (m) => { await refacao.mutateAsync(m); setRefazer(false) }}
        />
      </DialogContent>
    </Dialog>
  )
}
