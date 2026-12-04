import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, FolderKanban, LayoutTemplate, Loader2, Plus, Search, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { brlCurto, data, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { aplicarModelo, chavesOp, listarModelos, listarProjetos, salvarProjeto, type DadosProjeto, type Projeto } from './api'
import { progresso, projetoAtrasado, SITUACOES_PROJETO, TIPOS_PROJETO } from './regras'
import { ModelosEscopo } from './ModelosEscopo'
import { ProjetoDetalhe } from './ProjetoDetalhe'

const situacao = (s: string) => SITUACOES_PROJETO.find((x) => x.id === s) ?? SITUACOES_PROJETO[0]
const tipo = (k: string) => TIPOS_PROJETO.find((x) => x.id === k)?.nome ?? k

export function ProjetosPage() {
  const { org, pode } = useAuth()
  const { nome } = useEquipe()
  const q = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState<'ativos' | string>('ativos')
  const [cliente, setCliente] = useState('')
  const [editando, setEditando] = useState<Projeto | 'novo' | null>(null)
  const [abertoId, setAbertoId] = useState<string | null>(null)
  const [modelos, setModelos] = useState(false)
  const dia = hoje()
  const nomeCliente = (id: string | null) => (id ? clientes.data?.find((c) => c.id === id)?.company ?? 'Cliente' : 'Interno')

  const projetos = q.data ?? []
  const filtrados = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return projetos.filter(
      (p) =>
        (filtro === 'todos' || (filtro === 'ativos' ? !['concluido', 'cancelado'].includes(p.status) : p.status === filtro)) &&
        (!cliente || p.client_id === cliente) &&
        (!t || `${p.name} ${nomeCliente(p.client_id)} ${tipo(p.kind)}`.toLowerCase().includes(t)),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projetos, busca, filtro, cliente, clientes.data])
  const ativos = projetos.filter((p) => p.status === 'em_andamento' || p.status === 'planejamento')
  const aberto = projetos.find((p) => p.id === abertoId) ?? null

  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />

  return (
    <div className="space-y-4">
      <PageHeader titulo="Projetos" descricao="Sites, campanhas e entregas da agência, com progresso pelas tarefas." acoes={pode.editar && (
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setModelos(true)}><LayoutTemplate /> Modelos de escopo</Button>
          <Button onClick={() => setEditando('novo')}><Plus /> Novo projeto</Button>
        </div>
      )} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Em andamento', String(projetos.filter((p) => p.status === 'em_andamento').length)],
          ['Em planejamento', String(projetos.filter((p) => p.status === 'planejamento').length)],
          ['Com prazo vencido', String(projetos.filter((p) => projetoAtrasado(p, dia)).length)],
          ['Orçamento ativo', brlCurto(ativos.reduce((s, p) => s + p.budget, 0))],
        ].map(([r, v]) => (
          <div key={r} className="rounded-lg bg-card p-4 shadow-card">
            <div className="text-xs text-muted-foreground">{r}</div>
            <div className="mt-1 font-display text-xl font-bold">{v}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar projeto ou cliente…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <NativeSelect className="w-44" value={filtro} onChange={(e) => setFiltro(e.target.value)} aria-label="Situação">
          <option value="ativos">Em aberto</option>
          <option value="todos">Todos</option>
          {SITUACOES_PROJETO.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
        </NativeSelect>
        <NativeSelect className="w-48" value={cliente} onChange={(e) => setCliente(e.target.value)} aria-label="Cliente">
          <option value="">Todos os clientes</option>
          {clientes.data?.map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
        </NativeSelect>
      </div>

      {q.isLoading ? (
        <Carregando />
      ) : !filtrados.length ? (
        <div className="rounded-lg bg-card shadow-card">
          <Vazio
            titulo={projetos.length ? 'Nenhum projeto encontrado' : 'Nenhum projeto cadastrado'}
            descricao={projetos.length ? 'Ajuste os filtros.' : 'Cadastre os projetos dos clientes para acompanhar prazos e tarefas.'}
            acao={!projetos.length && pode.editar && <Button onClick={() => setEditando('novo')}><Plus /> Novo projeto</Button>}
          />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtrados.map((p) => {
            const pct = progresso(p.tarefas)
            const atraso = projetoAtrasado(p, dia)
            const s = situacao(p.status)
            return (
              <button key={p.id} onClick={() => setAbertoId(p.id)} className="flex flex-col gap-3 rounded-lg border bg-card p-4 text-left shadow-card transition hover:border-primary">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{p.name}</p>
                    <p className="text-xs text-muted-foreground">{nomeCliente(p.client_id)} · {tipo(p.kind)}</p>
                  </div>
                  <Badge variant={s.variante}>{s.nome}</Badge>
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-xs text-muted-foreground">
                    <span>{p.tarefas.filter((t) => t.stage === 'concluida').length}/{p.tarefas.length} tarefas</span>
                    <span>{pct}%</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1 text-muted-foreground"><UserRound className="size-3" /> {nome(p.manager_id)}</span>
                  <span className={cn('flex items-center gap-1', atraso ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                    <CalendarDays className="size-3" /> {p.due_date ? data(p.due_date) : 'Sem prazo'} {atraso && '· atrasado'}
                  </span>
                </div>
              </button>
            )
          })}
        </div>
      )}

      {aberto && <ProjetoDetalhe key={aberto.id} projeto={aberto} nomeCliente={nomeCliente(aberto.client_id)} onEditar={() => { setEditando(aberto); setAbertoId(null) }} onFechar={() => setAbertoId(null)} />}
      {editando && <ProjetoDialog projeto={editando === 'novo' ? undefined : editando} onFechar={() => setEditando(null)} onCriado={(id) => setAbertoId(id)} />}
      {modelos && <ModelosEscopo onFechar={() => setModelos(false)} />}
    </div>
  )
}

function ProjetoDialog({ projeto, onFechar, onCriado }: { projeto?: Projeto; onFechar: () => void; onCriado?: (id: string) => void }) {
  const { org, conta } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const [f, setF] = useState<DadosProjeto>(
    projeto
      ? { client_id: projeto.client_id, name: projeto.name, kind: projeto.kind, status: projeto.status, start_date: projeto.start_date, due_date: projeto.due_date, budget: projeto.budget, manager_id: projeto.manager_id, description: projeto.description, scope: projeto.scope }
      : { client_id: null, name: '', kind: 'site', status: 'planejamento', start_date: hoje(), due_date: null, budget: 0, manager_id: conta?.id ?? null, description: '', scope: '' },
  )
  const modelosQ = useQuery({ queryKey: chavesOp.modelos(org), queryFn: () => listarModelos(org), enabled: !projeto })
  const [modelo, setModelo] = useState('')
  const [valorOk, setValorOk] = useState(true)
  const salvar = useMutation({
    mutationFn: async () => {
      const id = await salvarProjeto(org, { ...f, name: f.name.trim() }, projeto?.id)
      const n = !projeto && modelo ? await aplicarModelo(id, modelo, f.start_date ?? hoje()) : 0
      return { id, n }
    },
    onSuccess: ({ id, n }) => {
      toast.success(projeto ? 'Projeto atualizado.' : n ? `Projeto criado com ${n} tarefa(s) do modelo.` : 'Projeto criado.')
      void qc.invalidateQueries({ queryKey: chavesOp.projetos(org) })
      void qc.invalidateQueries({ queryKey: chavesOp.tarefas(org) })
      onFechar()
      if (!projeto) onCriado?.(id)
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FolderKanban className="size-5 text-primary" /> {projeto ? 'Editar projeto' : 'Novo projeto'}</DialogTitle>
        </DialogHeader>
        <form
          id="form-projeto"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!f.name.trim()) return toast.error('Informe o nome do projeto.')
            if (!valorOk) return toast.error('Orçamento inválido.')
            if (f.start_date && f.due_date && f.due_date < f.start_date) return toast.error('A entrega não pode ser antes do início.')
            salvar.mutate()
          }}
        >
          <Field label="Nome do projeto" htmlFor="pj-nome" className="sm:col-span-2" obrigatorio>
            <Input id="pj-nome" maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Cliente" htmlFor="pj-cliente">
            <NativeSelect id="pj-cliente" value={f.client_id ?? ''} onChange={(e) => setF({ ...f, client_id: e.target.value || null })}>
              <option value="">Projeto interno</option>
              {clientes.data?.filter((c) => c.active || c.id === f.client_id).map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Tipo" htmlFor="pj-tipo">
            <NativeSelect id="pj-tipo" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as DadosProjeto['kind'] })}>
              {TIPOS_PROJETO.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Situação" htmlFor="pj-sit">
            <NativeSelect id="pj-sit" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as DadosProjeto['status'] })}>
              {SITUACOES_PROJETO.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Gerente do projeto" htmlFor="pj-ger">
            <NativeSelect id="pj-ger" value={f.manager_id ?? ''} onChange={(e) => setF({ ...f, manager_id: e.target.value || null })}>
              <option value="">Ninguém</option>
              {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Início" htmlFor="pj-ini">
            <Input id="pj-ini" type="date" value={f.start_date ?? ''} onChange={(e) => setF({ ...f, start_date: e.target.value || null })} />
          </Field>
          <Field label="Entrega" htmlFor="pj-fim">
            <Input id="pj-fim" type="date" value={f.due_date ?? ''} onChange={(e) => setF({ ...f, due_date: e.target.value || null })} />
          </Field>
          <Field label="Orçamento" htmlFor="pj-orc">
            <CampoDinheiro id="pj-orc" valor={f.budget} onChange={(c) => { setValorOk(c !== null); if (c !== null) setF({ ...f, budget: c }) }} />
          </Field>
          {!projeto && !!modelosQ.data?.some((m) => m.active) && (
            <Field label="Criar a partir de um modelo de escopo" htmlFor="pj-mod" className="sm:col-span-2" ajuda="Gera as fases e tarefas com datas a partir do início do projeto.">
              <NativeSelect id="pj-mod" value={modelo} onChange={(e) => {
                const m = modelosQ.data?.find((x) => x.id === e.target.value)
                setModelo(e.target.value)
                if (m) setF({ ...f, kind: m.kind, budget: f.budget || m.default_budget, scope: f.scope || m.scope, name: f.name || m.name })
              }}>
                <option value="">Projeto em branco</option>
                {modelosQ.data.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          <Field label="Escopo contratado" htmlFor="pj-esc" className="sm:col-span-2" ajuda="O que está incluído (e o que não está).">
            <Textarea id="pj-esc" rows={3} maxLength={20000} value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value })} />
          </Field>
          <Field label="Descrição / observações" htmlFor="pj-desc" className="sm:col-span-2">
            <Textarea id="pj-desc" maxLength={5000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-projeto" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
