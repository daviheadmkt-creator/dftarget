import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Loader2, Pencil, Plus, Trash2, Workflow, X, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, Vazio } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/AuthProvider'
import { chavesBr, listarFormularios } from '@/features/briefings/api'
import { chavesChat, listarCanais } from '@/features/comunicacao/api'
import { useDepartamentos } from '@/features/configuracoes/Administracao'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesOp, listarModelos, listarProjetos } from '@/features/operacao/api'
import { useEtiquetas } from '@/features/operacao/Etiquetas'
import { PRIORIDADES } from '@/features/operacao/regras'
import { dataHora } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { alternarRegra, chavesAuto, excluirRegra, listarExecucoes, listarRegras, salvarRegra, type RegraSalva } from './api'
import { ACOES, acoesPermitidas, descrever, GATILHOS, MODELOS_PROCESSO, validarRegra, VARIAVEIS, type Acao, type Gatilho, type Regra, type TipoAcao } from './regras'

export function AutomacoesPage() {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const { nome } = useEquipe()
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const [params, setParams] = useSearchParams()
  const aba = params.get('aba') ?? 'regras'
  const q = useQuery({ queryKey: chavesAuto.regras(org), queryFn: () => listarRegras(org) })
  const [edit, setEdit] = useState<Regra | null>(null)
  const inval = () => void qc.invalidateQueries({ queryKey: chavesAuto.regras(org) })
  const alternar = useMutation({ mutationFn: (r: RegraSalva) => alternarRegra(r.id, !r.active), onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  const excluir = useMutation({ mutationFn: excluirRegra, onSuccess: () => { toast.success('Regra excluída.'); inval() }, onError: (e) => toast.error(mensagemErro(e)) })
  const nomes = { pessoa: nome, projeto: (id: string) => projetos.data?.find((p) => p.id === id)?.name ?? 'projeto' }
  return (
    <div className="space-y-4">
      <PageHeader titulo="Automações" descricao="Regras do tipo &quot;quando acontecer X, faça Y&quot;: tarefas, avisos e projetos criados sozinhos." acoes={pode.administrar && <Button onClick={() => setEdit({ name: '', active: true, trigger_type: 'tarefa_etapa', trigger_config: {}, actions: [] })}><Plus /> Nova regra</Button>} />
      <Tabs value={aba} onValueChange={(v) => setParams({ aba: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="regras">Regras ({q.data?.length ?? 0})</TabsTrigger>
          <TabsTrigger value="modelos">Modelos de processo</TabsTrigger>
          {pode.administrar && <TabsTrigger value="execucoes">Execuções</TabsTrigger>}
        </TabsList>
        <TabsContent value="regras" className="mt-4">
          {q.isLoading ? <Carregando /> : !q.data?.length ? (
            <div className="rounded-lg bg-card shadow-card"><Vazio titulo="Nenhuma automação" descricao="Comece por um modelo de processo pronto ou crie a sua regra." acao={<Button variant="outline" onClick={() => setParams({ aba: 'modelos' })}><Zap /> Ver modelos</Button>} /></div>
          ) : (
            <ul className="space-y-2">
              {q.data.map((r) => (
                <li key={r.id} className={cn('flex flex-wrap items-center gap-3 rounded-lg bg-card p-4 shadow-card', !r.active && 'opacity-60')}>
                  <Workflow className="size-5 shrink-0 text-primary" />
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{r.name}</p>
                    <p className="text-sm text-muted-foreground">{descrever(r, nomes)}</p>
                    <p className="text-[11px] text-muted-foreground">{r.runs} execução(ões){r.last_run_at && ` · última ${dataHora(r.last_run_at)}`}</p>
                  </div>
                  {pode.administrar && (
                    <div className="flex items-center gap-1">
                      <Switch checked={r.active} onCheckedChange={() => alternar.mutate(r)} aria-label={r.active ? 'Desativar' : 'Ativar'} />
                      <Button size="icon" variant="ghost" aria-label="Editar" onClick={() => setEdit(r)}><Pencil /></Button>
                      <Button size="icon" variant="ghost" aria-label="Excluir" className="hover:text-destructive" onClick={() => window.confirm(`Excluir a regra "${r.name}"?`) && excluir.mutate(r.id)}><Trash2 /></Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </TabsContent>
        <TabsContent value="modelos" className="mt-4">
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {MODELOS_PROCESSO.map((m) => (
              <div key={m.nome} className="flex flex-col gap-2 rounded-lg bg-card p-4 shadow-card">
                <p className="flex items-center gap-2 font-medium"><Zap className="size-4 text-warning" /> {m.nome}</p>
                <p className="flex-1 text-sm text-muted-foreground">{m.descricao}</p>
                {pode.administrar && <Button size="sm" variant="outline" onClick={() => setEdit({ ...m.regra, active: true })}>Usar este modelo</Button>}
              </div>
            ))}
          </div>
          {!pode.administrar && <p className="mt-3 text-xs text-muted-foreground">Só administradores criam automações.</p>}
        </TabsContent>
        {pode.administrar && <TabsContent value="execucoes" className="mt-4"><Execucoes regras={q.data ?? []} /></TabsContent>}
      </Tabs>
      {edit && <EditorRegra inicial={edit} onFechar={() => setEdit(null)} />}
    </div>
  )
}

function Execucoes({ regras }: { regras: RegraSalva[] }) {
  const { org } = useAuth()
  const q = useQuery({ queryKey: chavesAuto.execucoes(org), queryFn: () => listarExecucoes(org), refetchInterval: 30_000 })
  if (q.isLoading) return <Carregando />
  return (
    <ul className="space-y-1.5">
      {(q.data ?? []).map((e) => (
        <li key={e.id} className="flex items-start gap-2 rounded-md border bg-card p-2.5 text-sm">
          {e.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />}
          <div className="min-w-0 flex-1">
            <p><b>{regras.find((r) => r.id === e.rule_id)?.name ?? 'Regra excluída'}</b> · {e.message || '—'}</p>
            <p className="text-[11px] text-muted-foreground">{dataHora(e.created_at)}{!e.ok && ' · falhou (a operação original não foi afetada)'}</p>
          </div>
        </li>
      ))}
      {!q.data?.length && <p className="text-sm text-muted-foreground">Nenhuma execução ainda.</p>}
    </ul>
  )
}

function EditorRegra({ inicial, onFechar }: { inicial: Regra; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const canais = useQuery({ queryKey: chavesChat.canais(org), queryFn: () => listarCanais(org) })
  const modelos = useQuery({ queryKey: chavesOp.modelos(org), queryFn: () => listarModelos(org) })
  const forms = useQuery({ queryKey: chavesBr.formularios(org), queryFn: () => listarFormularios(org) })
  const deps = useDepartamentos()
  const etq = useEtiquetas()
  const [r, setR] = useState<Regra>(inicial)
  const g = GATILHOS[r.trigger_type]
  const salvar = useMutation({
    mutationFn: () => salvarRegra(org, { ...r, name: r.name.trim() }),
    onSuccess: () => { toast.success('Automação salva.'); void qc.invalidateQueries({ queryKey: chavesAuto.regras(org) }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const setAcao = (i: number, d: Partial<Acao>) => setR({ ...r, actions: r.actions.map((a, j) => (j === i ? { ...a, ...d } : a)) })
  const pessoas = (incluirPapeis: boolean) => (
    <>
      {incluirPapeis && g.tarefa && <option value="responsavel">O responsável (pela tarefa/item)</option>}
      {incluirPapeis && !g.tarefa && <option value="responsavel">O responsável (pelo item)</option>}
      {incluirPapeis && g.tarefa && <option value="gerente">O gerente do projeto</option>}
      {ativos.filter((m) => m.role !== 'convidado').map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
    </>
  )
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[94vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Workflow className="size-5 text-primary" /> {r.id ? 'Editar automação' : 'Nova automação'}</DialogTitle>
          <DialogDescription>{r.actions.length ? descrever(r) : 'Escolha o gatilho e as ações.'}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Nome" htmlFor="au-n" obrigatorio><Input id="au-n" maxLength={150} value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} /></Field>
          <section className="space-y-2 rounded-md border p-3">
            <p className="text-sm font-medium">Quando…</p>
            <NativeSelect value={r.trigger_type} aria-label="Gatilho" onChange={(e) => { const t = e.target.value as Gatilho; setR({ ...r, trigger_type: t, trigger_config: {}, actions: r.actions.filter((a) => acoesPermitidas(t).includes(a.tipo)) }) }}>
              {(Object.keys(GATILHOS) as Gatilho[]).map((k) => <option key={k} value={k}>{GATILHOS[k].nome}</option>)}
            </NativeSelect>
            <div className="grid gap-2 sm:grid-cols-2">
              {g.etapas && (
                <NativeSelect value={r.trigger_config.etapa ?? ''} aria-label="Etapa" onChange={(e) => setR({ ...r, trigger_config: { ...r.trigger_config, etapa: e.target.value || undefined } })}>
                  <option value="">Qualquer etapa</option>
                  {g.etapas.map((x) => <option key={x.id} value={x.id}>para "{x.nome}"</option>)}
                </NativeSelect>
              )}
              {g.tarefa && (
                <NativeSelect value={r.trigger_config.project_id ?? ''} aria-label="Projeto" onChange={(e) => setR({ ...r, trigger_config: { ...r.trigger_config, project_id: e.target.value || undefined } })}>
                  <option value="">Em qualquer projeto</option>
                  {projetos.data?.map((p) => <option key={p.id} value={p.id}>no projeto {p.name}</option>)}
                </NativeSelect>
              )}
              {g.tarefa && deps.length > 0 && (
                <NativeSelect value={r.trigger_config.department_id ?? ''} aria-label="Departamento" onChange={(e) => setR({ ...r, trigger_config: { ...r.trigger_config, department_id: e.target.value || undefined } })}>
                  <option value="">De qualquer departamento</option>
                  {deps.map((d) => <option key={d.id} value={d.id}>do departamento {d.name}</option>)}
                </NativeSelect>
              )}
              {r.trigger_type === 'demanda_recebida' && (
                <NativeSelect value={r.trigger_config.form_id ?? ''} aria-label="Formulário" onChange={(e) => setR({ ...r, trigger_config: { ...r.trigger_config, form_id: e.target.value || undefined } })}>
                  <option value="">De qualquer formulário</option>
                  {forms.data?.map((f) => <option key={f.id} value={f.id}>do formulário {f.name}</option>)}
                </NativeSelect>
              )}
            </div>
          </section>
          <section className="space-y-2">
            <p className="text-sm font-medium">…então</p>
            {r.actions.map((a, i) => (
              <div key={i} className="space-y-2 rounded-md border p-3">
                <div className="flex items-center justify-between gap-2"><Badge>{ACOES[a.tipo].nome}</Badge>
                  <Button size="icon" variant="ghost" aria-label="Remover ação" onClick={() => setR({ ...r, actions: r.actions.filter((_, j) => j !== i) })}><X /></Button></div>
                {a.tipo === 'criar_tarefa' && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input className="sm:col-span-2" placeholder="Título (pode usar {{titulo}}, {{cliente}}…)" maxLength={200} value={a.titulo ?? ''} onChange={(e) => setAcao(i, { titulo: e.target.value })} />
                    <NativeSelect value={a.owner_id ?? ''} aria-label="Responsável" onChange={(e) => setAcao(i, { owner_id: e.target.value || undefined })}><option value="">Sem responsável</option>{pessoas(true)}</NativeSelect>
                    <NativeSelect value={a.project_id ?? ''} aria-label="Projeto" onChange={(e) => setAcao(i, { project_id: e.target.value || undefined })}>
                      <option value="">Sem projeto</option>{g.tarefa || r.trigger_type === 'criativo_etapa' ? <option value="mesmo">O mesmo projeto</option> : null}
                      {projetos.data?.filter((p) => !['concluido', 'cancelado'].includes(p.status)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </NativeSelect>
                    <Input type="number" min={0} max={365} placeholder="Prazo em dias" value={a.prazo_dias ?? ''} onChange={(e) => setAcao(i, { prazo_dias: e.target.value === '' ? undefined : Number(e.target.value) })} aria-label="Prazo em dias" />
                    <NativeSelect value={a.prioridade ?? 'normal'} aria-label="Prioridade" onChange={(e) => setAcao(i, { prioridade: e.target.value })}>{PRIORIDADES.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</NativeSelect>
                    <Textarea className="sm:col-span-2" rows={2} placeholder="Checklist: um item por linha" value={(a.checklist ?? []).join('\n')} onChange={(e) => setAcao(i, { checklist: e.target.value.split('\n').slice(0, 30) })} aria-label="Checklist" />
                  </div>
                )}
                {a.tipo === 'atribuir' && <NativeSelect value={a.owner_id ?? ''} aria-label="Para quem" onChange={(e) => setAcao(i, { owner_id: e.target.value || undefined })}><option value="">Escolha…</option>{pessoas(false)}</NativeSelect>}
                {a.tipo === 'mover_etapa' && (
                  <NativeSelect value={a.etapa ?? ''} aria-label="Etapa" onChange={(e) => setAcao(i, { etapa: e.target.value || undefined })}>
                    <option value="">Escolha…</option>{GATILHOS.tarefa_etapa.etapas!.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                  </NativeSelect>
                )}
                {a.tipo === 'etiquetar' && <NativeSelect value={a.label_id ?? ''} aria-label="Etiqueta" onChange={(e) => setAcao(i, { label_id: e.target.value || undefined })}><option value="">Escolha…</option>{etq.lista.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</NativeSelect>}
                {a.tipo === 'notificar' && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap gap-1">{(a.user_ids ?? []).map((u) => (
                      <Badge key={u} variant="neutral" className="gap-1">{u === 'responsavel' ? 'Responsável' : u === 'gerente' ? 'Gerente do projeto' : ativos.find((m) => m.user_id === u)?.display_name || 'Pessoa'}
                        <button aria-label="Tirar" onClick={() => setAcao(i, { user_ids: (a.user_ids ?? []).filter((x) => x !== u) })}>×</button></Badge>
                    ))}</div>
                    <NativeSelect value="" aria-label="Avisar" onChange={(e) => e.target.value && setAcao(i, { user_ids: [...new Set([...(a.user_ids ?? []), e.target.value])] })}><option value="">+ Avisar…</option>{pessoas(true)}</NativeSelect>
                    <Input placeholder="Título do aviso" maxLength={200} value={a.titulo ?? ''} onChange={(e) => setAcao(i, { titulo: e.target.value })} />
                    <Input placeholder="Mensagem (opcional)" maxLength={1000} value={a.mensagem ?? ''} onChange={(e) => setAcao(i, { mensagem: e.target.value })} />
                  </div>
                )}
                {a.tipo === 'mensagem_canal' && (
                  <div className="grid gap-2">
                    <NativeSelect value={a.channel_id ?? ''} aria-label="Canal" onChange={(e) => setAcao(i, { channel_id: e.target.value || undefined })}>
                      <option value="">Escolha o canal…</option>{canais.data?.filter((c) => c.kind === 'canal' && !c.archived_at).map((c) => <option key={c.id} value={c.id}>#{c.name}</option>)}
                    </NativeSelect>
                    <Input placeholder="Mensagem" maxLength={2000} value={a.mensagem ?? ''} onChange={(e) => setAcao(i, { mensagem: e.target.value })} />
                  </div>
                )}
                {a.tipo === 'criar_projeto' && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input placeholder="Nome do projeto" maxLength={200} value={a.nome ?? ''} onChange={(e) => setAcao(i, { nome: e.target.value })} />
                    <NativeSelect value={a.template_id ?? ''} aria-label="Modelo de escopo" onChange={(e) => setAcao(i, { template_id: e.target.value || undefined })}>
                      <option value="">Sem modelo</option>{modelos.data?.filter((m) => m.active).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                    </NativeSelect>
                  </div>
                )}
              </div>
            ))}
            <NativeSelect value="" aria-label="Adicionar ação" onChange={(e) => e.target.value && setR({ ...r, actions: [...r.actions, { tipo: e.target.value as TipoAcao }] })}>
              <option value="">+ Adicionar ação…</option>
              {acoesPermitidas(r.trigger_type).map((t) => <option key={t} value={t}>{ACOES[t].nome}</option>)}
            </NativeSelect>
            <p className="text-[11px] text-muted-foreground">Variáveis nos textos: {VARIAVEIS.join(' ')}</p>
          </section>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button disabled={salvar.isPending} onClick={() => { const e = validarRegra(r); if (e.length) return toast.error(e[0]); salvar.mutate() }}>
            {salvar.isPending && <Loader2 className="animate-spin" />} Salvar automação
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
