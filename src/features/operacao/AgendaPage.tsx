import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft, ChevronRight, Loader2, MapPin, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { ErroCarregamento } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  chavesOp, excluirEvento, listarAtividadesCrm, listarEventos, listarProjetos, listarTarefas, salvarEvento, type DadosEvento, type Evento, type Tarefa,
} from './api'
import { diaHoraSP, gradeMes, montarAgenda, somarMes, TIPOS_EVENTO, type ItemAgenda, type OrigemItem } from './regras'
import { TarefaDialog } from './TarefaDialog'

const ORIGENS: { id: OrigemItem; nome: string; cor: string }[] = [
  { id: 'evento', nome: 'Eventos', cor: 'bg-tile-1' },
  { id: 'tarefa', nome: 'Prazos de tarefas', cor: 'bg-warning' },
  { id: 'projeto', nome: 'Entregas de projetos', cor: 'bg-success' },
  { id: 'crm', nome: 'Atividades do CRM', cor: 'bg-tile-3' },
]
const SEMANA = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb']
const nomeMes = (mes: string) => new Date(`${mes}-15T12:00:00Z`).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const diaLongo = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', timeZone: 'UTC' })

export function AgendaPage() {
  const { org, conta } = useAuth()
  const navigate = useNavigate()
  const dia = hoje()
  const [mes, setMes] = useState(dia.slice(0, 7))
  const [selecionado, setSelecionado] = useState(dia)
  const [origens, setOrigens] = useState<OrigemItem[]>(['evento', 'tarefa', 'projeto', 'crm'])
  const [soMeus, setSoMeus] = useState(false)
  const [evento, setEvento] = useState<Evento | { novo: string } | null>(null)
  const [tarefa, setTarefa] = useState<Tarefa | null>(null)

  const eventos = useQuery({ queryKey: chavesOp.eventos(org, mes), queryFn: () => listarEventos(org, mes) })
  const tarefas = useQuery({ queryKey: chavesOp.tarefas(org), queryFn: () => listarTarefas(org) })
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const crm = useQuery({ queryKey: chavesOp.atividadesCrm(org, mes), queryFn: () => listarAtividadesCrm(org, mes) })

  const itens = useMemo(() => {
    const meu = conta?.id
    const todos = montarAgenda({
      eventos: (eventos.data ?? []).filter((e) => !soMeus || e.created_by === meu || e.event_attendees.some((a) => a.user_id === meu)),
      tarefas: (tarefas.data ?? []).filter((t) => !soMeus || t.owner_id === meu),
      projetos: (projetos.data ?? []).filter((p) => !soMeus || p.manager_id === meu),
      atividades: crm.data ?? [],
    })
    return todos.filter((i) => origens.includes(i.origem))
  }, [eventos.data, tarefas.data, projetos.data, crm.data, origens, soMeus, conta?.id])
  const porDia = useMemo(() => {
    const m = new Map<string, ItemAgenda[]>()
    for (const i of itens) m.set(i.dia, [...(m.get(i.dia) ?? []), i])
    return m
  }, [itens])
  const doDia = porDia.get(selecionado) ?? []

  function abrir(i: ItemAgenda) {
    if (i.origem === 'evento') {
      const e = eventos.data?.find((x) => x.id === i.refId)
      if (e) setEvento(e)
    } else if (i.origem === 'tarefa') {
      const t = tarefas.data?.find((x) => x.id === i.refId)
      if (t) setTarefa(t)
    } else navigate(i.origem === 'projeto' ? '/projetos' : '/crm')
  }

  const erro = eventos.error ?? tarefas.error ?? projetos.error ?? crm.error
  if (erro) return <ErroCarregamento mensagem={mensagemErro(erro)} />

  return (
    <div className="space-y-4">
      <PageHeader titulo="Agenda" descricao="Reuniões, gravações e entregas, junto com os prazos de tarefas, projetos e do CRM." acoes={<Button onClick={() => setEvento({ novo: selecionado })}><Plus /> Novo evento</Button>} />
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button variant="outline" size="icon" aria-label="Mês anterior" onClick={() => setMes(somarMes(mes, -1))}><ChevronLeft /></Button>
          <Button variant="outline" size="icon" aria-label="Próximo mês" onClick={() => setMes(somarMes(mes, 1))}><ChevronRight /></Button>
          <Button variant="outline" onClick={() => { setMes(dia.slice(0, 7)); setSelecionado(dia) }}>Hoje</Button>
        </div>
        <h2 className="min-w-40 font-display text-lg font-semibold capitalize">{nomeMes(mes)}</h2>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {ORIGENS.map((o) => {
            const ativo = origens.includes(o.id)
            return (
              <button key={o.id} onClick={() => setOrigens(ativo ? origens.filter((x) => x !== o.id) : [...origens, o.id])} className={cn('flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs', ativo ? 'bg-card' : 'opacity-50')} aria-pressed={ativo}>
                <span className={cn('size-2 rounded-full', o.cor)} /> {o.nome}
              </button>
            )
          })}
          <button onClick={() => setSoMeus(!soMeus)} aria-pressed={soMeus} className={cn('rounded-full border px-2.5 py-1 text-xs', soMeus ? 'border-primary bg-primary text-white' : 'bg-card')}>
            Só os meus
          </button>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="overflow-hidden rounded-lg bg-card shadow-card">
          <div className="grid grid-cols-7 border-b text-center text-xs font-medium text-muted-foreground">
            {SEMANA.map((s) => <div key={s} className="py-2">{s}</div>)}
          </div>
          {gradeMes(mes).map((semana) => (
            <div key={semana[0].dia} className="grid grid-cols-7 border-b last:border-0">
              {semana.map(({ dia: d, doMes }) => {
                const lista = porDia.get(d) ?? []
                return (
                  <button
                    key={d}
                    onClick={() => setSelecionado(d)}
                    onDoubleClick={() => setEvento({ novo: d })}
                    className={cn('flex min-h-24 flex-col gap-0.5 border-r p-1 text-left last:border-r-0 hover:bg-accent/40', !doMes && 'bg-muted/40 text-muted-foreground', selecionado === d && 'bg-accent/60')}
                  >
                    <span className={cn('grid size-6 place-items-center rounded-full text-xs', d === dia && 'bg-primary font-semibold text-white')}>{Number(d.slice(8))}</span>
                    {lista.slice(0, 3).map((i) => (
                      <span key={i.id} className={cn('truncate rounded px-1 py-px text-[10px] text-white', i.cor, i.concluido && 'opacity-50 line-through')}>
                        {i.hora && `${i.hora} `}{i.titulo}
                      </span>
                    ))}
                    {lista.length > 3 && <span className="px-1 text-[10px] text-muted-foreground">+{lista.length - 3} mais</span>}
                  </button>
                )
              })}
            </div>
          ))}
        </div>

        <aside className="rounded-lg bg-card p-4 shadow-card">
          <div className="mb-3 flex items-center justify-between">
            <p className="font-medium capitalize">{diaLongo(selecionado)}</p>
            <Button size="sm" variant="ghost" onClick={() => setEvento({ novo: selecionado })}><Plus /> Evento</Button>
          </div>
          {!doDia.length ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Nada agendado neste dia.</p>
          ) : (
            <ul className="space-y-2">
              {doDia.map((i) => (
                <li key={i.id}>
                  <button onClick={() => abrir(i)} className="flex w-full items-start gap-2 rounded-md border p-2.5 text-left text-sm hover:border-primary">
                    <span className={cn('mt-1.5 size-2 shrink-0 rounded-full', i.cor)} />
                    <span className="min-w-0 flex-1">
                      <span className={cn('block', i.concluido && 'text-muted-foreground line-through')}>{i.titulo}</span>
                      <span className="text-xs text-muted-foreground">{i.hora || 'Dia todo'} · {ORIGENS.find((o) => o.id === i.origem)?.nome}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>

      {evento && <EventoDialog key={'id' in evento ? evento.id : evento.novo} evento={'id' in evento ? evento : undefined} diaInicial={'novo' in evento ? evento.novo : undefined} mes={mes} onFechar={() => setEvento(null)} />}
      {tarefa && <TarefaDialog tarefa={tarefa} onFechar={() => setTarefa(null)} />}
    </div>
  )
}

/** "AAAA-MM-DDTHH:MM" no horário de São Paulo → ISO UTC. */
function localParaIso(dataHora: string) {
  // São Paulo não tem horário de verão desde 2019: UTC-3 fixo
  return new Date(`${dataHora}:00-03:00`).toISOString()
}
function isoParaLocal(iso: string) {
  const { dia, hora } = diaHoraSP(iso)
  return `${dia}T${hora}`
}

function EventoDialog({ evento, diaInicial, mes, onFechar }: { evento?: Evento; diaInicial?: string; mes: string; onFechar: () => void }) {
  const { org, conta, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const pode_ = !evento || evento.created_by === conta?.id || pode.editar
  const [f, setF] = useState({
    title: evento?.title ?? '',
    kind: evento?.kind ?? 'reuniao',
    all_day: evento?.all_day ?? false,
    inicio: evento ? isoParaLocal(evento.starts_at) : `${diaInicial}T09:00`,
    fim: evento ? isoParaLocal(evento.ends_at) : `${diaInicial}T10:00`,
    location: evento?.location ?? '',
    client_id: evento?.client_id ?? '',
    project_id: evento?.project_id ?? '',
    description: evento?.description ?? '',
  })
  const [participantes, setParticipantes] = useState<string[]>(evento ? evento.event_attendees.map((a) => a.user_id) : conta ? [conta.id] : [])
  const recarregar = () => void qc.invalidateQueries({ queryKey: chavesOp.eventos(org, mes) })

  const salvar = useMutation({
    mutationFn: () => {
      const inicio = f.all_day ? localParaIso(`${f.inicio.slice(0, 10)}T00:00`) : localParaIso(f.inicio)
      const fim = f.all_day ? localParaIso(`${f.fim.slice(0, 10)}T23:59`) : localParaIso(f.fim)
      const dados: DadosEvento = {
        ...(evento ? { id: evento.id } : {}),
        title: f.title.trim(), kind: f.kind, all_day: f.all_day, starts_at: inicio, ends_at: fim, location: f.location.trim(),
        client_id: f.client_id || null, project_id: f.project_id || null, description: f.description.trim(),
      }
      return salvarEvento(org, dados, participantes)
    },
    onSuccess: () => {
      toast.success(evento ? 'Evento atualizado.' : 'Evento criado.')
      recarregar()
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({
    mutationFn: () => excluirEvento(evento!.id),
    onSuccess: () => {
      toast.success('Evento excluído.')
      recarregar()
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>{evento ? (pode_ ? 'Editar evento' : evento.title) : 'Novo evento'}</DialogTitle>
          {!pode_ && <DialogDescription>Somente quem criou ou um editor altera este evento.</DialogDescription>}
        </DialogHeader>
        <form
          id="form-evento"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!f.title.trim()) return toast.error('Informe o título.')
            if (f.fim < f.inicio) return toast.error('O término não pode ser antes do início.')
            salvar.mutate()
          }}
        >
          <Field label="Título" htmlFor="ev-tit" className="sm:col-span-2" obrigatorio>
            <Input id="ev-tit" maxLength={200} disabled={!pode_} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
          </Field>
          <Field label="Tipo" htmlFor="ev-tipo">
            <NativeSelect id="ev-tipo" disabled={!pode_} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Evento['kind'] })}>
              {TIPOS_EVENTO.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </NativeSelect>
          </Field>
          <label className="flex items-end gap-2 pb-2 text-sm">
            <input type="checkbox" className="size-4 accent-primary" disabled={!pode_} checked={f.all_day} onChange={(e) => setF({ ...f, all_day: e.target.checked })} /> Dia inteiro
          </label>
          <Field label="Início" htmlFor="ev-ini">
            <Input id="ev-ini" type={f.all_day ? 'date' : 'datetime-local'} disabled={!pode_} value={f.all_day ? f.inicio.slice(0, 10) : f.inicio}
              onChange={(e) => { const v = f.all_day ? `${e.target.value}T00:00` : e.target.value; setF({ ...f, inicio: v, fim: f.fim < v ? v : f.fim }) }} />
          </Field>
          <Field label="Término" htmlFor="ev-fim">
            <Input id="ev-fim" type={f.all_day ? 'date' : 'datetime-local'} disabled={!pode_} value={f.all_day ? f.fim.slice(0, 10) : f.fim}
              onChange={(e) => setF({ ...f, fim: f.all_day ? `${e.target.value}T23:59` : e.target.value })} />
          </Field>
          <Field label="Local ou link da reunião" htmlFor="ev-loc" className="sm:col-span-2">
            <div className="relative">
              <MapPin className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input id="ev-loc" className="pl-9" maxLength={500} disabled={!pode_} value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} />
            </div>
          </Field>
          <Field label="Cliente" htmlFor="ev-cli">
            <NativeSelect id="ev-cli" disabled={!pode_} value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value })}>
              <option value="">Nenhum</option>
              {clientes.data?.filter((c) => c.active || c.id === f.client_id).map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Projeto" htmlFor="ev-proj">
            <NativeSelect id="ev-proj" disabled={!pode_} value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}>
              <option value="">Nenhum</option>
              {projetos.data?.filter((p) => p.status !== 'cancelado' || p.id === f.project_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </Field>
          <div className="sm:col-span-2">
            <p className="mb-1.5 text-sm font-medium">Participantes</p>
            <div className="flex flex-wrap gap-1.5">
              {ativos.map((m) => {
                const sel = participantes.includes(m.user_id)
                return (
                  <button type="button" key={m.user_id} disabled={!pode_} onClick={() => setParticipantes(sel ? participantes.filter((x) => x !== m.user_id) : [...participantes, m.user_id])}
                    className={cn('rounded-full border px-2.5 py-1 text-xs', sel ? 'border-primary bg-primary text-white' : 'bg-card hover:border-primary')}>
                    {m.display_name || m.email}
                  </button>
                )
              })}
            </div>
          </div>
          <Field label="Descrição / pauta" htmlFor="ev-desc" className="sm:col-span-2">
            <Textarea id="ev-desc" maxLength={5000} disabled={!pode_} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          </Field>
        </form>
        <DialogFooter className="sm:justify-between">
          {evento && pode_ ? (
            <Button variant="ghost" className="text-destructive" disabled={excluir.isPending} onClick={() => window.confirm('Excluir este evento?') && excluir.mutate()}><Trash2 /> Excluir</Button>
          ) : <span />}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onFechar}>{pode_ ? 'Cancelar' : 'Fechar'}</Button>
            {pode_ && <Button type="submit" form="form-evento" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
