import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, CheckCircle2, Circle, ClipboardList, Columns3, Flag, GanttChart, List, Pencil, Plus, RotateCcw, Search, Tags, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { data, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { chavesOp, listarProjetos, listarTarefas, mudarEtapa, type Tarefa } from './api'
import { atrasada, contagemTarefas, cor, ETAPAS_TAREFA, nomePrioridade, ordenarTarefas, type EtapaTarefa } from './regras'
import { Chip, GerenciarEtiquetas, useEtiquetas } from './Etiquetas'
import { Gantt } from './Gantt'
import { useDepartamentos } from '@/features/configuracoes/Administracao'
import { TarefaDialog } from './TarefaDialog'

const urgente = (t: Tarefa) => t.priority === 'alta' || t.priority === 'urgente'

export function TarefasPage() {
  const { org, conta, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos, nome } = useEquipe()
  const q = useQuery({ queryKey: chavesOp.tarefas(org), queryFn: () => listarTarefas(org) })
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const [visao, setVisao] = useState<'lista' | 'quadro' | 'gantt'>('lista')
  const [etiqueta, setEtiqueta] = useState('')
  const [departamento, setDepartamento] = useState('')
  const deps = useDepartamentos()
  const [gerirEtiquetas, setGerirEtiquetas] = useState(false)
  const etq = useEtiquetas()
  const [busca, setBusca] = useState('')
  const [etapa, setEtapa] = useState('')
  const [dono, setDono] = useState('')
  const [projeto, setProjeto] = useState('')
  const [soAtrasadas, setSoAtrasadas] = useState(false)
  const [aberta, setAberta] = useState<Tarefa | 'nova' | null>(null)
  const [arrastando, setArrastando] = useState<EtapaTarefa | null>(null)
  const dia = hoje()

  // link direto (?tarefa=id), usado pelas notificações e pelo assistente
  const [params, setParams] = useSearchParams()
  const linkTarefa = params.get('tarefa')
  useEffect(() => {
    if (!linkTarefa || !q.data) return
    const t = q.data.find((x) => x.id === linkTarefa)
    if (t) setAberta(t)
    setParams((p) => { p.delete('tarefa'); return p }, { replace: true })
  }, [linkTarefa, q.data, setParams])

  const mover = useMutation({
    mutationFn: (v: { id: string; stage: EtapaTarefa }) => mudarEtapa(v.id, v.stage),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: chavesOp.tarefas(org) })
      void qc.invalidateQueries({ queryKey: chavesOp.projetos(org) })
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const nomeProjeto = (id: string | null) => projetos.data?.find((p) => p.id === id)?.name ?? 'Sem projeto'
  const podeMover = (t: Tarefa) => pode.editar || t.owner_id === conta?.id

  const tarefas = q.data ?? []
  const filtradas = useMemo(() => {
    const termo = busca.trim().toLowerCase()
    return ordenarTarefas(
      tarefas.filter(
        (t) =>
          (!termo || `${t.title} ${nomeProjeto(t.project_id)} ${nome(t.owner_id)}`.toLowerCase().includes(termo)) &&
          (!etapa || t.stage === etapa) &&
          (!dono || (dono === 'eu' ? t.owner_id === conta?.id : t.owner_id === dono)) &&
          (!projeto || (projeto === 'sem' ? !t.project_id : t.project_id === projeto)) &&
          (!soAtrasadas || atrasada(t, dia)) &&
          (!etiqueta || t.etiquetas.some((e) => e.label_id === etiqueta)) &&
          (!departamento || t.department_id === departamento),
      ),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tarefas, busca, etapa, dono, projeto, soAtrasadas, etiqueta, departamento, dia, projetos.data, ativos])
  const c = contagemTarefas(tarefas, dia)

  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />

  return (
    <div className="space-y-5">
      <PageHeader titulo="Tarefas" descricao="Tarefas da equipe com responsáveis, prazos, prioridade, etiquetas e checklist." acoes={pode.editar && (
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setGerirEtiquetas(true)}><Tags /> Etiquetas</Button>
          <Button onClick={() => setAberta('nova')}><Plus /> Nova tarefa</Button>
        </div>
      )} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Em aberto', c.abertas, ClipboardList, 'text-foreground'],
          ['Em andamento', c.andamento, Columns3, 'text-primary'],
          ['Atrasadas', c.atrasadas, CalendarDays, 'text-destructive'],
          ['Concluídas', c.concluidas, CheckCircle2, 'text-success'],
        ].map(([rotulo, n, Icone, cor]) => {
          const I = Icone as typeof ClipboardList
          return (
            <div key={String(rotulo)} className="flex items-center gap-3 rounded-lg bg-card p-4 shadow-card">
              <I className={`size-5 ${cor}`} />
              <div>
                <p className="text-xs text-muted-foreground">{String(rotulo)}</p>
                <p className="text-2xl font-semibold tabular-nums">{String(n)}</p>
              </div>
            </div>
          )
        })}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Buscar tarefas" placeholder="Buscar tarefa, projeto ou responsável" value={busca} onChange={(e) => setBusca(e.target.value)} className="pl-9" />
        </div>
        <NativeSelect aria-label="Filtrar etapa" className="w-40" value={etapa} onChange={(e) => setEtapa(e.target.value)}>
          <option value="">Todas as etapas</option>
          {ETAPAS_TAREFA.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Filtrar responsável" className="w-44" value={dono} onChange={(e) => setDono(e.target.value)}>
          <option value="">Todos os responsáveis</option>
          <option value="eu">Minhas tarefas</option>
          {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
        </NativeSelect>
        <NativeSelect aria-label="Filtrar projeto" className="w-44" value={projeto} onChange={(e) => setProjeto(e.target.value)}>
          <option value="">Todos os projetos</option>
          <option value="sem">Sem projeto</option>
          {projetos.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </NativeSelect>
        {deps.length > 0 && (
          <NativeSelect aria-label="Filtrar departamento" className="w-44" value={departamento} onChange={(e) => setDepartamento(e.target.value)}>
            <option value="">Todos os departamentos</option>
            {deps.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </NativeSelect>
        )}
        {etq.lista.length > 0 && (
          <NativeSelect aria-label="Filtrar etiqueta" className="w-40" value={etiqueta} onChange={(e) => setEtiqueta(e.target.value)}>
            <option value="">Todas as etiquetas</option>
            {etq.lista.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </NativeSelect>
        )}
        <Button variant={soAtrasadas ? 'secondary' : 'outline'} aria-pressed={soAtrasadas} onClick={() => setSoAtrasadas(!soAtrasadas)}>
          <CalendarDays /> Atrasadas
        </Button>
        <div className="flex rounded-lg border bg-card p-0.5">
          <button onClick={() => setVisao('lista')} className={cn('flex items-center gap-1 rounded-md px-2.5 py-1 text-xs', visao === 'lista' && 'bg-primary text-white')}><List className="size-3.5" /> Lista</button>
          <button onClick={() => setVisao('quadro')} className={cn('flex items-center gap-1 rounded-md px-2.5 py-1 text-xs', visao === 'quadro' && 'bg-primary text-white')}><Columns3 className="size-3.5" /> Quadro</button>
          <button onClick={() => setVisao('gantt')} className={cn('flex items-center gap-1 rounded-md px-2.5 py-1 text-xs', visao === 'gantt' && 'bg-primary text-white')}><GanttChart className="size-3.5" /> Gantt</button>
        </div>
      </div>

      {q.isLoading ? (
        <Carregando />
      ) : !filtradas.length ? (
        <div className="rounded-lg bg-card shadow-card">
          <Vazio
            titulo={tarefas.length ? 'Nenhuma tarefa encontrada' : 'Nenhuma tarefa cadastrada'}
            descricao={tarefas.length ? 'Ajuste os filtros.' : undefined}
            acao={!tarefas.length && pode.editar && <Button variant="outline" onClick={() => setAberta('nova')}><Plus /> Nova tarefa</Button>}
          />
        </div>
      ) : visao === 'lista' ? (
        <div className="overflow-x-auto rounded-lg bg-card shadow-card">
          <table className="w-full min-w-[760px] text-left text-sm">
            <thead className="border-b text-xs text-muted-foreground">
              <tr>{['Tarefa', 'Responsável', 'Prazo', 'Prioridade', 'Etapa', ''].map((h, i) => <th key={i} className="px-3 py-3 font-medium">{h}</th>)}</tr>
            </thead>
            <tbody>
              {filtradas.map((t) => (
                <tr key={t.id} className="border-b last:border-0 hover:bg-muted/30">
                  <td className="max-w-80 px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <Button
                        size="icon"
                        variant="ghost"
                        disabled={!podeMover(t) || mover.isPending}
                        aria-label={t.stage === 'concluida' ? `Reabrir ${t.title}` : `Concluir ${t.title}`}
                        onClick={() => mover.mutate({ id: t.id, stage: t.stage === 'concluida' ? 'a_fazer' : 'concluida' })}
                      >
                        {t.stage === 'concluida' ? <CheckCircle2 className="text-success" /> : <Circle className="text-muted-foreground" />}
                      </Button>
                      <div className="min-w-0">
                        <button className={cn('text-left font-medium hover:text-primary', t.stage === 'concluida' && 'text-muted-foreground line-through')} onClick={() => setAberta(t)}>
                          {t.title}
                        </button>
                        <p className="text-xs text-muted-foreground">
                          {nomeProjeto(t.project_id)}
                          {t.checklist.length ? ` · ${t.checklist.filter((s) => s.done).length}/${t.checklist.length}` : ''}
                          {t.rework_count > 0 && <span className="ml-1 text-warning"> · {t.rework_count} refação(ões)</span>}
                        </p>
                        {t.etiquetas.length > 0 && (
                          <div className="mt-1 flex flex-wrap gap-1">{t.etiquetas.map((e) => { const x = etq.porId(e.label_id); return x ? <Chip key={e.label_id} e={x} pequeno /> : null })}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5">{t.owner_id ? nome(t.owner_id) : <span className="text-muted-foreground">Não atribuído</span>}</td>
                  <td className={cn('px-3 py-2.5', atrasada(t, dia) && 'font-medium text-destructive')}>{t.due_date ? data(t.due_date) : '—'}</td>
                  <td className={cn('px-3 py-2.5', urgente(t) ? 'text-destructive' : 'text-muted-foreground')}>{nomePrioridade(t.priority)}</td>
                  <td className="px-3 py-2.5">
                    <NativeSelect aria-label={`Etapa de ${t.title}`} className="h-9" value={t.stage} disabled={!podeMover(t)} onChange={(e) => mover.mutate({ id: t.id, stage: e.target.value as EtapaTarefa })}>
                      {ETAPAS_TAREFA.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
                    </NativeSelect>
                  </td>
                  <td className="pr-2">
                    <Button variant="ghost" size="icon" aria-label={`Abrir ${t.title}`} onClick={() => setAberta(t)}><Pencil /></Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : visao === 'gantt' ? (
        <div className="rounded-lg bg-card p-3 shadow-card">
          <Gantt hoje={dia} vazio="Nenhuma tarefa filtrada tem início ou prazo." linhas={[...filtradas].sort((a, b) => (a.start_date ?? a.due_date ?? '9').localeCompare(b.start_date ?? b.due_date ?? '9')).map((t) => ({
            id: t.id, titulo: t.title, inicio: t.start_date, fim: t.due_date, cor: t.cover_color ? cor(t.cover_color).fundo : 'bg-primary',
            concluido: t.stage === 'concluida', atrasado: atrasada(t, dia), detalhe: nome(t.owner_id), onAbrir: () => setAberta(t),
          }))} />
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {ETAPAS_TAREFA.map((s) => {
            const itens = filtradas.filter((t) => t.stage === s.id)
            return (
              <section
                key={s.id}
                className={cn('min-w-0 rounded-lg bg-muted/50 p-2', arrastando === s.id && 'ring-2 ring-primary')}
                onDragOver={(e) => { e.preventDefault(); setArrastando(s.id) }}
                onDragLeave={() => setArrastando(null)}
                onDrop={(e) => {
                  setArrastando(null)
                  const t = tarefas.find((x) => x.id === e.dataTransfer.getData('text/plain'))
                  if (t && t.stage !== s.id) {
                    if (!podeMover(t)) return toast.error('Só editores ou o responsável mudam a etapa desta tarefa.')
                    mover.mutate({ id: t.id, stage: s.id })
                  }
                }}
              >
                <header className={cn('mb-2 flex items-center justify-between border-b-2 px-1 pb-2 text-sm font-semibold', s.cor)}>
                  <span>{s.nome}</span>
                  <span className="text-muted-foreground">{itens.length}</span>
                </header>
                <div className="space-y-2">
                  {itens.map((t) => (
                    <article
                      key={t.id}
                      draggable={podeMover(t)}
                      onDragStart={(e) => e.dataTransfer.setData('text/plain', t.id)}
                      onClick={() => setAberta(t)}
                      className="cursor-pointer space-y-2 overflow-hidden rounded-lg border bg-card p-3 shadow-card hover:border-primary"
                    >
                      {t.cover_color && <div className={cn('-mx-3 -mt-3 mb-2 h-2', cor(t.cover_color).fundo)} />}
                      {t.etiquetas.length > 0 && (
                        <div className="flex flex-wrap gap-1">{t.etiquetas.map((e) => { const x = etq.porId(e.label_id); return x ? <Chip key={e.label_id} e={x} pequeno /> : null })}</div>
                      )}
                      <div className="flex items-start justify-between gap-2">
                        <p className={cn('text-sm font-medium', t.stage === 'concluida' && 'text-muted-foreground line-through')}>{t.title}</p>
                        <Flag className={cn('size-4 shrink-0', urgente(t) ? 'text-destructive' : 'text-muted-foreground')} />
                      </div>
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        {nomeProjeto(t.project_id)}
                        {t.rework_count > 0 && <span className="ml-auto flex items-center gap-0.5 text-warning" title="Refações"><RotateCcw className="size-3" /> {t.rework_count}</span>}
                      </p>
                      <div className="flex items-center justify-between text-xs">
                        <span className="flex items-center gap-1 text-muted-foreground"><UserRound className="size-3" /> {t.owner_id ? nome(t.owner_id) : 'Não atribuído'}</span>
                        <span className={cn('flex items-center gap-1', atrasada(t, dia) ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                          <CalendarDays className="size-3" /> {t.due_date ? data(t.due_date).slice(0, 5) : 'Sem prazo'}
                        </span>
                      </div>
                      {t.checklist.length > 0 && (
                        <div className="h-1 overflow-hidden rounded-full bg-muted">
                          <div className="h-full bg-success" style={{ width: `${(t.checklist.filter((x) => x.done).length / t.checklist.length) * 100}%` }} />
                        </div>
                      )}
                    </article>
                  ))}
                  {!itens.length && <p className="py-6 text-center text-xs text-muted-foreground">Nenhuma tarefa</p>}
                </div>
              </section>
            )
          })}
        </div>
      )}

      {gerirEtiquetas && <GerenciarEtiquetas onFechar={() => setGerirEtiquetas(false)} />}
      {aberta && (
        <TarefaDialog key={aberta === 'nova' ? 'nova' : aberta.id} tarefa={aberta === 'nova' ? undefined : aberta} onFechar={() => setAberta(null)} />
      )}
    </div>
  )
}
