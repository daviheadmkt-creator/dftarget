import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Archive, CheckSquare, Copy, Eye, Inbox, Link2, Loader2, MessageCircle, Pencil, Plus, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, Vazio } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { chavesOp, listarProjetos } from '@/features/operacao/api'
import { data, dataHora } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  atualizarDemanda, chavesBr, criarLink, demandaParaTarefa, excluirFormulario, listarDemandas, listarFormularios, listarLinks, revogarLink, salvarFormulario,
  type DadosFormulario, type Demanda, type Formulario,
} from './api'
import { CamposFormulario } from './CamposFormulario'
import { camposDoModelo, idCampo, MODELOS, SITUACOES_DEMANDA, textoResposta, TIPOS_CAMPO, TIPOS_FORMULARIO, urlFormulario, type Campo, type Respostas, type TipoCampo } from './regras'

export function BriefingsPage() {
  const [params, setParams] = useSearchParams()
  const aba = params.get('aba') ?? 'demandas'
  return (
    <div className="space-y-4">
      <PageHeader titulo="Briefings e demandas" descricao="Formulários de briefing, solicitação e onboarding para os clientes; cada resposta chega como demanda." />
      <Tabs value={aba} onValueChange={(v) => setParams({ aba: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="demandas"><Inbox className="mr-1 size-4" /> Demandas recebidas</TabsTrigger>
          <TabsTrigger value="formularios">Formulários</TabsTrigger>
        </TabsList>
        <TabsContent value="demandas" className="mt-4"><Demandas /></TabsContent>
        <TabsContent value="formularios" className="mt-4"><Formularios /></TabsContent>
      </Tabs>
    </div>
  )
}

function Demandas() {
  const { org } = useAuth()
  const { nome } = useEquipe()
  const q = useQuery({ queryKey: chavesBr.demandas(org), queryFn: () => listarDemandas(org) })
  const forms = useQuery({ queryKey: chavesBr.formularios(org), queryFn: () => listarFormularios(org) })
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const [filtro, setFiltro] = useState<'abertas' | Demanda['status'] | 'todas'>('abertas')
  const [form, setForm] = useState('')
  const [aberta, setAberta] = useState<Demanda | null>(null)
  if (q.isLoading) return <Carregando />
  const nomeForm = (id: string) => forms.data?.find((f) => f.id === id)?.name ?? 'Formulário'
  const nomeCli = (id: string | null) => (id ? clientes.data?.find((c) => c.id === id)?.company ?? 'Cliente' : null)
  const lista = (q.data ?? []).filter((d) => (filtro === 'todas' || (filtro === 'abertas' ? ['nova', 'em_analise'].includes(d.status) : d.status === filtro)) && (!form || d.form_id === form))
  const novas = (q.data ?? []).filter((d) => d.status === 'nova').length
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect className="w-44" value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)} aria-label="Situação">
          <option value="abertas">Em aberto ({(q.data ?? []).filter((d) => ['nova', 'em_analise'].includes(d.status)).length})</option>
          <option value="todas">Todas</option>
          {Object.entries(SITUACOES_DEMANDA).map(([id, s]) => <option key={id} value={id}>{s.nome}</option>)}
        </NativeSelect>
        <NativeSelect className="w-56" value={form} onChange={(e) => setForm(e.target.value)} aria-label="Formulário">
          <option value="">Todos os formulários</option>
          {forms.data?.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
        </NativeSelect>
        {novas > 0 && <Badge variant="info">{novas} nova(s)</Badge>}
      </div>
      {!lista.length ? <div className="rounded-lg bg-card shadow-card"><Vazio titulo="Nenhuma demanda" descricao="Envie o link de um formulário ao cliente: as respostas chegam aqui." /></div> : (
        <ul className="space-y-2">
          {lista.map((d) => {
            const s = SITUACOES_DEMANDA[d.status]
            return (
              <li key={d.id}>
                <button onClick={() => setAberta(d)} className="flex w-full items-center gap-3 rounded-lg border bg-card p-3 text-left shadow-card hover:border-primary">
                  <span className={cn('size-2 shrink-0 rounded-full', d.status === 'nova' ? 'bg-primary' : 'bg-transparent')} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{nomeForm(d.form_id)}{nomeCli(d.client_id) && ` — ${nomeCli(d.client_id)}`}</p>
                    <p className="truncate text-xs text-muted-foreground">{d.submitter_name || 'Sem nome'}{d.submitter_email && ` · ${d.submitter_email}`} · {dataHora(d.created_at)}{d.assigned_to && ` · com ${nome(d.assigned_to)}`}</p>
                  </div>
                  <Badge variant={s.variante}>{s.nome}</Badge>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {aberta && <DemandaDialog d={aberta} titulo={`${nomeForm(aberta.form_id)}${nomeCli(aberta.client_id) ? ` — ${nomeCli(aberta.client_id)}` : ''}`} onFechar={() => setAberta(null)} />}
    </div>
  )
}

function DemandaDialog({ d, titulo, onFechar }: { d: Demanda; titulo: string; onFechar: () => void }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const [t, setT] = useState({ titulo, projeto: '', dono: '', prazo: '' })
  const [notas, setNotas] = useState(d.internal_notes)
  const inval = () => void qc.invalidateQueries({ queryKey: chavesBr.demandas(org) })
  const atualizar = useMutation({ mutationFn: (x: Parameters<typeof atualizarDemanda>[1]) => atualizarDemanda(d.id, x), onSuccess: () => { inval(); toast.success('Demanda atualizada.') }, onError: (e) => toast.error(mensagemErro(e)) })
  const converter = useMutation({
    mutationFn: () => demandaParaTarefa(d.id, t.projeto || null, t.dono || null, t.prazo || null, t.titulo),
    onSuccess: () => { toast.success('Tarefa criada com as respostas na descrição.'); inval(); void qc.invalidateQueries({ queryKey: chavesOp.tarefas(org) }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[94vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{titulo}</DialogTitle>
          <DialogDescription>{d.submitter_name || 'Sem nome'}{d.submitter_email && ` · ${d.submitter_email}`} · recebida em {dataHora(d.created_at)}</DialogDescription>
        </DialogHeader>
        <dl className="space-y-3 rounded-md border p-3 text-sm">
          {d.form_snapshot.map((c) => c.type === 'secao'
            ? <h3 key={c.id} className="border-b pb-1 pt-1 font-semibold">{c.label}</h3>
            : <div key={c.id}><dt className="text-xs text-muted-foreground">{c.label}</dt><dd className="whitespace-pre-wrap break-words">{textoResposta(c, d.answers[c.id])}</dd></div>)}
        </dl>
        {pode.editar && (
          <>
            <Field label="Notas internas" htmlFor="dm-n"><Textarea id="dm-n" rows={2} maxLength={5000} value={notas} onChange={(e) => setNotas(e.target.value)} /></Field>
            <div className="flex flex-wrap gap-2">
              {notas !== d.internal_notes && <Button size="sm" variant="outline" onClick={() => atualizar.mutate({ internal_notes: notas })}>Salvar notas</Button>}
              {d.status === 'nova' && <Button size="sm" variant="outline" onClick={() => atualizar.mutate({ status: 'em_analise' })}>Marcar em análise</Button>}
              {d.status !== 'arquivada' && d.status !== 'convertida' && <Button size="sm" variant="ghost" onClick={() => { atualizar.mutate({ status: 'arquivada' }); onFechar() }}><Archive /> Arquivar</Button>}
            </div>
            {!d.task_id ? (
              <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-3">
                <p className="flex items-center gap-2 text-sm font-medium"><CheckSquare className="size-4" /> Transformar em tarefa</p>
                <Input value={t.titulo} maxLength={200} onChange={(e) => setT({ ...t, titulo: e.target.value })} aria-label="Título da tarefa" />
                <div className="grid gap-2 sm:grid-cols-3">
                  <NativeSelect value={t.projeto} onChange={(e) => setT({ ...t, projeto: e.target.value })} aria-label="Projeto">
                    <option value="">Projeto padrão do formulário</option>
                    {projetos.data?.filter((p) => !['concluido', 'cancelado'].includes(p.status)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </NativeSelect>
                  <NativeSelect value={t.dono} onChange={(e) => setT({ ...t, dono: e.target.value })} aria-label="Responsável">
                    <option value="">Responsável padrão</option>
                    {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
                  </NativeSelect>
                  <Input type="date" value={t.prazo} onChange={(e) => setT({ ...t, prazo: e.target.value })} aria-label="Prazo" />
                </div>
                <Button size="sm" disabled={converter.isPending} onClick={() => converter.mutate()}>{converter.isPending && <Loader2 className="animate-spin" />} Criar tarefa</Button>
              </div>
            ) : <p className="text-sm text-success">Esta demanda já virou tarefa (veja em Tarefas).</p>}
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Formularios() {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesBr.formularios(org), queryFn: () => listarFormularios(org) })
  const links = useQuery({ queryKey: chavesBr.links(org), queryFn: () => listarLinks(org) })
  const demandas = useQuery({ queryKey: chavesBr.demandas(org), queryFn: () => listarDemandas(org) })
  const [edit, setEdit] = useState<Formulario | DadosFormulario | null>(null)
  const [linkDe, setLinkDe] = useState<Formulario | null>(null)
  const [escolherModelo, setEscolherModelo] = useState(false)
  const excluir = useMutation({ mutationFn: excluirFormulario, onSuccess: () => void qc.invalidateQueries({ queryKey: chavesBr.formularios(org) }), onError: (e) => toast.error(mensagemErro(e)) })
  if (q.isLoading) return <Carregando />
  const novo = (m?: (typeof MODELOS)[number]): DadosFormulario => ({
    name: m?.nome ?? '', kind: m?.kind ?? 'briefing', description: m?.descricao ?? '', fields: m ? camposDoModelo(m) : [], thank_you: 'Recebemos suas respostas. Obrigado!',
    creates_task: m?.kind === 'solicitacao', task_project_id: null, task_owner_id: null, task_due_days: m?.kind === 'solicitacao' ? 3 : null, active: true,
  })
  return (
    <div className="space-y-3">
      {pode.editar && <Button onClick={() => setEscolherModelo(true)}><Plus /> Novo formulário</Button>}
      {!q.data?.length ? <div className="rounded-lg bg-card shadow-card"><Vazio titulo="Nenhum formulário" descricao="Comece por um modelo pronto: briefing de social media, briefing de site, solicitação de demanda ou onboarding." /></div> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {q.data.map((f) => {
            const ls = (links.data ?? []).filter((l) => l.form_id === f.id && !l.revoked_at)
            const n = (demandas.data ?? []).filter((d) => d.form_id === f.id).length
            return (
              <div key={f.id} className={cn('space-y-2 rounded-lg border bg-card p-4 shadow-card', !f.active && 'opacity-60')}>
                <div className="flex items-start justify-between gap-2">
                  <div><p className="font-medium">{f.name}</p><p className="text-xs text-muted-foreground">{TIPOS_FORMULARIO[f.kind]} · {f.fields.filter((c) => c.type !== 'secao').length} pergunta(s) · {n} resposta(s)</p></div>
                  {!f.active && <Badge variant="neutral">Inativo</Badge>}
                </div>
                {f.creates_task && <p className="text-xs text-success">Cria tarefa automaticamente ao receber</p>}
                <p className="text-xs text-muted-foreground">{ls.length} link(s) ativo(s)</p>
                {pode.editar && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" onClick={() => setLinkDe(f)}><Link2 /> Links</Button>
                    <Button size="sm" variant="outline" onClick={() => setEdit(f)}><Pencil /> Editar</Button>
                    {!n && <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => window.confirm(`Excluir "${f.name}"?`) && excluir.mutate(f.id)}><Trash2 /></Button>}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
      <Dialog open={escolherModelo} onOpenChange={setEscolherModelo}>
        <DialogContent className="max-w-lg">
          <DialogHeader><DialogTitle>Novo formulário</DialogTitle><DialogDescription>Comece por um modelo e ajuste as perguntas.</DialogDescription></DialogHeader>
          <div className="grid gap-2">
            {MODELOS.map((m) => (
              <button key={m.nome} className="rounded-md border p-3 text-left hover:border-primary" onClick={() => { setEscolherModelo(false); setEdit(novo(m)) }}>
                <p className="font-medium">{m.nome}</p><p className="text-xs text-muted-foreground">{m.descricao}</p>
              </button>
            ))}
            <button className="rounded-md border border-dashed p-3 text-left hover:border-primary" onClick={() => { setEscolherModelo(false); setEdit(novo()) }}>
              <p className="font-medium">Em branco</p>
            </button>
          </div>
        </DialogContent>
      </Dialog>
      {edit && <FormularioEditor inicial={edit} onFechar={() => setEdit(null)} />}
      {linkDe && <LinksDialog form={linkDe} onFechar={() => setLinkDe(null)} />}
    </div>
  )
}

function FormularioEditor({ inicial, onFechar }: { inicial: Formulario | DadosFormulario; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const id = 'id' in inicial ? inicial.id : undefined
  const { ...base } = inicial as DadosFormulario
  const [f, setF] = useState<DadosFormulario>({ name: base.name, kind: base.kind, description: base.description, fields: base.fields, thank_you: base.thank_you, creates_task: base.creates_task, task_project_id: base.task_project_id, task_owner_id: base.task_owner_id, task_due_days: base.task_due_days, active: base.active })
  const [previa, setPrevia] = useState(false)
  const [teste, setTeste] = useState<Respostas>({})
  const salvar = useMutation({
    mutationFn: (d: DadosFormulario) => salvarFormulario(org, { ...d, name: d.name.trim() }, id),
    onSuccess: () => { toast.success('Formulário salvo.'); void qc.invalidateQueries({ queryKey: chavesBr.formularios(org) }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const setCampo = (i: number, d: Partial<Campo>) => setF({ ...f, fields: f.fields.map((c, j) => (j === i ? { ...c, ...d } : c)) })
  const mover = (i: number, d: number) => { const fs = [...f.fields]; const [x] = fs.splice(i, 1); fs.splice(i + d, 0, x); setF({ ...f, fields: fs }) }
  const adicionar = (type: TipoCampo) => setF({ ...f, fields: [...f.fields, { id: idCampo(type === 'secao' ? 'secao' : 'pergunta', f.fields.map((c) => c.id)), type, label: '', options: ['opcao', 'multipla'].includes(type) ? ['Opção 1'] : undefined }] })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[94vh] max-w-3xl overflow-y-auto">
        <DialogHeader><DialogTitle className="flex items-center justify-between gap-2 pr-6">{id ? 'Editar formulário' : 'Novo formulário'}
          <Button size="sm" variant="outline" onClick={() => setPrevia(!previa)}><Eye /> {previa ? 'Voltar à edição' : 'Pré-visualizar'}</Button></DialogTitle></DialogHeader>
        {previa ? (
          <div className="space-y-3 rounded-md border p-4">
            <h2 className="font-display text-xl font-bold">{f.name || 'Sem nome'}</h2>
            {f.description && <p className="text-sm text-muted-foreground">{f.description}</p>}
            <CamposFormulario campos={f.fields} valores={teste} onChange={setTeste} />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Nome" htmlFor="fm-n" obrigatorio><Input id="fm-n" maxLength={150} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
              <Field label="Tipo" htmlFor="fm-k"><NativeSelect id="fm-k" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as DadosFormulario['kind'] })}>{Object.entries(TIPOS_FORMULARIO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</NativeSelect></Field>
              <Field label="Texto de apresentação" htmlFor="fm-d" className="sm:col-span-2"><Textarea id="fm-d" rows={2} maxLength={5000} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
            </div>
            <section className="space-y-2">
              <p className="text-sm font-medium">Perguntas ({f.fields.filter((c) => c.type !== 'secao').length})</p>
              {f.fields.map((c, i) => (
                <div key={c.id} className={cn('space-y-2 rounded-md border p-3', c.type === 'secao' && 'bg-muted/40')}>
                  <div className="grid gap-2 sm:grid-cols-[1fr_170px_auto]">
                    <Input aria-label="Pergunta" placeholder={c.type === 'secao' ? 'Título da seção' : 'Pergunta'} maxLength={300} value={c.label} onChange={(e) => setCampo(i, { label: e.target.value })} />
                    <NativeSelect aria-label="Tipo de resposta" value={c.type} onChange={(e) => { const t = e.target.value as TipoCampo; setCampo(i, { type: t, options: ['opcao', 'multipla'].includes(t) ? c.options ?? ['Opção 1'] : undefined }) }}>
                      {TIPOS_CAMPO.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
                    </NativeSelect>
                    <div className="flex">
                      <Button size="icon" variant="ghost" aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)}><ArrowUp /></Button>
                      <Button size="icon" variant="ghost" aria-label="Descer" disabled={i === f.fields.length - 1} onClick={() => mover(i, 1)}><ArrowDown /></Button>
                      <Button size="icon" variant="ghost" aria-label="Remover" onClick={() => setF({ ...f, fields: f.fields.filter((_, j) => j !== i) })}><X /></Button>
                    </div>
                  </div>
                  {['opcao', 'multipla'].includes(c.type) && (
                    <Textarea rows={2} aria-label="Opções (uma por linha)" placeholder="Uma opção por linha" value={(c.options ?? []).join('\n')}
                      onChange={(e) => setCampo(i, { options: e.target.value.split('\n').map((x) => x.trimStart()).slice(0, 50) })} />
                  )}
                  {c.type !== 'secao' && (
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="flex items-center gap-2 text-xs"><Checkbox checked={!!c.required} onCheckedChange={(x) => setCampo(i, { required: !!x })} /> Obrigatória</label>
                      <Input className="h-8 flex-1" placeholder="Dica para quem responde (opcional)" maxLength={300} value={c.help ?? ''} onChange={(e) => setCampo(i, { help: e.target.value })} />
                    </div>
                  )}
                </div>
              ))}
              <div className="flex flex-wrap gap-1.5">
                {TIPOS_CAMPO.map((t) => <Button key={t.id} size="sm" variant="outline" onClick={() => adicionar(t.id)}><Plus /> {t.nome}</Button>)}
              </div>
            </section>
            <section className="space-y-2 rounded-md border p-3">
              <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.creates_task} onCheckedChange={(x) => setF({ ...f, creates_task: !!x })} /> Criar uma tarefa automaticamente a cada resposta</label>
              {f.creates_task && (
                <div className="grid gap-2 sm:grid-cols-3">
                  <NativeSelect value={f.task_project_id ?? ''} onChange={(e) => setF({ ...f, task_project_id: e.target.value || null })} aria-label="Projeto das tarefas">
                    <option value="">Sem projeto</option>
                    {projetos.data?.filter((p) => !['concluido', 'cancelado'].includes(p.status)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </NativeSelect>
                  <NativeSelect value={f.task_owner_id ?? ''} onChange={(e) => setF({ ...f, task_owner_id: e.target.value || null })} aria-label="Responsável">
                    <option value="">Sem responsável</option>
                    {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
                  </NativeSelect>
                  <Input type="number" min={0} max={365} placeholder="Prazo em dias" value={f.task_due_days ?? ''} onChange={(e) => setF({ ...f, task_due_days: e.target.value === '' ? null : Number(e.target.value) })} aria-label="Prazo em dias" />
                </div>
              )}
              <Field label="Mensagem de agradecimento" htmlFor="fm-ty"><Input id="fm-ty" maxLength={1000} value={f.thank_you} onChange={(e) => setF({ ...f, thank_you: e.target.value })} /></Field>
              <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.active} onCheckedChange={(x) => setF({ ...f, active: !!x })} /> Ativo (inativo: os links param de abrir)</label>
            </section>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button disabled={salvar.isPending} onClick={() => {
            if (!f.name.trim()) return toast.error('Dê um nome ao formulário.')
            if (f.fields.some((c) => !c.label.trim())) return toast.error('Toda pergunta precisa de texto.')
            if (f.fields.some((c) => ['opcao', 'multipla'].includes(c.type) && !(c.options ?? []).filter((o) => o.trim()).length)) return toast.error('Perguntas de escolha precisam de opções.')
            salvar.mutate({ ...f, fields: f.fields.map((c) => (c.options ? { ...c, options: c.options.map((o) => o.trim()).filter(Boolean) } : c)) })
          }}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function LinksDialog({ form, onFechar }: { form: Formulario; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const links = useQuery({ queryKey: chavesBr.links(org), queryFn: () => listarLinks(org) })
  const [n, setN] = useState({ cliente: '', rotulo: '', dias: '', max: '' })
  const [gerado, setGerado] = useState<string | null>(null)
  const inval = () => void qc.invalidateQueries({ queryKey: chavesBr.links(org) })
  const criar = useMutation({
    mutationFn: () => criarLink(form.id, n.cliente || null, n.rotulo, n.dias ? Number(n.dias) : null, n.max ? Number(n.max) : null),
    onSuccess: (r) => { setGerado(urlFormulario(window.location.origin, r.token)); inval() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const revogar = useMutation({ mutationFn: revogarLink, onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  const meus = (links.data ?? []).filter((l) => l.form_id === form.id)
  const cli = (id: string | null) => (id ? clientes.data?.find((c) => c.id === id)?.company ?? 'Cliente' : 'Público')
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-xl">
        <DialogHeader><DialogTitle>Links de "{form.name}"</DialogTitle><DialogDescription>Link público (qualquer pessoa) ou de um cliente (as respostas já chegam identificadas).</DialogDescription></DialogHeader>
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); criar.mutate() }}>
          <NativeSelect value={n.cliente} onChange={(e) => setN({ ...n, cliente: e.target.value })} aria-label="Cliente">
            <option value="">Link público</option>
            {clientes.data?.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
          </NativeSelect>
          <Input placeholder="Rótulo (ex.: site, Instagram)" maxLength={150} value={n.rotulo} onChange={(e) => setN({ ...n, rotulo: e.target.value })} />
          <Input type="number" min={1} max={365} placeholder="Validade em dias (vazio = sem)" value={n.dias} onChange={(e) => setN({ ...n, dias: e.target.value })} />
          <Input type="number" min={1} placeholder="Máximo de respostas (vazio = sem)" value={n.max} onChange={(e) => setN({ ...n, max: e.target.value })} />
          <Button type="submit" className="sm:col-span-2" disabled={criar.isPending}><Link2 /> Gerar link</Button>
        </form>
        {gerado && (
          <div className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3">
            <p className="text-xs font-medium">Link gerado (aparece só agora)</p>
            <div className="flex gap-2"><Input readOnly value={gerado} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
              <Button variant="outline" onClick={() => void navigator.clipboard.writeText(gerado).then(() => toast.success('Copiado.'))}><Copy /></Button></div>
            <Button asChild size="sm" variant="outline"><a href={`https://wa.me/?text=${encodeURIComponent(`Olá! Preencha o formulário "${form.name}": ${gerado}`)}`} target="_blank" rel="noopener noreferrer"><MessageCircle /> WhatsApp</a></Button>
          </div>
        )}
        <ul className="max-h-60 space-y-1.5 overflow-y-auto">
          {meus.map((l) => {
            const inativo = l.revoked_at || (l.expires_at && l.expires_at < new Date().toISOString()) || (l.max_submissions !== null && l.submissions >= l.max_submissions)
            return (
              <li key={l.id} className={cn('flex items-center gap-2 rounded-md border p-2 text-sm', inativo && 'opacity-60')}>
                <span className="min-w-0 flex-1 truncate">{cli(l.client_id)}{l.label && ` · ${l.label}`}</span>
                <span className="text-xs text-muted-foreground">{l.submissions}{l.max_submissions ? `/${l.max_submissions}` : ''} resp.{l.expires_at && ` · até ${data(l.expires_at.slice(0, 10))}`}</span>
                {l.revoked_at ? <Badge variant="neutral">Revogado</Badge> : <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => revogar.mutate(l.id)}>Revogar</Button>}
              </li>
            )
          })}
        </ul>
        <DialogFooter><Button variant="outline" onClick={onFechar}>Fechar</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
