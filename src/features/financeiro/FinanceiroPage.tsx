import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownCircle, ArrowUpCircle, CheckCircle2, ChevronLeft, ChevronRight, Download, Landmark, Loader2, Pencil, Plus, Search } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/AuthProvider'
import { somarMes } from '@/features/operacao/regras'
import { brl, brlCurto, data, hoje } from '@/lib/format'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  chavesFin, excluirConta, listarContas, listarDoMes, listarEmAberto, RAIZ_FIN, saldos, salvarConta, sincronizarContratos,
  type Conta, type DadosConta, type Lancamento,
} from './api'
import { BaixaDialog, LancamentoDialog } from './LancamentoDialog'
import { CATEGORIAS, csvLancamentos, doMes, fluxoCaixa, porCategoria, SITUACOES, situacao, totais, TIPOS_CONTA, vencidos, type TipoLancamento } from './regras'
import { GraficoFluxo } from './GraficoFluxo'

export const nomeMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number)
  const t = new Date(Date.UTC(a, m - 1, 15)).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** Gera as cobranças de contrato que faltam ao abrir a tela (uma vez por sessão). */
export function useSincronizarContratos() {
  const { org } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['fin-sync', org], queryFn: () => sincronizarContratos(org), staleTime: Infinity, retry: false, enabled: !modoVisualizacao })
  useEffect(() => {
    if (q.data) void qc.invalidateQueries({ queryKey: RAIZ_FIN })
  }, [q.data, qc])
}

