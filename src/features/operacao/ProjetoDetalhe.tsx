import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, CheckCircle2, Circle, Columns3, LayoutTemplate, Loader2, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Carregando } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { brlCurto, data, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  aplicarModelo, chavesOp, excluirColuna, liberarConvidado, listarConvidadosProjeto, removerConvidado, excluirFase, excluirProjeto, iniciarQuadro, listarColunas, listarFases, listarModelos, listarTarefas, moverCartao,
  mudarEtapa, salvarColuna, salvarFase, type Coluna, type Fase, type Projeto, type Tarefa,
} from './api'
import { Chip, useEtiquetas } from './Etiquetas'
import { Gantt, type LinhaGantt } from './Gantt'
import { atrasada, cor, ETAPAS_TAREFA, nomeEtapaTarefa, ordenarTarefas, progresso, projetoAtrasado, SITUACOES_PROJETO, TIPOS_PROJETO, type EtapaTarefa } from './regras'
import { TarefaDialog } from './TarefaDialog'

const situacao = (s: string) => SITUACOES_PROJETO.find((x) => x.id === s) ?? SITUACOES_PROJETO[0]
const tipo = (k: string) => TIPOS_PROJETO.find((x) => x.id === k)?.nome ?? k

export function ProjetoDetalhe({ projeto, nomeCliente, onEditar, onFechar }: { projeto: Projeto; nomeCliente: string; onEditar: () => void; onFechar: () => void }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const tarefasQ = useQuery({ queryKey: chavesOp.tarefas(org), queryFn: () => listarTarefas(org) })
  const fasesQ = useQuery({ queryKey: chavesOp.fases(projeto.id), queryFn: () => listarFases(projeto.id) })
  const [tarefa, setTarefa] = useState<Tarefa | 'nova' | null>(null)
  const [modelo, setModelo] = useState(false)
  const tarefas = (tarefasQ.data ?? []).filter((t) => t.project_id === projeto.id)
  const fases = fasesQ.data ?? []
  const dia = hoje()
  const s = situacao(projeto.status)
  const excluir = useMutation({
    mutationFn: () => excluirProjeto(projeto.id),
    onSuccess: () => { toast.success('Projeto excluído.'); void qc.invalidateQueries({ queryKey: chavesOp.projetos(org) }); onFechar() },
    onError: (e) => toast.error(/foreign key|violates/i.test(String((e as Error).message)) ? 'O projeto tem tarefas, eventos ou lançamentos. Marque-o como cancelado.' : mensagemErro(e)),
  })

  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[94vh] max-w-6xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2 font-display text-xl">{projeto.name} <Badge variant={s.variante}>{s.nome}</Badge></DialogTitle>
          <DialogDescription>{nomeCliente} · {tipo(projeto.kind)} · {progresso(projeto.tarefas)}% concluído</DialogDescription>
        </DialogHeader>
        <Tabs defaultValue="geral">
          <TabsList className="flex-wrap">
            <TabsTrigger value="geral">Visão geral</TabsTrigger>
            <TabsTrigger value="quadro">Quadro</TabsTrigger>
            <TabsTrigger value="cronograma">Cronograma</TabsTrigger>
            <TabsTrigger value="fases">Fases ({fases.length})</TabsTrigger>
            <TabsTrigger value="tarefas">Tarefas ({tarefas.length})</TabsTrigger>
          </TabsList>

          <TabsContent value="geral" className="mt-4 space-y-4">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border bg-muted/40 p-4 text-sm md:grid-cols-4">
              <div><dt className="text-[11px] text-muted-foreground">Início</dt><dd>{data(projeto.start_date)}</dd></div>
              <div><dt className="text-[11px] text-muted-foreground">Entrega</dt><dd className={cn(projetoAtrasado(projeto, dia) && 'font-medium text-destructive')}>{data(projeto.due_date)}</dd></div>
              <div><dt className="text-[11px] text-muted-foreground">Orçamento</dt><dd>{projeto.budget ? brlCurto(projeto.budget) : '—'}</dd></div>
              <div><dt className="text-[11px] text-muted-foreground">Tarefas</dt><dd>{tarefas.filter((t) => t.stage === 'concluida').length}/{tarefas.length} concluídas · {tarefas.reduce((n, t) => n + t.rework_count, 0)} refação(ões)</dd></div>
            </dl>
            <div>
              <p className="mb-1 text-sm font-medium">Escopo contratado</p>
              {projeto.scope ? <p className="whitespace-pre-wrap rounded-md border p-3 text-sm">{projeto.scope}</p> : <p className="text-sm text-muted-foreground">Sem escopo registrado. Edite o projeto ou aplique um modelo de escopo.</p>}
            </div>
            {projeto.description && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{projeto.description}</p>}
            {pode.interno && <ConvidadosProjeto projeto={projeto} />}
            <div className="flex flex-wrap gap-2">
              {pode.editar && <Button variant="outline" onClick={onEditar}><Pencil /> Editar projeto</Button>}
              {pode.editar && <Button variant="outline" onClick={() => setModelo(true)}><LayoutTemplate /> Aplicar modelo de escopo</Button>}
              {pode.administrar && (
                <Button variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => window.confirm(`Excluir o projeto "${projeto.name}"?`) && excluir.mutate()}><Trash2 /> Excluir</Button>
              )}
            </div>
          </TabsContent>

          <TabsContent value="quadro" className="mt-4">
            <Quadro projeto={projeto} tarefas={tarefas} onAbrir={setTarefa} onNova={() => setTarefa('nova')} />
          </TabsContent>

          <TabsContent value="cronograma" className="mt-4">
            {tarefasQ.isLoading || fasesQ.isLoading ? <Carregando /> : <Cronograma fases={fases} tarefas={tarefas} onAbrir={setTarefa} />}
          </TabsContent>

          <TabsContent value="fases" className="mt-4">
            <Fases projeto={projeto} fases={fases} tarefas={tarefas} />
          </TabsContent>

          <TabsContent value="tarefas" className="mt-4">
            <ListaTarefas tarefas={tarefas} fases={fases} onAbrir={setTarefa} onNova={() => setTarefa('nova')} />
          </TabsContent>
        </Tabs>
        {tarefa && <TarefaDialog key={tarefa === 'nova' ? 'nova' : tarefa.id} tarefa={tarefa === 'nova' ? undefined : tarefa} projetoInicial={projeto.id} onFechar={() => setTarefa(null)} />}
        {modelo && <AplicarModelo projeto={projeto} onFechar={() => setModelo(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function ListaTarefas({ tarefas, fases, onAbrir, onNova }: { tarefas: Tarefa[]; fases: Fase[]; onAbrir: (t: Tarefa) => void; onNova: () => void }) {
  const { pode } = useAuth()
  const { nome } = useEquipe()
  const dia = hoje()
  const ordenadas = ordenarTarefas(tarefas)
  return (
    <div className="space-y-2">
      {pode.editar && <Button size="sm" variant="outline" onClick={onNova}><Plus /> Tarefa</Button>}
      {!ordenadas.length ? <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma tarefa neste projeto.</p> : (
        <ul className="space-y-1.5">
          {ordenadas.map((t) => (
            <li key={t.id}>
              <button onClick={() => onAbrir(t)} className="flex w-full items-center gap-2 rounded-md border bg-card p-2.5 text-left text-sm hover:border-primary">
                {t.stage === 'concluida' ? <CheckCircle2 className="size-4 shrink-0 text-success" /> : <Circle className="size-4 shrink-0 text-muted-foreground" />}
                <span className={cn('min-w-0 flex-1 truncate', t.stage === 'concluida' && 'text-muted-foreground line-through')}>{t.title}</span>
                {t.phase_id && <span className="hidden text-[11px] text-muted-foreground sm:inline">{fases.find((f) => f.id === t.phase_id)?.name}</span>}
                <span className="text-[11px] text-muted-foreground">{nome(t.owner_id)}</span>
                <span className="text-[11px] text-muted-foreground">{nomeEtapaTarefa(t.stage)}</span>
                <span className={cn('w-12 text-right text-[11px]', atrasada(t, dia) ? 'text-destructive' : 'text-muted-foreground')}>{t.due_date ? data(t.due_date).slice(0, 5) : ''}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function Cronograma({ fases, tarefas, onAbrir }: { fases: Fase[]; tarefas: Tarefa[]; onAbrir: (t: Tarefa) => void }) {
  const { nome } = useEquipe()
  const dia = hoje()
  const linha = (t: Tarefa): LinhaGantt => ({
    id: t.id, titulo: t.title, inicio: t.start_date, fim: t.due_date, cor: t.cover_color ? cor(t.cover_color).fundo : 'bg-primary',
    concluido: t.stage === 'concluida', atrasado: atrasada(t, dia), detalhe: nome(t.owner_id), onAbrir: () => onAbrir(t),
  })
  const ordenar = (ts: Tarefa[]) => [...ts].sort((a, b) => (a.start_date ?? a.due_date ?? '9').localeCompare(b.start_date ?? b.due_date ?? '9'))
  const linhas: LinhaGantt[] = []
  for (const f of fases) {
    const ts = tarefas.filter((t) => t.phase_id === f.id)
    linhas.push({ id: `f-${f.id}`, titulo: f.name, inicio: f.start_date, fim: f.due_date, cor: 'bg-tile-1', grupo: true })
    linhas.push(...ordenar(ts).map(linha))
  }
  const soltas = tarefas.filter((t) => !t.phase_id || !fases.some((f) => f.id === t.phase_id))
  if (fases.length && soltas.length) linhas.push({ id: 'f-sem', titulo: 'Sem fase', inicio: null, fim: null, cor: 'bg-muted-foreground', grupo: true })
  linhas.push(...ordenar(soltas).map(linha))
  return <Gantt linhas={linhas} hoje={dia} vazio="Dê datas de início e prazo às tarefas (ou aplique um modelo de escopo) para ver o cronograma." />
}

function Fases({ projeto, fases, tarefas }: { projeto: Projeto; fases: Fase[]; tarefas: Tarefa[] }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const [nova, setNova] = useState({ name: '', start_date: '', due_date: '' })
  const inval = () => { void qc.invalidateQueries({ queryKey: chavesOp.fases(projeto.id) }); void qc.invalidateQueries({ queryKey: chavesOp.tarefas(org) }) }
  const salvar = useMutation({
    mutationFn: (v: { f?: Fase; d: Pick<Fase, 'name' | 'position' | 'start_date' | 'due_date'> }) => salvarFase(org, projeto.id, v.d, v.f?.id),
    onSuccess: () => { setNova({ name: '', start_date: '', due_date: '' }); inval() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({ mutationFn: excluirFase, onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  const trocar = (i: number, j: number) => {
    const a = fases[i], b = fases[j]
    salvar.mutate({ f: a, d: { name: a.name, position: j, start_date: a.start_date, due_date: a.due_date } })
    salvar.mutate({ f: b, d: { name: b.name, position: i, start_date: b.start_date, due_date: b.due_date } })
  }
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Etapas de produção do projeto (ex.: Descoberta, Criação, Aprovação, Entrega). As tarefas podem ser ligadas a uma fase.</p>
      <ul className="space-y-2">
        {fases.map((f, i) => {
          const ts = tarefas.filter((t) => t.phase_id === f.id)
          return (
            <li key={f.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2.5 text-sm">
              <span className="min-w-40 flex-1 font-medium">{f.name}</span>
              <span className="text-xs text-muted-foreground">{data(f.start_date)} → {data(f.due_date)}</span>
              <span className="text-xs text-muted-foreground">{ts.filter((t) => t.stage === 'concluida').length}/{ts.length} tarefas</span>
              {pode.editar && (
                <div className="flex gap-1">
                  <Button size="icon" variant="ghost" aria-label="Subir" disabled={i === 0} onClick={() => trocar(i, i - 1)}><ArrowLeft className="rotate-90" /></Button>
                  <Button size="icon" variant="ghost" aria-label="Descer" disabled={i === fases.length - 1} onClick={() => trocar(i, i + 1)}><ArrowRight className="rotate-90" /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Renomear ${f.name}`} onClick={() => {
                    const n = window.prompt('Nome da fase', f.name)
                    if (n?.trim()) salvar.mutate({ f, d: { name: n, position: f.position, start_date: f.start_date, due_date: f.due_date } })
                  }}><Pencil /></Button>
                  <Button size="icon" variant="ghost" aria-label={`Excluir ${f.name}`} className="hover:text-destructive" onClick={() => window.confirm(`Excluir a fase "${f.name}"? As tarefas ficam sem fase.`) && excluir.mutate(f.id)}><Trash2 /></Button>
                </div>
              )}
            </li>
          )
        })}
        {!fases.length && <p className="text-sm text-muted-foreground">Nenhuma fase.</p>}
      </ul>
      {pode.editar && (
        <form className="grid gap-2 rounded-md border p-3 sm:grid-cols-[1fr_150px_150px_auto]" onSubmit={(e) => {
          e.preventDefault()
          if (!nova.name.trim()) return
          if (nova.start_date && nova.due_date && nova.due_date < nova.start_date) return toast.error('O fim não pode ser antes do início.')
          salvar.mutate({ d: { name: nova.name, position: fases.length, start_date: nova.start_date || null, due_date: nova.due_date || null } })
        }}>
          <Input placeholder="Nova fase" maxLength={100} value={nova.name} onChange={(e) => setNova({ ...nova, name: e.target.value })} />
          <Input type="date" aria-label="Início" value={nova.start_date} onChange={(e) => setNova({ ...nova, start_date: e.target.value })} />
          <Input type="date" aria-label="Fim" value={nova.due_date} onChange={(e) => setNova({ ...nova, due_date: e.target.value })} />
          <Button type="submit" disabled={!nova.name.trim() || salvar.isPending}><Plus /> Adicionar</Button>
        </form>
      )}
    </div>
  )
}

/** Quadro estilo Trello: colunas próprias do projeto (cada uma ligada a uma etapa) ou as 4 etapas padrão. */
function Quadro({ projeto, tarefas, onAbrir, onNova }: { projeto: Projeto; tarefas: Tarefa[]; onAbrir: (t: Tarefa) => void; onNova: () => void }) {
  const { org, conta, pode } = useAuth()
  const qc = useQueryClient()
  const { nome } = useEquipe()
  const etq = useEtiquetas()
  const colunasQ = useQuery({ queryKey: chavesOp.colunas(projeto.id), queryFn: () => listarColunas(projeto.id) })
  const [alvo, setAlvo] = useState<string | null>(null)
  const [editarColuna, setEditarColuna] = useState<Coluna | 'nova' | null>(null)
  const dia = hoje()
  const inval = () => {
    void qc.invalidateQueries({ queryKey: chavesOp.tarefas(org) })
    void qc.invalidateQueries({ queryKey: chavesOp.colunas(projeto.id) })
    void qc.invalidateQueries({ queryKey: chavesOp.projetos(org) })
  }
  const criar = useMutation({ mutationFn: () => iniciarQuadro(projeto.id), onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  const mover = useMutation({
    mutationFn: (v: { t: Tarefa; coluna?: string; etapa?: EtapaTarefa; pos: number }) => (v.coluna ? moverCartao(v.t.id, v.coluna, v.pos) : mudarEtapa(v.t.id, v.etapa!)),
    onSuccess: inval,
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const podeMover = (t: Tarefa) => pode.editar || t.owner_id === conta?.id
  const colunas = colunasQ.data ?? []
  const personalizado = colunas.length > 0
  const lista: { id: string; nome: string; etapa: EtapaTarefa; wip: number | null; coluna?: Coluna }[] = personalizado
    ? colunas.map((c) => ({ id: c.id, nome: c.name, etapa: c.stage, wip: c.wip_limit, coluna: c }))
    : ETAPAS_TAREFA.map((e) => ({ id: e.id, nome: e.nome, etapa: e.id, wip: null }))
  const daColuna = (c: (typeof lista)[number]) =>
    tarefas.filter((t) => (personalizado ? t.column_id === c.id || (!t.column_id && t.stage === c.etapa && colunas.find((x) => x.stage === c.etapa)?.id === c.id) : t.stage === c.etapa))
      .sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at))

  if (colunasQ.isLoading) return <Carregando />
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {pode.editar && <Button size="sm" variant="outline" onClick={onNova}><Plus /> Tarefa</Button>}
        {pode.editar && !personalizado && <Button size="sm" variant="outline" disabled={criar.isPending} onClick={() => criar.mutate()}><Columns3 /> Personalizar colunas</Button>}
        {pode.editar && personalizado && <Button size="sm" variant="outline" onClick={() => setEditarColuna('nova')}><Plus /> Coluna</Button>}
        <span className="text-xs text-muted-foreground">{personalizado ? 'Cada coluna corresponde a uma etapa; arraste os cartões.' : 'Quadro padrão por etapa. Personalize para criar colunas próprias (ex.: "Aprovação do cliente").'}</span>
      </div>
      <div className="flex gap-3 overflow-x-auto pb-2">
        {lista.map((c) => {
          const itens = daColuna(c)
          const estourou = c.wip !== null && itens.length > c.wip
          return (
            <section key={c.id}
              className={cn('flex w-64 shrink-0 flex-col rounded-lg bg-muted/50 p-2', alvo === c.id && 'ring-2 ring-primary')}
              onDragOver={(e) => { e.preventDefault(); setAlvo(c.id) }}
              onDragLeave={() => setAlvo(null)}
              onDrop={(e) => {
                setAlvo(null)
                const t = tarefas.find((x) => x.id === e.dataTransfer.getData('text/plain'))
                if (!t) return
                if (!podeMover(t)) return toast.error('Só editores ou o responsável movem esta tarefa.')
                mover.mutate(personalizado ? { t, coluna: c.id, pos: itens.length } : { t, etapa: c.etapa, pos: 0 })
              }}>
              <header className="mb-2 flex items-center gap-1 px-1 text-sm font-semibold">
                <span className="min-w-0 flex-1 truncate">{c.nome}</span>
                <span className={cn('text-xs', estourou ? 'font-bold text-destructive' : 'text-muted-foreground')} title={c.wip ? `Limite de ${c.wip} cartões` : undefined}>
                  {itens.length}{c.wip ? `/${c.wip}` : ''}
                </span>
                {c.coluna && pode.editar && <button aria-label={`Editar coluna ${c.nome}`} className="text-muted-foreground hover:text-primary" onClick={() => setEditarColuna(c.coluna!)}><Pencil className="size-3.5" /></button>}
              </header>
              {personalizado && <p className="-mt-1 mb-2 px-1 text-[10px] text-muted-foreground">Etapa: {nomeEtapaTarefa(c.etapa)}</p>}
              <div className="space-y-2">
                {itens.map((t) => (
                  <article key={t.id} draggable={podeMover(t)} onDragStart={(e) => e.dataTransfer.setData('text/plain', t.id)} onClick={() => onAbrir(t)}
                    className="cursor-pointer space-y-1.5 overflow-hidden rounded-md border bg-card p-2.5 shadow-card hover:border-primary">
                    {t.cover_color && <div className={cn('-mx-2.5 -mt-2.5 mb-1.5 h-2', cor(t.cover_color).fundo)} />}
                    {t.etiquetas.length > 0 && <div className="flex flex-wrap gap-1">{t.etiquetas.map((e) => { const x = etq.porId(e.label_id); return x ? <Chip key={e.label_id} e={x} pequeno /> : null })}</div>}
                    <p className={cn('text-sm font-medium', t.stage === 'concluida' && 'text-muted-foreground line-through')}>{t.title}</p>
                    <div className="flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
                      <span className="truncate">{nome(t.owner_id)}</span>
                      <span className="flex items-center gap-2">
                        {t.rework_count > 0 && <span className="flex items-center gap-0.5 text-warning"><RotateCcw className="size-3" />{t.rework_count}</span>}
                        {t.checklist.length > 0 && <span>{t.checklist.filter((x) => x.done).length}/{t.checklist.length}</span>}
                        {t.due_date && <span className={cn(atrasada(t, dia) && 'font-medium text-destructive')}>{data(t.due_date).slice(0, 5)}</span>}
                      </span>
                    </div>
                  </article>
                ))}
                {!itens.length && <p className="py-4 text-center text-xs text-muted-foreground">Solte aqui</p>}
              </div>
            </section>
          )
        })}
      </div>
      {editarColuna && <ColunaDialog projeto={projeto} coluna={editarColuna === 'nova' ? undefined : editarColuna} total={colunas.length} onFechar={() => setEditarColuna(null)} onMudou={inval} />}
    </div>
  )
}

function ColunaDialog({ projeto, coluna, total, onFechar, onMudou }: { projeto: Projeto; coluna?: Coluna; total: number; onFechar: () => void; onMudou: () => void }) {
  const { org } = useAuth()
  const [f, setF] = useState({ name: coluna?.name ?? '', stage: coluna?.stage ?? ('em_andamento' as EtapaTarefa), position: coluna?.position ?? total, wip: coluna?.wip_limit ? String(coluna.wip_limit) : '' })
  const salvar = useMutation({
    mutationFn: () => salvarColuna(org, projeto.id, { name: f.name, stage: f.stage, position: Number(f.position), wip_limit: f.wip ? Number(f.wip) : null }, coluna?.id),
    onSuccess: () => { onMudou(); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({ mutationFn: () => excluirColuna(coluna!.id), onSuccess: () => { onMudou(); onFechar() }, onError: (e) => toast.error(mensagemErro(e)) })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>{coluna ? 'Editar coluna' : 'Nova coluna'}</DialogTitle></DialogHeader>
        <form id="form-col" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (f.name.trim()) salvar.mutate() }}>
          <Field label="Nome" htmlFor="col-n" obrigatorio><Input id="col-n" maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Aprovação do cliente" /></Field>
          <Field label="Corresponde à etapa" htmlFor="col-e" ajuda="Relatórios e prazos usam a etapa.">
            <NativeSelect id="col-e" value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value as EtapaTarefa })}>
              {ETAPAS_TAREFA.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </NativeSelect>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Posição" htmlFor="col-p"><Input id="col-p" type="number" min={0} max={99} value={f.position} onChange={(e) => setF({ ...f, position: Number(e.target.value) })} /></Field>
            <Field label="Limite de cartões" htmlFor="col-w" ajuda="Opcional (WIP)."><Input id="col-w" type="number" min={1} max={999} value={f.wip} onChange={(e) => setF({ ...f, wip: e.target.value })} /></Field>
          </div>
        </form>
        <DialogFooter className="sm:justify-between">
          {coluna ? <Button variant="ghost" className="text-destructive" onClick={() => window.confirm('Excluir a coluna? Os cartões continuam no projeto.') && excluir.mutate()}><Trash2 /> Excluir</Button> : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onFechar}>Cancelar</Button>
            <Button type="submit" form="form-col" disabled={!f.name.trim() || salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function AplicarModelo({ projeto, onFechar }: { projeto: Projeto; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const modelos = useQuery({ queryKey: chavesOp.modelos(org), queryFn: () => listarModelos(org) })
  const ativos = (modelos.data ?? []).filter((m) => m.active)
  const [id, setId] = useState('')
  const [inicio, setInicio] = useState(projeto.start_date ?? hoje())
  const m = ativos.find((x) => x.id === (id || ativos[0]?.id))
  const aplicar = useMutation({
    mutationFn: () => aplicarModelo(projeto.id, m!.id, inicio),
    onSuccess: (n) => {
      toast.success(`Modelo aplicado: ${n} tarefa(s) criadas.`)
      for (const k of [chavesOp.tarefas(org), chavesOp.projetos(org), chavesOp.fases(projeto.id)]) void qc.invalidateQueries({ queryKey: k })
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Aplicar modelo de escopo</DialogTitle>
          <DialogDescription>Cria as fases, as tarefas (com datas a partir do início) e o checklist do modelo. O que já existe no projeto continua.</DialogDescription>
        </DialogHeader>
        {modelos.isLoading ? <Carregando /> : !ativos.length ? <p className="text-sm text-muted-foreground">Nenhum modelo cadastrado. Crie em Projetos → Modelos de escopo.</p> : (
          <div className="grid gap-3">
            <Field label="Modelo" htmlFor="am-m">
              <NativeSelect id="am-m" value={m?.id ?? ''} onChange={(e) => setId(e.target.value)}>{ativos.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</NativeSelect>
            </Field>
            <Field label="Começa em" htmlFor="am-i"><Input id="am-i" type="date" value={inicio} onChange={(e) => setInicio(e.target.value)} /></Field>
            {m && <p className="text-xs text-muted-foreground">{m.template_phases.length} fase(s) · {m.template_tasks.length} tarefa(s){m.default_budget ? ` · orçamento ${brlCurto(m.default_budget)}` : ''}</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button disabled={!m || !inicio || aplicar.isPending} onClick={() => aplicar.mutate()}>{aplicar.isPending && <Loader2 className="animate-spin" />} Aplicar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Freelancers (papel convidado) com acesso a este projeto. */
function ConvidadosProjeto({ projeto }: { projeto: Projeto }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const { membros, nome } = useEquipe()
  const q = useQuery({ queryKey: ['projeto-convidados', projeto.id], queryFn: () => listarConvidadosProjeto(projeto.id) })
  const inval = () => void qc.invalidateQueries({ queryKey: ['projeto-convidados', projeto.id] })
  const liberar = useMutation({ mutationFn: (u: string) => liberarConvidado(org, projeto.id, u), onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  const remover = useMutation({ mutationFn: (u: string) => removerConvidado(projeto.id, u), onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  const convidados = membros.filter((m) => m.role === 'convidado' && m.active)
  if (!convidados.length && !q.data?.length) return null
  return (
    <div className="space-y-2 rounded-md border p-3">
      <p className="text-sm font-medium">Convidados com acesso</p>
      <p className="text-xs text-muted-foreground">Freelancers veem só este projeto e as tarefas dele (e as que forem atribuídas a eles).</p>
      <div className="flex flex-wrap gap-1.5">
        {(q.data ?? []).map((u) => (
          <Badge key={u} variant="neutral" className="gap-1">{nome(u)}{pode.editar && <button aria-label="Remover acesso" onClick={() => remover.mutate(u)}>×</button>}</Badge>
        ))}
        {!q.data?.length && <span className="text-xs text-muted-foreground">Nenhum convidado.</span>}
      </div>
      {pode.editar && convidados.some((m) => !q.data?.includes(m.user_id)) && (
        <NativeSelect value="" aria-label="Liberar convidado" onChange={(e) => e.target.value && liberar.mutate(e.target.value)}>
          <option value="">+ Liberar um convidado</option>
          {convidados.filter((m) => !q.data?.includes(m.user_id)).map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
        </NativeSelect>
      )}
    </div>
  )
}
