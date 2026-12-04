import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation } from '@tanstack/react-query'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { canalDoCliente } from '@/features/comunicacao/api'
import { ArrowLeft, CheckCircle2, Circle, FileText, FolderKanban, Inbox, MessageSquare, Palette, Target, Wallet } from 'lucide-react'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { Kpi } from '@/components/common/Graficos'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { WhatsAppDoCliente } from '@/features/whatsapp/WhatsAppPage'
import { chavesCri, listarCriativos } from '@/features/criativos/api'
import { etapa as etapaCriativo } from '@/features/criativos/regras'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { chavesOp, listarProjetos, listarTarefas } from '@/features/operacao/api'
import { atrasada, nomeEtapaTarefa, ordenarTarefas, progresso, SITUACOES_PROJETO } from '@/features/operacao/regras'
import { horas } from '@/features/timesheet/regras'
import { brlCurto, data, dataHora, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { chaves360, visaoCliente } from './api'
import { AcessosPortal, CofreSenhas, ConversaPortal } from './Componentes'

const ICONES: Record<string, typeof Target> = { negocio: Target, proposta: FileText, projeto: FolderKanban, aprovacao: CheckCircle2, entrega: Palette, demanda: Inbox, contrato: Wallet }

export function ClienteDetalhePage() {
  const { id = '' } = useParams()
  const { org, pode } = useAuth()
  const { nome } = useEquipe()
  const [params, setParams] = useSearchParams()
  const aba = params.get('aba') ?? 'geral'
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const visao = useQuery({ queryKey: chaves360.visao(id), queryFn: () => visaoCliente(id), enabled: Boolean(id) })
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const tarefas = useQuery({ queryKey: chavesOp.tarefas(org), queryFn: () => listarTarefas(org) })
  const criativos = useQuery({ queryKey: chavesCri.lista(org), queryFn: () => listarCriativos(org) })
  const c = clientes.data?.find((x) => x.id === id)
  const navegar = useNavigate()
  const canal = useMutation({ mutationFn: () => canalDoCliente(id), onSuccess: (ch) => navegar(`/comunicacao?canal=${ch}`), onError: (e) => toast.error(mensagemErro(e)) })
  const dia = hoje()
  if (clientes.isLoading) return <Carregando />
  if (!c) return <ErroCarregamento mensagem="Cliente não encontrado." />
  const v = visao.data
  const meusProjetos = (projetos.data ?? []).filter((p) => p.client_id === id)
  const minhasTarefas = ordenarTarefas((tarefas.data ?? []).filter((t) => meusProjetos.some((p) => p.id === t.project_id)))
  const meusCriativos = (criativos.data ?? []).filter((x) => x.client_id === id)
  return (
    <div className="space-y-4">
      <Link to="/clientes" className="flex items-center gap-1 text-sm text-muted-foreground hover:text-primary"><ArrowLeft className="size-4" /> Clientes</Link>
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-bold">{c.company} {!c.active && <Badge variant="neutral" className="align-middle">Inativo</Badge>}</h1>
          <p className="text-sm text-muted-foreground">{[c.contact_name, c.email, c.phone].filter(Boolean).join(' · ') || 'Sem contato cadastrado'} · cliente desde {data(c.since)}</p>
        </div>
        <Button variant="outline" disabled={canal.isPending} onClick={() => canal.mutate()}><MessageSquare /> Canal interno da equipe</Button>
      </div>
      {visao.error && <ErroCarregamento mensagem={mensagemErro(visao.error)} />}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi rotulo="Projetos ativos" valor={String(v?.projetos ?? meusProjetos.filter((p) => !['concluido', 'cancelado'].includes(p.status)).length)} />
        <Kpi rotulo="Tarefas em aberto" valor={String(v?.tarefas_abertas ?? 0)} detalhe={v?.tarefas_atrasadas ? `${v.tarefas_atrasadas} atrasada(s)` : undefined} tom={v?.tarefas_atrasadas ? 'neg' : undefined} />
        <Kpi rotulo="Aguardando o cliente" valor={String(v?.criativos_cliente ?? 0)} detalhe="criativos" />
        <Kpi rotulo="Aprovados de primeira" valor={v && v.decididos ? `${Math.round((v.aprovados_primeira / v.decididos) * 100)}%` : '—'} detalhe={v ? `${v.decididos} decidido(s)` : undefined} />
        <Kpi rotulo="Horas no mês" valor={horas(v?.horas_mes ?? 0)} />
        {v?.financeiro ? <Kpi rotulo="Receita recorrente" valor={brlCurto(v.financeiro.mrr)} detalhe={v.financeiro.vencido ? `${brlCurto(v.financeiro.vencido)} vencido` : `${brlCurto(v.financeiro.recebido_12m)} em 12 meses`} tom={v.financeiro.vencido ? 'neg' : undefined} />
          : <Kpi rotulo="Portal do cliente" valor={`${v?.portal_usuarios ?? 0} acesso(s)`} />}
      </div>
      <Tabs value={aba} onValueChange={(x) => setParams({ aba: x }, { replace: true })}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="geral">Relacionamento</TabsTrigger>
          <TabsTrigger value="projetos">Projetos e tarefas</TabsTrigger>
          <TabsTrigger value="entregas">Entregas e aprovações</TabsTrigger>
          {pode.editar && <TabsTrigger value="senhas">Senhas</TabsTrigger>}
          <TabsTrigger value="portal"><MessageSquare className="mr-1 size-4" /> Portal e conversa</TabsTrigger>
          <TabsTrigger value="whatsapp">WhatsApp</TabsTrigger>
        </TabsList>
        <TabsContent value="geral" className="mt-4">
          {!v?.linha_do_tempo.length ? <p className="text-sm text-muted-foreground">Sem histórico ainda.</p> : (
            <ol className="relative space-y-3 border-l pl-5">
              {v.linha_do_tempo.map((e, i) => {
                const I = ICONES[e.tipo] ?? Circle
                return (
                  <li key={i} className="text-sm">
                    <span className="absolute -left-[11px] grid size-5 place-items-center rounded-full border bg-card"><I className="size-3 text-primary" /></span>
                    <p>{e.texto}</p>
                    <p className="text-[11px] text-muted-foreground">{dataHora(e.em)}</p>
                  </li>
                )
              })}
            </ol>
          )}
        </TabsContent>
        <TabsContent value="projetos" className="mt-4 space-y-4">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {meusProjetos.map((p) => {
              const s = SITUACOES_PROJETO.find((x) => x.id === p.status)!
              const pct = progresso(p.tarefas)
              return (
                <Link key={p.id} to="/projetos" className="space-y-2 rounded-lg border bg-card p-3 shadow-card hover:border-primary">
                  <div className="flex items-center justify-between gap-2"><span className="truncate font-medium">{p.name}</span><Badge variant={s.variante}>{s.nome}</Badge></div>
                  <div className="h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} /></div>
                  <p className="text-xs text-muted-foreground">{pct}% · entrega {data(p.due_date)}</p>
                </Link>
              )
            })}
            {!meusProjetos.length && <p className="text-sm text-muted-foreground">Nenhum projeto.</p>}
          </div>
          <ul className="space-y-1.5">
            {minhasTarefas.slice(0, 50).map((t) => (
              <li key={t.id} className="flex items-center gap-2 rounded-md border bg-card p-2 text-sm">
                {t.stage === 'concluida' ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4 text-muted-foreground" />}
                <span className={cn('min-w-0 flex-1 truncate', t.stage === 'concluida' && 'text-muted-foreground line-through')}>{t.title}</span>
                <span className="text-xs text-muted-foreground">{nome(t.owner_id)} · {nomeEtapaTarefa(t.stage)}</span>
                <span className={cn('text-xs', atrasada(t, dia) ? 'text-destructive' : 'text-muted-foreground')}>{t.due_date ? data(t.due_date).slice(0, 5) : ''}</span>
              </li>
            ))}
          </ul>
        </TabsContent>
        <TabsContent value="entregas" className="mt-4">
          <ul className="space-y-1.5">
            {meusCriativos.map((x) => {
              const s = etapaCriativo(x.status)
              return (
                <li key={x.id} className="flex items-center gap-2 rounded-md border bg-card p-2.5 text-sm">
                  <Palette className="size-4 text-primary" />
                  <span className="min-w-0 flex-1 truncate">{x.name} <span className="text-xs text-muted-foreground">v{x.current_version}</span></span>
                  {x.published_url && <a href={x.published_url} target="_blank" rel="noopener noreferrer" className="text-xs text-primary hover:underline">ver publicação</a>}
                  <Badge variant={s.variante}>{s.nome}</Badge>
                </li>
              )
            })}
            {!meusCriativos.length && <p className="text-sm text-muted-foreground">Nenhum criativo para este cliente.</p>}
          </ul>
        </TabsContent>
        {pode.editar && <TabsContent value="senhas" className="mt-4"><CofreSenhas cliente={id} /></TabsContent>}
        <TabsContent value="portal" className="mt-4">
          <div className="grid gap-4 lg:grid-cols-[1fr_1.3fr]">
            <AcessosPortal cliente={id} />
            <div><p className="mb-2 text-sm font-medium">Conversa com o cliente</p><ConversaPortal org={org} cliente={id} lado="equipe" /></div>
          </div>
        </TabsContent>
        <TabsContent value="whatsapp" className="mt-4"><WhatsAppDoCliente cliente={id} /></TabsContent>
      </Tabs>
    </div>
  )
}
