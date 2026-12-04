import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ChevronLeft, ChevronRight, Loader2, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Field } from '@/components/common/Field'
import { Barras, Kpi } from '@/components/common/Graficos'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesOp, listarProjetos, listarTarefas } from '@/features/operacao/api'
import { periodo, PRESETS, type Preset } from '@/features/relatorios/regras'
import { brl, brlCurto, data, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  chavesTs, excluirRegistro, iniciarCronometro, listarCapacidades, listarCustos, listarRegistros, RAIZ_TS, relatorioProdutividade, salvarCapacidade, salvarCusto,
  salvarRegistro, type Registro,
} from './api'
import { emRisco, faixaUtilizacao, horas, isoParaLocal, localParaIso, margem, porDia, semana, utilizacao, validarIntervalo } from './regras'

const DIAS = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom']
const somarDias = (dia: string, n: number) => new Date(new Date(`${dia}T12:00:00Z`).getTime() + n * 864e5).toISOString().slice(0, 10)

export function TimesheetPage() {
  const { pode } = useAuth()
  const [params, setParams] = useSearchParams()
  const aba = params.get('aba') ?? 'semana'
  return (
    <div className="space-y-4">
      <PageHeader titulo="Timesheet" descricao="Tempo de trabalho por tarefa, capacidade da equipe, gargalos e lucratividade." />
      <Tabs value={aba} onValueChange={(v) => setParams({ aba: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="semana">Minha semana</TabsTrigger>
          {pode.interno && <TabsTrigger value="equipe">Equipe</TabsTrigger>}
          {pode.interno && <TabsTrigger value="produtividade">Produtividade</TabsTrigger>}
          {(pode.administrar || pode.financeiro) && <TabsTrigger value="capacidade">Capacidade e custos</TabsTrigger>}
        </TabsList>
        <TabsContent value="semana" className="mt-4"><MinhaSemana /></TabsContent>
        <TabsContent value="equipe" className="mt-4"><Equipe /></TabsContent>
        <TabsContent value="produtividade" className="mt-4"><Produtividade /></TabsContent>
        <TabsContent value="capacidade" className="mt-4"><Capacidade /></TabsContent>
      </Tabs>
    </div>
  )
}

function useNomes() {
  const { org } = useAuth()
  const tarefas = useQuery({ queryKey: chavesOp.tarefas(org), queryFn: () => listarTarefas(org) })
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  return {
    tarefas: tarefas.data ?? [],
    projetos: projetos.data ?? [],
    rotulo: (r: Pick<Registro, 'task_id' | 'project_id' | 'note'>) => {
      const t = tarefas.data?.find((x) => x.id === r.task_id)
      const p = projetos.data?.find((x) => x.id === r.project_id)
      return { titulo: t?.title ?? (r.note || 'Sem tarefa'), projeto: p?.name ?? (r.project_id ? 'Projeto' : 'Sem projeto') }
    },
  }
}

function MinhaSemana() {
  const { org, conta } = useAuth()
  const qc = useQueryClient()
  const [ref, setRef] = useState(hoje())
  const dias = semana(ref)
  const q = useQuery({ queryKey: chavesTs.registros(org, dias[0], dias[6]), queryFn: () => listarRegistros(org, dias[0], dias[6]) })
  const meus = (q.data ?? []).filter((r) => r.user_id === conta?.id)
  const n = useNomes()
  const [edit, setEdit] = useState<Registro | 'novo' | null>(null)
  const [tarefaTimer, setTarefaTimer] = useState('')
  const total = porDia(meus.filter((r) => r.ended_at))
  const soma = meus.reduce((s, r) => s + r.minutes, 0)
  const excluir = useMutation({ mutationFn: excluirRegistro, onSuccess: () => void qc.invalidateQueries({ queryKey: RAIZ_TS }), onError: (e) => toast.error(mensagemErro(e)) })
  const iniciar = useMutation({
    mutationFn: () => iniciarCronometro(org, tarefaTimer || null, n.tarefas.find((t) => t.id === tarefaTimer)?.project_id ?? null),
    onSuccess: () => { toast.success('Cronômetro iniciado.'); void qc.invalidateQueries({ queryKey: chavesTs.aberto(org) }); void qc.invalidateQueries({ queryKey: RAIZ_TS }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const minhasAbertas = n.tarefas.filter((t) => t.stage !== 'concluida' && t.owner_id === conta?.id)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon" variant="outline" aria-label="Semana anterior" onClick={() => setRef(somarDias(ref, -7))}><ChevronLeft /></Button>
        <span className="min-w-52 text-center text-sm font-medium">{data(dias[0])} a {data(dias[6])}</span>
        <Button size="icon" variant="outline" aria-label="Próxima semana" onClick={() => setRef(somarDias(ref, 7))}><ChevronRight /></Button>
        {!dias.includes(hoje()) && <Button size="sm" variant="ghost" onClick={() => setRef(hoje())}>Esta semana</Button>}
        <div className="ml-auto flex flex-wrap gap-2">
          <NativeSelect className="w-56" value={tarefaTimer} onChange={(e) => setTarefaTimer(e.target.value)} aria-label="Tarefa do cronômetro">
            <option value="">Cronômetro sem tarefa</option>
            {minhasAbertas.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
          </NativeSelect>
          <Button variant="outline" disabled={iniciar.isPending} onClick={() => iniciar.mutate()}><Play /> Iniciar</Button>
          <Button onClick={() => setEdit('novo')}><Plus /> Lançar horas</Button>
        </div>
      </div>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-8">
        {dias.map((d, i) => (
          <div key={d} className={cn('rounded-lg bg-card p-3 text-center shadow-card', d === hoje() && 'ring-2 ring-primary')}>
            <div className="text-[11px] text-muted-foreground">{DIAS[i]} {d.slice(8)}</div>
            <div className="font-semibold tabular-nums">{horas(total.get(d) ?? 0)}</div>
          </div>
        ))}
        <div className="rounded-lg bg-primary/10 p-3 text-center"><div className="text-[11px] text-muted-foreground">Semana</div><div className="font-semibold tabular-nums text-primary">{horas(soma)}</div></div>
      </div>
      {q.isLoading ? <Carregando /> : !meus.length ? (
        <div className="rounded-lg bg-card shadow-card"><Vazio titulo="Nenhum registro nesta semana" descricao="Use o cronômetro (no cabeçalho ou na tarefa) ou lance as horas manualmente." /></div>
      ) : (
        <div className="overflow-x-auto rounded-lg bg-card shadow-card">
          <Table>
            <TableHeader><TableRow>{['Dia', 'Tarefa / projeto', 'Horário', 'Duração', ''].map((h) => <TableHead key={h}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>
              {meus.map((r) => {
                const a = isoParaLocal(r.started_at), b = r.ended_at ? isoParaLocal(r.ended_at) : null
                const rot = n.rotulo(r)
                return (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap text-xs">{data(a.dia)}</TableCell>
                    <TableCell>
                      <div className="font-medium">{rot.titulo}</div>
                      <div className="text-xs text-muted-foreground">{rot.projeto}{r.note && r.task_id ? ` · ${r.note}` : ''}{!r.billable && ' · não faturável'}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-xs tabular-nums">{a.hora} – {b ? b.hora : <Badge variant="success">rodando</Badge>}</TableCell>
                    <TableCell className="tabular-nums">{r.ended_at ? horas(r.minutes) : '—'}</TableCell>
                    <TableCell className="text-right">
                      {r.ended_at && <Button size="icon" variant="ghost" aria-label="Editar" onClick={() => setEdit(r)}><Pencil /></Button>}
                      <Button size="icon" variant="ghost" aria-label="Excluir" className="hover:text-destructive" onClick={() => window.confirm('Excluir este registro?') && excluir.mutate(r.id)}><Trash2 /></Button>
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {edit && <RegistroDialog registro={edit === 'novo' ? undefined : edit} onFechar={() => setEdit(null)} />}
    </div>
  )
}

function RegistroDialog({ registro, onFechar }: { registro?: Registro; onFechar: () => void }) {
  const { org, conta } = useAuth()
  const qc = useQueryClient()
  const n = useNomes()
  const a = registro ? isoParaLocal(registro.started_at) : { dia: hoje(), hora: '09:00' }
  const b = registro?.ended_at ? isoParaLocal(registro.ended_at) : { dia: a.dia, hora: '10:00' }
  const [f, setF] = useState({ dia: a.dia, inicio: a.hora, fim: b.hora, task_id: registro?.task_id ?? '', project_id: registro?.project_id ?? '', note: registro?.note ?? '', billable: registro?.billable ?? true })
  const salvar = useMutation({
    mutationFn: () => salvarRegistro(org, {
      task_id: f.task_id || null, project_id: f.task_id ? null : f.project_id || null, note: f.note.trim(), billable: f.billable,
      started_at: localParaIso(f.dia, f.inicio), ended_at: localParaIso(f.dia, f.fim),
    }, registro?.id),
    onSuccess: () => { toast.success('Horas registradas.'); void qc.invalidateQueries({ queryKey: RAIZ_TS }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const tarefas = n.tarefas.filter((t) => t.stage !== 'concluida' || t.id === f.task_id).sort((x, y) => Number(y.owner_id === conta?.id) - Number(x.owner_id === conta?.id))
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{registro ? 'Editar registro' : 'Lançar horas'}</DialogTitle></DialogHeader>
        <form id="form-ts" className="grid gap-3" onSubmit={(e) => {
          e.preventDefault()
          const erro = validarIntervalo(f.dia, f.inicio, f.fim)
          if (erro) return toast.error(erro)
          salvar.mutate()
        }}>
          <div className="grid grid-cols-3 gap-2">
            <Field label="Dia" htmlFor="ts-d"><Input id="ts-d" type="date" max={hoje()} value={f.dia} onChange={(e) => setF({ ...f, dia: e.target.value })} /></Field>
            <Field label="Início" htmlFor="ts-i"><Input id="ts-i" type="time" value={f.inicio} onChange={(e) => setF({ ...f, inicio: e.target.value })} /></Field>
            <Field label="Fim" htmlFor="ts-f"><Input id="ts-f" type="time" value={f.fim} onChange={(e) => setF({ ...f, fim: e.target.value })} /></Field>
          </div>
          <Field label="Tarefa" htmlFor="ts-t">
            <NativeSelect id="ts-t" value={f.task_id} onChange={(e) => setF({ ...f, task_id: e.target.value })}>
              <option value="">Sem tarefa</option>
              {tarefas.map((t) => <option key={t.id} value={t.id}>{t.title}{t.owner_id === conta?.id ? ' (minha)' : ''}</option>)}
            </NativeSelect>
          </Field>
          {!f.task_id && (
            <Field label="Projeto" htmlFor="ts-p">
              <NativeSelect id="ts-p" value={f.project_id} onChange={(e) => setF({ ...f, project_id: e.target.value })}>
                <option value="">Sem projeto (interno)</option>
                {n.projetos.filter((p) => p.status !== 'cancelado').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </NativeSelect>
            </Field>
          )}
          <Field label="O que foi feito" htmlFor="ts-n"><Input id="ts-n" maxLength={500} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.billable} onCheckedChange={(x) => setF({ ...f, billable: !!x })} /> Faturável ao cliente</label>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-ts" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function Equipe() {
  const { org } = useAuth()
  const { ativos, nome } = useEquipe()
  const [ref, setRef] = useState(hoje())
  const dias = semana(ref)
  const q = useQuery({ queryKey: chavesTs.registros(org, dias[0], dias[6]), queryFn: () => listarRegistros(org, dias[0], dias[6]) })
  const cap = useQuery({ queryKey: chavesTs.capacidade(org), queryFn: () => listarCapacidades(org) })
  const linhas = useMemo(() => ativos.map((m) => {
    const rs = (q.data ?? []).filter((r) => r.user_id === m.user_id && r.ended_at)
    const pd = porDia(rs)
    const semanaCap = cap.data?.find((c) => c.user_id === m.user_id)?.weekly_minutes ?? 2400
    const total = rs.reduce((s, r) => s + r.minutes, 0)
    return { id: m.user_id, pd, total, cap: semanaCap, pct: utilizacao(total, semanaCap) }
  }), [ativos, q.data, cap.data])
  if (q.isLoading) return <Carregando />
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Button size="icon" variant="outline" aria-label="Semana anterior" onClick={() => setRef(somarDias(ref, -7))}><ChevronLeft /></Button>
        <span className="min-w-52 text-center text-sm font-medium">{data(dias[0])} a {data(dias[6])}</span>
        <Button size="icon" variant="outline" aria-label="Próxima semana" onClick={() => setRef(somarDias(ref, 7))}><ChevronRight /></Button>
      </div>
      <div className="overflow-x-auto rounded-lg bg-card shadow-card">
        <Table>
          <TableHeader><TableRow><TableHead>Pessoa</TableHead>{dias.map((d, i) => <TableHead key={d} className="text-center">{DIAS[i]} {d.slice(8)}</TableHead>)}<TableHead className="text-right">Total</TableHead><TableHead className="text-right">Capacidade</TableHead></TableRow></TableHeader>
          <TableBody>
            {linhas.map((l) => {
              const f = faixaUtilizacao(l.pct)
              return (
                <TableRow key={l.id}>
                  <TableCell className="font-medium">{nome(l.id)}</TableCell>
                  {dias.map((d) => <TableCell key={d} className="text-center text-xs tabular-nums">{l.pd.get(d) ? horas(l.pd.get(d)!) : '—'}</TableCell>)}
                  <TableCell className="text-right font-semibold tabular-nums">{horas(l.total)}</TableCell>
                  <TableCell className="text-right">
                    <span className={cn('rounded px-1.5 py-0.5 text-xs tabular-nums', f === 'sobrecarga' ? 'bg-destructive/15 text-destructive' : f === 'saudavel' ? 'bg-success/15 text-success' : 'bg-muted text-muted-foreground')}>
                      {l.pct === null ? '—' : `${l.pct}%`} de {horas(l.cap)}
                    </span>
                  </TableCell>
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

function Produtividade() {
  const { org, pode } = useAuth()
  const { nome } = useEquipe()
  const [preset, setPreset] = useState<Exclude<Preset, 'personalizado'>>('mes')
  const p = periodo(preset, hoje())
  const q = useQuery({ queryKey: chavesTs.relatorio(org, p.de, p.ate), queryFn: () => relatorioProdutividade(org, p.de, p.ate) })
  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />
  if (q.isLoading) return <Carregando />
  const r = q.data
  if (!r) return <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">Modo visualização: a produtividade aparece com os registros reais quando o banco estiver conectado.</p>
  const tot = r.pessoas.reduce((s, x) => ({ min: s.min + x.minutos, fat: s.fat + x.faturaveis, cap: s.cap + x.capacidade, ref: s.ref + x.refacoes, conc: s.conc + x.concluidas, prazo: s.prazo + x.no_prazo }), { min: 0, fat: 0, cap: 0, ref: 0, conc: 0, prazo: 0 })
  const g = r.gargalos
  const atrasadasTotal = Object.values(g.atrasadas_por_etapa).reduce((s, n) => s + Number(n), 0)
  return (
    <div className="space-y-5">
      <NativeSelect className="w-44" value={preset} onChange={(e) => setPreset(e.target.value as typeof preset)} aria-label="Período">
        {PRESETS.filter((x) => x.id !== 'personalizado').map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
      </NativeSelect>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Kpi rotulo="Horas registradas" valor={horas(tot.min)} detalhe={`${r.dias_uteis} dias úteis`} />
        <Kpi rotulo="Utilização da equipe" valor={utilizacao(tot.min, tot.cap) === null ? '—' : `${utilizacao(tot.min, tot.cap)}%`} detalhe={`capacidade ${horas(tot.cap)}`} />
        <Kpi rotulo="Horas faturáveis" valor={tot.min ? `${Math.round((tot.fat / tot.min) * 100)}%` : '—'} detalhe={horas(tot.fat)} />
        <Kpi rotulo="Entregas no prazo" valor={tot.conc ? `${Math.round((tot.prazo / tot.conc) * 100)}%` : '—'} detalhe={`${tot.conc} concluída(s)`} />
        <Kpi rotulo="Refações" valor={String(tot.ref)} tom={tot.ref ? 'neg' : undefined} />
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg bg-card p-4 shadow-card">
          <p className="mb-3 text-sm font-medium">Utilização por pessoa (horas ÷ capacidade)</p>
          <Barras formatar={(v) => `${v}%`} itens={r.pessoas.map((x) => {
            const pct = utilizacao(x.minutos, x.capacidade) ?? 0
            return { rotulo: nome(x.user_id), valor: pct, detalhe: `${horas(x.minutos)} · ${x.abertas} aberta(s)${x.atrasadas ? ` · ${x.atrasadas} atrasada(s)` : ''}` }
          })} />
        </section>
        <section className="space-y-3 rounded-lg bg-card p-4 shadow-card">
          <p className="flex items-center gap-2 text-sm font-medium"><AlertTriangle className="size-4 text-warning" /> Gargalos</p>
          <ul className="space-y-1.5 text-sm">
            <li>{atrasadasTotal} tarefa(s) atrasada(s){atrasadasTotal ? `: ${Object.entries(g.atrasadas_por_etapa).map(([k, v]) => `${v} em ${k.replace('_', ' ')}`).join(', ')}` : ''}</li>
            <li>{g.sem_responsavel} tarefa(s) em aberto sem responsável</li>
            {g.colunas_estouradas.map((c, i) => <li key={i} className="text-destructive">Coluna "{c.coluna}" ({c.projeto}) com {c.cartoes} cartões, limite {c.limite}</li>)}
            {r.pessoas.filter((x) => (utilizacao(x.minutos, x.capacidade) ?? 0) > 100).map((x) => <li key={x.user_id} className="text-destructive">{nome(x.user_id)} acima da capacidade</li>)}
          </ul>
          {!!g.paradas_revisao.length && (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Paradas em revisão há mais de 3 dias</p>
              <ul className="space-y-1 text-xs">{g.paradas_revisao.map((t) => <li key={t.id}>{t.titulo} · {nome(t.owner_id)} · {t.dias} dia(s)</li>)}</ul>
            </div>
          )}
        </section>
      </div>
      <section className="overflow-x-auto rounded-lg bg-card shadow-card">
        <p className="px-4 pt-4 text-sm font-medium">Esforço e lucratividade por projeto</p>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Projeto</TableHead><TableHead className="text-right">Horas no período</TableHead><TableHead className="text-right">Horas totais</TableHead><TableHead>Progresso × prazo</TableHead>
              {r.financeiro && <><TableHead className="text-right">Custo das horas</TableHead><TableHead className="text-right">Receita</TableHead><TableHead className="text-right">Margem</TableHead></>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {r.projetos.map((x) => {
              const m = margem(x)
              return (
                <TableRow key={x.project_id}>
                  <TableCell className="font-medium">{x.nome}</TableCell>
                  <TableCell className="text-right tabular-nums">{horas(x.minutos)}</TableCell>
                  <TableCell className="text-right tabular-nums">{horas(x.minutos_total)}</TableCell>
                  <TableCell className="text-xs">
                    {x.progresso}% feito{x.tempo_decorrido !== null && ` · ${x.tempo_decorrido}% do prazo`}
                    {emRisco(x) && <Badge variant="danger" className="ml-1">em risco</Badge>}
                  </TableCell>
                  {r.financeiro && (
                    <>
                      <TableCell className="text-right tabular-nums">{brl(Number(x.custo_total ?? 0))}</TableCell>
                      <TableCell className="text-right tabular-nums">{x.receita ? brl(Number(x.receita)) : <span className="text-muted-foreground">orç. {brlCurto(Number(x.orcamento ?? 0))}</span>}</TableCell>
                      <TableCell className={cn('text-right tabular-nums', m && m.resultado < 0 && 'text-destructive')}>{m?.pct === null || !m ? '—' : `${m.pct}%${m.previsto ? ' (prev.)' : ''}`}</TableCell>
                    </>
                  )}
                </TableRow>
              )
            })}
            {!r.projetos.length && <TableRow><TableCell colSpan={7} className="py-6 text-center text-sm text-muted-foreground">Nenhum projeto ativo ou com horas no período.</TableCell></TableRow>}
          </TableBody>
        </Table>
        {!r.financeiro && pode.ler && <p className="px-4 pb-3 text-[11px] text-muted-foreground">Custos e margens aparecem para administradores e financeiro.</p>}
      </section>
      <section className="rounded-lg bg-card p-4 shadow-card">
        <p className="mb-3 text-sm font-medium">Horas por cliente</p>
        <Barras formatar={(v) => horas(v)} itens={r.clientes.map((c) => ({ rotulo: c.nome, valor: c.minutos, detalhe: r.financeiro && c.receita !== null ? `custo ${brlCurto(Number(c.custo ?? 0))} · recebido ${brlCurto(Number(c.receita))}` : undefined }))} />
        {r.sem_projeto_minutos > 0 && <p className="mt-2 text-xs text-muted-foreground">+ {horas(r.sem_projeto_minutos)} em atividades internas (sem projeto).</p>}
      </section>
    </div>
  )
}

function Capacidade() {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const cap = useQuery({ queryKey: chavesTs.capacidade(org), queryFn: () => listarCapacidades(org) })
  const custos = useQuery({ queryKey: chavesTs.custos(org), queryFn: () => listarCustos(org), enabled: pode.financeiro })
  const salvarCap = useMutation({ mutationFn: (v: { u: string; m: number }) => salvarCapacidade(org, v.u, v.m), onSuccess: () => { toast.success('Capacidade salva.'); void qc.invalidateQueries({ queryKey: chavesTs.capacidade(org) }) }, onError: (e) => toast.error(mensagemErro(e)) })
  const salvarC = useMutation({ mutationFn: (v: { u: string; c: number }) => salvarCusto(org, v.u, v.c), onSuccess: () => { toast.success('Custo salvo.'); void qc.invalidateQueries({ queryKey: chavesTs.custos(org) }) }, onError: (e) => toast.error(mensagemErro(e)) })
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Capacidade = horas por semana disponíveis para trabalho (padrão 40 h). O custo por hora (salário + encargos ÷ horas) calcula o custo e a margem dos projetos e só é visto por administradores e financeiro.</p>
      <div className="overflow-x-auto rounded-lg bg-card shadow-card">
        <Table>
          <TableHeader><TableRow><TableHead>Pessoa</TableHead><TableHead>Horas por semana</TableHead>{pode.financeiro && <TableHead>Custo por hora</TableHead>}</TableRow></TableHeader>
          <TableBody>
            {ativos.map((m) => {
              const atual = cap.data?.find((c) => c.user_id === m.user_id)?.weekly_minutes ?? 2400
              const custo = custos.data?.find((c) => c.user_id === m.user_id)?.hourly_cost ?? 0
              return (
                <TableRow key={m.user_id}>
                  <TableCell className="font-medium">{m.display_name || m.email}</TableCell>
                  <TableCell>
                    <Input key={atual} type="number" min={0} max={100} step={0.5} className="w-28" defaultValue={atual / 60} disabled={!pode.administrar}
                      aria-label={`Horas por semana de ${m.display_name || m.email}`}
                      onBlur={(e) => { const h = Number(e.target.value); if (Number.isFinite(h) && h >= 0 && h <= 100 && Math.round(h * 60) !== atual) salvarCap.mutate({ u: m.user_id, m: Math.round(h * 60) }) }} />
                  </TableCell>
                  {pode.financeiro && (
                    <TableCell>
                      <CelulaCusto key={custo} atual={custo} salvando={salvarC.isPending} onSalvar={(c) => salvarC.mutate({ u: m.user_id, c })} />
                    </TableCell>
                  )}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}

function CelulaCusto({ atual, salvando, onSalvar }: { atual: number; salvando: boolean; onSalvar: (c: number) => void }) {
  const [v, setV] = useState<number | null>(atual)
  return (
    <div className="flex items-center gap-2">
      <div className="w-36"><CampoDinheiro valor={v} invalido={v === null} onChange={setV} /></div>
      {v !== null && v !== atual && <Button size="sm" variant="outline" disabled={salvando} onClick={() => onSalvar(v)}>Salvar</Button>}
    </div>
  )
}