export function FinanceiroPage() {
  const { org, conta } = useAuth()
  useSincronizarContratos()
  const [params, setParams] = useSearchParams()
  const aba = params.get('aba') ?? 'lancamentos'
  const dia = hoje()
  const [mes, setMes] = useState(dia.slice(0, 7))
  const inicioMes = `${mes}-01`
  const vespera = (() => { const d = new Date(`${inicioMes}T12:00:00Z`); d.setUTCDate(0); return d.toISOString().slice(0, 10) })()

  const doMesQ = useQuery({ queryKey: chavesFin.mes(org, mes), queryFn: () => listarDoMes(org, mes) })
  const abertoQ = useQuery({ queryKey: chavesFin.emAberto(org), queryFn: () => listarEmAberto(org) })
  const contasQ = useQuery({ queryKey: chavesFin.contas(org), queryFn: () => listarContas(org) })
  const saldoAtualQ = useQuery({ queryKey: chavesFin.saldos(org, null), queryFn: () => saldos(org, null) })
  const saldoInicialQ = useQuery({ queryKey: chavesFin.saldos(org, vespera), queryFn: () => saldos(org, vespera) })

  const [novo, setNovo] = useState<TipoLancamento | null>(null)
  const [aberto, setAberto] = useState<Lancamento | null>(null)
  const [baixa, setBaixa] = useState<Lancamento | null>(null)

  const lancMes = doMes(doMesQ.data ?? [], mes)
  const t = totais(lancMes)
  const venc = vencidos(abertoQ.data ?? [], dia)
  const saldoAtual = Object.values(saldoAtualQ.data ?? {}).reduce((s, v) => s + v, 0)
  const saldoInicial = Object.values(saldoInicialQ.data ?? {}).reduce((s, v) => s + v, 0)
  const meta = conta?.org?.metaReceita ?? 0
  const nomeConta = (id: string) => contasQ.data?.find((c) => c.id === id)?.name ?? '—'

  const erro = doMesQ.error ?? abertoQ.error ?? contasQ.error
  if (erro) return <ErroCarregamento mensagem={mensagemErro(erro)} />

  return (
    <div className="space-y-4">
      <PageHeader
        titulo="Financeiro"
        descricao="Contas a receber e a pagar, baixas, fluxo de caixa e saldos."
        acoes={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setNovo('despesa')}><ArrowDownCircle /> Despesa</Button>
            <Button onClick={() => setNovo('receita')}><ArrowUpCircle /> Receita</Button>
          </div>
        }
      />

      <div className="flex items-center gap-2">
        <Button size="icon" variant="outline" aria-label="Mês anterior" onClick={() => setMes(somarMes(mes, -1))}><ChevronLeft /></Button>
        <span className="min-w-44 text-center font-display text-lg font-semibold">{nomeMes(mes)}</span>
        <Button size="icon" variant="outline" aria-label="Próximo mês" onClick={() => setMes(somarMes(mes, 1))}><ChevronRight /></Button>
        {mes !== dia.slice(0, 7) && <Button variant="ghost" size="sm" onClick={() => setMes(dia.slice(0, 7))}>Hoje</Button>}
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi rotulo="Saldo em contas (hoje)" valor={brlCurto(saldoAtual)} tom={saldoAtual < 0 ? 'neg' : undefined} />
        <Kpi rotulo="Recebido no mês" valor={brlCurto(t.recebido)} tom="pos" extra={meta > 0 ? <Meta atual={t.recebido} meta={meta} /> : undefined} />
        <Kpi rotulo="Pago no mês" valor={brlCurto(t.pago)} tom="neg" />
        <Kpi rotulo="A receber no mês" valor={brlCurto(t.aReceber)} />
        <Kpi rotulo="A pagar no mês" valor={brlCurto(t.aPagar)} />
        <Kpi rotulo={`Vencidos (${venc.quantidade})`} valor={brlCurto(venc.receber)} tom={venc.quantidade ? 'neg' : undefined} extra={venc.pagar > 0 && <span className="text-[11px] text-muted-foreground">e {brlCurto(venc.pagar)} a pagar</span>} />
      </div>

      <Tabs value={aba} onValueChange={(v) => setParams({ aba: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="lancamentos">Lançamentos</TabsTrigger>
          <TabsTrigger value="fluxo">Fluxo de caixa</TabsTrigger>
          <TabsTrigger value="contas">Contas</TabsTrigger>
        </TabsList>
        <TabsContent value="lancamentos" className="mt-4">
          <AbaLancamentos
            mes={mes}
            doMes={lancMes}
            emAberto={abertoQ.data ?? []}
            carregando={doMesQ.isLoading}
            nomeConta={nomeConta}
            onAbrir={setAberto}
            onBaixa={setBaixa}
            onNovo={setNovo}
          />
        </TabsContent>
        <TabsContent value="fluxo" className="mt-4">
          <AbaFluxo mes={mes} lancamentos={lancMes} saldoInicial={saldoInicial} carregando={doMesQ.isLoading || saldoInicialQ.isLoading} />
        </TabsContent>
        <TabsContent value="contas" className="mt-4">
          <AbaContas contas={contasQ.data ?? []} saldos={saldoAtualQ.data ?? {}} carregando={contasQ.isLoading} />
        </TabsContent>
      </Tabs>

      {novo && <LancamentoDialog tipoInicial={novo} onFechar={() => setNovo(null)} />}
      {aberto && <LancamentoDialog key={aberto.id} lancamento={aberto} onFechar={() => setAberto(null)} />}
      {baixa && <BaixaDialog lancamento={baixa} onFechar={() => setBaixa(null)} />}
    </div>
  )
}

function Kpi({ rotulo, valor, tom, extra }: { rotulo: string; valor: string; tom?: 'pos' | 'neg'; extra?: React.ReactNode }) {
  return (
    <div className="rounded-lg bg-card p-4 shadow-card">
      <div className="text-xs text-muted-foreground">{rotulo}</div>
      <div className={cn('mt-1 font-display text-xl font-bold', tom === 'pos' && 'text-success', tom === 'neg' && 'text-destructive')}>{valor}</div>
      {extra && <div className="mt-1">{extra}</div>}
    </div>
  )
}

function Meta({ atual, meta }: { atual: number; meta: number }) {
  const pct = Math.min(100, Math.round((atual / meta) * 100))
  return (
    <div title={`Meta de receita: ${brl(meta)}`}>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-success" style={{ width: `${pct}%` }} /></div>
      <span className="text-[11px] text-muted-foreground">{pct}% da meta de {brlCurto(meta)}</span>
    </div>
  )
}

/* ------------------------------------------------------------------ Lançamentos */

function AbaLancamentos({ mes, doMes: lancs, emAberto, carregando, nomeConta, onAbrir, onBaixa, onNovo }: {
  mes: string
  doMes: Lancamento[]
  emAberto: Lancamento[]
  carregando: boolean
  nomeConta: (id: string) => string
  onAbrir: (l: Lancamento) => void
  onBaixa: (l: Lancamento) => void
  onNovo: (k: TipoLancamento) => void
}) {
  const dia = hoje()
  const [busca, setBusca] = useState('')
  const [tipo, setTipo] = useState('')
  const [sit, setSit] = useState('')
  const [cat, setCat] = useState('')
  const [anteriores, setAnteriores] = useState(true)

  const todos = useMemo(() => {
    // vencidos de meses anteriores ainda em aberto continuam aparecendo (não somem do radar)
    const extras = anteriores ? emAberto.filter((l) => l.due_date < `${mes}-01` && !lancs.some((x) => x.id === l.id)) : []
    return [...extras, ...lancs].sort((a, b) => (a.paid_date ?? a.due_date).localeCompare(b.paid_date ?? b.due_date))
  }, [lancs, emAberto, anteriores, mes])
  const filtrados = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return todos.filter(
      (l) =>
        (!tipo || l.kind === tipo) &&
        (!sit || situacao(l, dia) === sit) &&
        (!cat || l.category === cat) &&
        (!t || `${l.description} ${l.party} ${l.category} ${l.notes}`.toLowerCase().includes(t)),
    )
  }, [todos, busca, tipo, sit, cat, dia])

  const exportar = () => {
    const blob = new Blob([csvLancamentos(filtrados, dia, nomeConta)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `financeiro-${mes}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const soma = totais(filtrados)

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar descrição, cliente, fornecedor…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <NativeSelect className="w-36" value={tipo} onChange={(e) => setTipo(e.target.value)} aria-label="Tipo">
          <option value="">Receitas e despesas</option>
          <option value="receita">Receitas</option>
          <option value="despesa">Despesas</option>
        </NativeSelect>
        <NativeSelect className="w-36" value={sit} onChange={(e) => setSit(e.target.value)} aria-label="Situação">
          <option value="">Todas as situações</option>
          {Object.entries(SITUACOES).map(([id, s]) => <option key={id} value={id}>{s.nome}</option>)}
        </NativeSelect>
        <NativeSelect className="w-48" value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Categoria">
          <option value="">Todas as categorias</option>
          {[...new Set([...CATEGORIAS.receita, ...CATEGORIAS.despesa])].map((c) => <option key={c}>{c}</option>)}
        </NativeSelect>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={anteriores} onCheckedChange={(v) => setAnteriores(!!v)} /> Vencidos de meses anteriores
        </label>
        <Button variant="outline" size="sm" className="ml-auto" disabled={!filtrados.length} onClick={exportar}><Download /> Exportar CSV</Button>
      </div>

      {carregando ? (
        <Carregando />
      ) : !filtrados.length ? (
        <div className="rounded-lg bg-card shadow-card">
          <Vazio
            titulo={todos.length ? 'Nenhum lançamento encontrado' : 'Nenhum lançamento neste mês'}
            descricao={todos.length ? 'Ajuste os filtros.' : 'Lance receitas e despesas, ou cadastre contratos para gerar as cobranças automaticamente.'}
            acao={!todos.length && <Button onClick={() => onNovo('receita')}><Plus /> Novo lançamento</Button>}
          />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-28">Data</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead className="hidden md:table-cell">Categoria</TableHead>
                <TableHead className="hidden lg:table-cell">Conta</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead className="w-28">Situação</TableHead>
                <TableHead className="w-28" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtrados.map((l) => {
                const s = situacao(l, dia)
                const v = l.paid_date ? l.paid_amount ?? l.amount : l.amount
                return (
                  <TableRow key={l.id} className="cursor-pointer" onClick={() => onAbrir(l)}>
                    <TableCell className="text-xs">
                      {data(l.paid_date ?? l.due_date)}
                      {l.paid_date && l.paid_date !== l.due_date && <div className="text-[11px] text-muted-foreground">venc. {data(l.due_date)}</div>}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1.5">
                        {l.kind === 'receita' ? <ArrowUpCircle className="size-3.5 shrink-0 text-success" /> : <ArrowDownCircle className="size-3.5 shrink-0 text-destructive" />}
                        <span className="font-medium">{l.description}</span>
                        {l.contract_id && <Badge variant="info" className="text-[10px]">Contrato</Badge>}
                        {l.asaas_payment_id && <Badge variant="default" className="text-[10px]">Asaas</Badge>}
                      </div>
                      {l.party && <div className="pl-5 text-xs text-muted-foreground">{l.party}</div>}
                    </TableCell>
                    <TableCell className="hidden text-xs text-muted-foreground md:table-cell">{l.category}</TableCell>
                    <TableCell className="hidden text-xs text-muted-foreground lg:table-cell">{nomeConta(l.account_id)}</TableCell>
                    <TableCell className={cn('whitespace-nowrap text-right font-medium tabular-nums', l.kind === 'receita' ? 'text-success' : 'text-destructive')}>
                      {l.kind === 'despesa' && '− '}{brl(v)}
                    </TableCell>
                    <TableCell><Badge variant={SITUACOES[s].variante}>{SITUACOES[s].nome}</Badge></TableCell>
                    <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                      {!l.paid_date && (
                        <Button size="sm" variant="outline" onClick={() => onBaixa(l)}><CheckCircle2 /> {l.kind === 'receita' ? 'Receber' : 'Pagar'}</Button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 border-t p-3 text-sm">
            <span>Entradas: <b className="text-success">{brl(soma.recebido + soma.aReceber)}</b></span>
            <span>Saídas: <b className="text-destructive">{brl(soma.pago + soma.aPagar)}</b></span>
            <span>Resultado: <b>{brl(soma.previsto)}</b></span>
          </div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ Fluxo de caixa */

function AbaFluxo({ mes, lancamentos, saldoInicial, carregando }: { mes: string; lancamentos: Lancamento[]; saldoInicial: number; carregando: boolean }) {
  const fluxo = useMemo(() => fluxoCaixa(lancamentos, mes, saldoInicial), [lancamentos, mes, saldoInicial])
  if (carregando) return <Carregando />
  const t = totais(lancamentos)
  const fim = fluxo.at(-1)
  const comMovimento = fluxo.filter((d) => d.entradas || d.saidas)
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi rotulo="Saldo no início do mês" valor={brlCurto(saldoInicial)} />
        <Kpi rotulo="Resultado realizado" valor={brlCurto(t.resultado)} tom={t.resultado < 0 ? 'neg' : 'pos'} />
        <Kpi rotulo="Resultado previsto" valor={brlCurto(t.previsto)} tom={t.previsto < 0 ? 'neg' : 'pos'} />
        <Kpi rotulo="Saldo previsto no fim do mês" valor={brlCurto(fim?.previsto ?? saldoInicial)} tom={(fim?.previsto ?? 0) < 0 ? 'neg' : undefined} />
      </div>
      <GraficoFluxo fluxo={fluxo} />
      <div className="grid gap-4 lg:grid-cols-2">
        <Categorias titulo="Receitas por categoria" itens={porCategoria(lancamentos, 'receita')} />
        <Categorias titulo="Despesas por categoria" itens={porCategoria(lancamentos, 'despesa')} />
      </div>
      <details className="rounded-lg bg-card p-4 shadow-card">
        <summary className="cursor-pointer text-sm font-medium">Tabela dia a dia ({comMovimento.length} dias com movimento)</summary>
        <Table className="mt-2">
          <TableHeader>
            <TableRow>
              <TableHead>Dia</TableHead>
              <TableHead className="text-right">Entradas</TableHead>
              <TableHead className="text-right">Saídas</TableHead>
              <TableHead className="text-right">Saldo realizado</TableHead>
              <TableHead className="text-right">Saldo previsto</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {comMovimento.map((d) => (
              <TableRow key={d.dia}>
                <TableCell>{data(d.dia)}</TableCell>
                <TableCell className="text-right tabular-nums">{brl(d.entradas)}</TableCell>
                <TableCell className="text-right tabular-nums">{brl(d.saidas)}</TableCell>
                <TableCell className="text-right tabular-nums">{brl(d.realizado)}</TableCell>
                <TableCell className="text-right tabular-nums">{brl(d.previsto)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </details>
    </div>
  )
}

function Categorias({ titulo, itens }: { titulo: string; itens: { categoria: string; valor: number }[] }) {
  const max = Math.max(1, ...itens.map((i) => i.valor))
  return (
    <div className="rounded-lg bg-card p-4 shadow-card">
      <p className="mb-3 text-sm font-medium">{titulo}</p>
      {!itens.length ? (
        <p className="py-4 text-center text-sm text-muted-foreground">Nada neste mês.</p>
      ) : (
        <ul className="space-y-2">
          {itens.map((i) => (
            <li key={i.categoria} className="text-sm">
              <div className="flex justify-between gap-2"><span className="truncate">{i.categoria}</span><span className="tabular-nums text-muted-foreground">{brl(i.valor)}</span></div>
              <div className="mt-1 h-1.5 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${(i.valor / max) * 100}%` }} /></div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ Contas */

function AbaContas({ contas, saldos: saldoPor, carregando }: { contas: Conta[]; saldos: Record<string, number>; carregando: boolean }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const [editando, setEditando] = useState<Conta | 'nova' | null>(null)
  const excluir = useMutation({
    mutationFn: (id: string) => excluirConta(id),
    onSuccess: () => { toast.success('Conta excluída.'); void qc.invalidateQueries({ queryKey: RAIZ_FIN }) },
    onError: (e) => toast.error(/foreign key|violates/i.test(String((e as Error).message)) ? 'A conta tem lançamentos ou contratos. Desative-a em vez de excluir.' : mensagemErro(e)),
  })
  if (carregando) return <Carregando />
  const tipo = (k: string) => TIPOS_CONTA.find((t) => t.id === k)?.nome ?? k
  return (
    <div className="space-y-3">
      <div className="flex justify-end"><Button variant="outline" onClick={() => setEditando('nova')}><Plus /> Nova conta</Button></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {contas.map((c) => {
          const saldo = saldoPor[c.id] ?? c.opening_balance
          return (
            <div key={c.id} className={cn('rounded-lg border bg-card p-4 shadow-card', !c.active && 'opacity-60')}>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="flex items-center gap-2 font-medium"><Landmark className="size-4 text-primary" /> {c.name}</p>
                  <p className="text-xs text-muted-foreground">{tipo(c.kind)} · saldo inicial {brl(c.opening_balance)}</p>
                </div>
                {!c.active && <Badge variant="neutral">Desativada</Badge>}
              </div>
              <p className={cn('mt-3 font-display text-2xl font-bold', saldo < 0 && 'text-destructive')}>{brl(saldo)}</p>
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditando(c)}><Pencil /> Editar</Button>
                <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={excluir.isPending} onClick={() => window.confirm(`Excluir a conta "${c.name}"?`) && excluir.mutate(c.id)}>Excluir</Button>
              </div>
            </div>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">O saldo é o saldo inicial mais tudo o que foi recebido, menos tudo o que foi pago nesta conta.</p>
      {editando && <ContaDialog conta={editando === 'nova' ? undefined : editando} org={org} onFechar={() => setEditando(null)} />}
    </div>
  )
}

function ContaDialog({ conta, org, onFechar }: { conta?: Conta; org: string; onFechar: () => void }) {
  const qc = useQueryClient()
  const [f, setF] = useState<DadosConta>(conta ? { name: conta.name, kind: conta.kind, opening_balance: conta.opening_balance, active: conta.active } : { name: '', kind: 'corrente', opening_balance: 0, active: true })
  const [negativo, setNegativo] = useState((conta?.opening_balance ?? 0) < 0)
  const [ok, setOk] = useState(true)
  const salvar = useMutation({
    mutationFn: () => salvarConta(org, { ...f, opening_balance: Math.abs(f.opening_balance) * (negativo ? -1 : 1) }, conta?.id),
    onSuccess: () => { toast.success('Conta salva.'); void qc.invalidateQueries({ queryKey: RAIZ_FIN }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{conta ? 'Editar conta' : 'Nova conta'}</DialogTitle></DialogHeader>
        <form
          id="form-conta"
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!f.name.trim()) return toast.error('Informe o nome da conta.')
            if (!ok) return toast.error('Saldo inicial inválido.')
            salvar.mutate()
          }}
        >
          <Field label="Nome" htmlFor="c-nome" obrigatorio><Input id="c-nome" maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Banco Inter" /></Field>
          <Field label="Tipo" htmlFor="c-tipo">
            <NativeSelect id="c-tipo" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as DadosConta['kind'] })}>
              {TIPOS_CONTA.map((t) => <option key={t.id} value={t.id}>{t.nome}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Saldo inicial" htmlFor="c-saldo" ajuda="O saldo da conta antes do primeiro lançamento no sistema.">
            <CampoDinheiro id="c-saldo" valor={Math.abs(f.opening_balance)} onChange={(c) => { setOk(c !== null); if (c !== null) setF({ ...f, opening_balance: c }) }} />
          </Field>
          <label className="flex items-center gap-2 text-sm"><Checkbox checked={negativo} onCheckedChange={(v) => setNegativo(!!v)} /> Saldo inicial negativo</label>
          {conta && <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.active} onCheckedChange={(v) => setF({ ...f, active: !!v })} /> Conta ativa (desativada não recebe novos lançamentos)</label>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-conta" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
