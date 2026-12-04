import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, FileSignature, History, Loader2, Pencil, Plus, Search, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, SheetContent } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { brl, brlCurto, data, dataHora, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  cancelarContrato, chavesFin, cobrancasDoContrato, historico, listarContas, listarContratos, listarEmAberto, RAIZ_FIN, salvarContrato,
  type Contrato, type DadosContrato, type Lancamento,
} from './api'
import { useSincronizarContratos } from './FinanceiroPage'
import { BaixaDialog, LancamentoDialog } from './LancamentoDialog'
import { AssinaturasContrato } from '@/features/integracoes/Assinaturas'
import { CATEGORIAS, cobrancasPrevistas, receitaRecorrente, SITUACOES, SITUACOES_CONTRATO, situacao, situacaoContrato, type SituacaoContrato } from './regras'

const PLACEHOLDER_CLAUSULAS = ['1. OBJETO — ...', '2. PRAZO — ...', '3. VALOR E PAGAMENTO — ...'].join('\n')

export function ContratosPage() {
  const { org } = useAuth()
  useSincronizarContratos()
  const q = useQuery({ queryKey: chavesFin.contratos(org), queryFn: () => listarContratos(org) })
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const abertoQ = useQuery({ queryKey: chavesFin.emAberto(org), queryFn: () => listarEmAberto(org) })
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState<'vigentes' | 'todos' | SituacaoContrato>('vigentes')
  const [editando, setEditando] = useState<Contrato | 'novo' | null>(null)
  const [abertoId, setAbertoId] = useState<string | null>(null)
  const dia = hoje()
  const nomeCliente = (id: string) => clientes.data?.find((c) => c.id === id)?.company ?? 'Cliente'

  const contratos = q.data ?? []
  const emAbertoDe = (id: string) => (abertoQ.data ?? []).filter((l) => l.contract_id === id)
  const filtrados = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return contratos.filter((c) => {
      const s = situacaoContrato(c, dia)
      return (
        (filtro === 'todos' || (filtro === 'vigentes' ? s === 'ativo' || s === 'agendado' : s === filtro)) &&
        (!t || `${c.title} ${nomeCliente(c.client_id)}`.toLowerCase().includes(t))
      )
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contratos, busca, filtro, dia, clientes.data])

  const mrr = receitaRecorrente(contratos, dia)
  const mensaisAtivos = contratos.filter((c) => c.kind === 'mensal' && situacaoContrato(c, dia) === 'ativo')
  const abertos = (abertoQ.data ?? []).filter((l) => l.contract_id)
  const vencidas = abertos.filter((l) => l.due_date < dia)
  const aberto = contratos.find((c) => c.id === abertoId) ?? null

  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />

  return (
    <div className="space-y-4">
      <PageHeader titulo="Contratos" descricao="Contratos mensais e pontuais. As cobranças entram sozinhas no financeiro, sem duplicar." acoes={<Button onClick={() => setEditando('novo')}><Plus /> Novo contrato</Button>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Receita recorrente (mês)', brlCurto(mrr), ''],
          ['Contratos mensais ativos', String(mensaisAtivos.length), mensaisAtivos.length ? `ticket médio ${brlCurto(Math.round(mensaisAtivos.reduce((s, c) => s + c.amount, 0) / mensaisAtivos.length))}` : ''],
          ['Cobranças em aberto', brlCurto(abertos.reduce((s, l) => s + l.amount, 0)), `${abertos.length} cobrança(s)`],
          ['Cobranças vencidas', brlCurto(vencidas.reduce((s, l) => s + l.amount, 0)), `${vencidas.length} cobrança(s)`],
        ].map(([r, v, x], i) => (
          <div key={r} className="rounded-lg bg-card p-4 shadow-card">
            <div className="text-xs text-muted-foreground">{r}</div>
            <div className={cn('mt-1 font-display text-xl font-bold', i === 3 && vencidas.length > 0 && 'text-destructive')}>{v}</div>
            {x && <div className="text-[11px] text-muted-foreground">{x}</div>}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar contrato ou cliente…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <NativeSelect className="w-44" value={filtro} onChange={(e) => setFiltro(e.target.value as typeof filtro)} aria-label="Situação">
          <option value="vigentes">Vigentes</option>
          <option value="todos">Todos</option>
          {Object.entries(SITUACOES_CONTRATO).map(([id, s]) => <option key={id} value={id}>{s.nome}</option>)}
        </NativeSelect>
      </div>

      {q.isLoading ? (
        <Carregando />
      ) : !filtrados.length ? (
        <div className="rounded-lg bg-card shadow-card">
          <Vazio
            titulo={contratos.length ? 'Nenhum contrato encontrado' : 'Nenhum contrato cadastrado'}
            descricao={contratos.length ? 'Ajuste os filtros.' : 'Cadastre os contratos dos clientes: as cobranças mensais passam a ser lançadas automaticamente.'}
            acao={!contratos.length && <Button onClick={() => setEditando('novo')}><Plus /> Novo contrato</Button>}
          />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filtrados.map((c) => {
            const s = SITUACOES_CONTRATO[situacaoContrato(c, dia)]
            const pend = emAbertoDe(c.id)
            const proxima = pend.find((l) => l.due_date >= dia) ?? null
            const atrasadas = pend.filter((l) => l.due_date < dia).length
            return (
              <button key={c.id} onClick={() => setAbertoId(c.id)} className="flex flex-col gap-3 rounded-lg border bg-card p-4 text-left shadow-card transition hover:border-primary">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{c.title}</p>
                    <p className="truncate text-xs text-muted-foreground">{nomeCliente(c.client_id)}</p>
                  </div>
                  <Badge variant={s.variante}>{s.nome}</Badge>
                </div>
                <p className="font-display text-xl font-bold">
                  {brl(c.amount)} <span className="text-xs font-normal text-muted-foreground">{c.kind === 'mensal' ? '/ mês' : 'pontual'}</span>
                </p>
                <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-muted-foreground">
                  <span>{c.kind === 'mensal' ? `Desde ${data(c.start_date)}${c.end_date ? ` até ${data(c.end_date)}` : ''}` : `Vence ${data(c.start_date)}`}</span>
                  {atrasadas > 0 ? (
                    <span className="flex items-center gap-1 font-medium text-destructive"><AlertTriangle className="size-3" /> {atrasadas} vencida(s)</span>
                  ) : proxima ? (
                    <span>Próxima: {data(proxima.due_date)}</span>
                  ) : null}
                </div>
              </button>
            )
          })}
        </div>
      )}

      <Dialog open={!!aberto} onOpenChange={(v) => !v && setAbertoId(null)}>
        <SheetContent side="right" className="w-full max-w-lg overflow-y-auto p-5">
          {aberto && <PainelContrato contrato={aberto} nomeCliente={nomeCliente(aberto.client_id)} onEditar={() => { setEditando(aberto); setAbertoId(null) }} />}
        </SheetContent>
      </Dialog>
      {editando && <ContratoDialog contrato={editando === 'novo' ? undefined : editando} onFechar={() => setEditando(null)} />}
    </div>
  )
}

function PainelContrato({ contrato, nomeCliente, onEditar }: { contrato: Contrato; nomeCliente: string; onEditar: () => void }) {
  const { org } = useAuth()
  const cobr = useQuery({ queryKey: chavesFin.cobrancas(contrato.id), queryFn: () => cobrancasDoContrato(contrato.id) })
  const hist = useQuery({ queryKey: chavesFin.historico(contrato.id), queryFn: () => historico(contrato.id) })
  const contas = useQuery({ queryKey: chavesFin.contas(org), queryFn: () => listarContas(org) })
  const [cancelando, setCancelando] = useState(false)
  const [baixa, setBaixa] = useState<Lancamento | null>(null)
  const [lanc, setLanc] = useState<Lancamento | null>(null)
  const dia = hoje()
  const sc = situacaoContrato(contrato, dia)
  const s = SITUACOES_CONTRATO[sc]
  const lista = cobr.data ?? []
  const recebido = lista.filter((l) => l.paid_date).reduce((x, l) => x + (l.paid_amount ?? l.amount), 0)
  const emAberto = lista.filter((l) => !l.paid_date).reduce((x, l) => x + l.amount, 0)
  return (
    <div className="space-y-5">
      <div className="pr-8">
        <DialogTitle className="font-display text-xl font-bold">{contrato.title}</DialogTitle>
        <DialogDescription>{nomeCliente}</DialogDescription>
      </div>
      <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
        <div><dt className="text-[11px] text-muted-foreground">Situação</dt><dd><Badge variant={s.variante}>{s.nome}</Badge></dd></div>
        <div><dt className="text-[11px] text-muted-foreground">Valor</dt><dd>{brl(contrato.amount)} {contrato.kind === 'mensal' ? '/ mês' : '(pontual)'}</dd></div>
        <div><dt className="text-[11px] text-muted-foreground">{contrato.kind === 'mensal' ? '1º vencimento' : 'Vencimento'}</dt><dd>{data(contrato.start_date)}</dd></div>
        {contrato.kind === 'mensal' && <div><dt className="text-[11px] text-muted-foreground">Término</dt><dd>{contrato.end_date ? data(contrato.end_date) : 'Indeterminado'}</dd></div>}
        <div><dt className="text-[11px] text-muted-foreground">Conta</dt><dd>{contas.data?.find((c) => c.id === contrato.account_id)?.name ?? '—'}</dd></div>
        <div><dt className="text-[11px] text-muted-foreground">Categoria</dt><dd>{contrato.category}</dd></div>
        <div><dt className="text-[11px] text-muted-foreground">Recebido</dt><dd className="text-success">{brl(recebido)}</dd></div>
        <div><dt className="text-[11px] text-muted-foreground">Em aberto</dt><dd>{brl(emAberto)}</dd></div>
      </dl>
      {contrato.cancel_reason && (
        <p className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm"><b>Cancelado:</b> {contrato.cancel_reason}</p>
      )}
      {contrato.notes && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{contrato.notes}</p>}
      {!contrato.cancelled_at && (
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={onEditar}><Pencil /> Editar</Button>
          <Button variant="outline" className="flex-1 text-destructive hover:text-destructive" onClick={() => setCancelando(true)}><XCircle /> Cancelar contrato</Button>
        </div>
      )}

      {!contrato.cancelled_at || contrato.signed_at ? <AssinaturasContrato contrato={contrato} /> : null}

      <div>
        <p className="mb-2 text-sm font-medium">Cobranças</p>
        {cobr.isLoading ? <Carregando /> : !lista.length ? <p className="py-3 text-center text-sm text-muted-foreground">Nenhuma cobrança gerada ainda.</p> : (
          <ul className="space-y-1.5">
            {lista.map((l) => {
              const st = SITUACOES[situacao(l, dia)]
              return (
                <li key={l.id} className="flex items-center gap-2 rounded-md border bg-card p-2.5 text-sm">
                  <button className="min-w-0 flex-1 text-left" onClick={() => setLanc(l)}>
                    <span className="block truncate">{data(l.due_date)} · {brl(l.paid_date ? l.paid_amount ?? l.amount : l.amount)}</span>
                    {l.paid_date && <span className="text-[11px] text-muted-foreground">recebido em {data(l.paid_date)}</span>}
                  </button>
                  <Badge variant={st.variante}>{st.nome}</Badge>
                  {!l.paid_date && <Button size="sm" variant="outline" onClick={() => setBaixa(l)}><CheckCircle2 /> Receber</Button>}
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {!!hist.data?.length && (
        <details className="rounded-md border p-3 text-sm">
          <summary className="flex cursor-pointer items-center gap-2 font-medium"><History className="size-4" /> Histórico do contrato</summary>
          <ul className="mt-2 space-y-1.5">
            {hist.data.map((h) => <li key={h.id} className="text-xs"><span className="text-muted-foreground">{dataHora(h.created_at)} · {h.actor_name}:</span> {h.text}</li>)}
          </ul>
        </details>
      )}
      {cancelando && <CancelarDialog contrato={contrato} onFechar={() => setCancelando(false)} />}
      {baixa && <BaixaDialog lancamento={baixa} onFechar={() => setBaixa(null)} />}
      {lanc && <LancamentoDialog key={lanc.id} lancamento={lanc} onFechar={() => setLanc(null)} />}
    </div>
  )
}

function CancelarDialog({ contrato, onFechar }: { contrato: Contrato; onFechar: () => void }) {
  const qc = useQueryClient()
  const [motivo, setMotivo] = useState('')
  const [vencidas, setVencidas] = useState(false)
  const SUGESTOES = ['Cliente encerrou o serviço', 'Inadimplência', 'Troca de plano (novo contrato)', 'Lançado por engano']
  const cancelar = useMutation({
    mutationFn: () => cancelarContrato(contrato.id, motivo.trim(), vencidas),
    onSuccess: (n) => {
      toast.success(`Contrato cancelado${n ? ` · ${n} cobrança(s) em aberto removida(s)` : ''}.`)
      void qc.invalidateQueries({ queryKey: RAIZ_FIN })
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Cancelar contrato</DialogTitle>
          <DialogDescription>As cobranças em aberto que ainda vão vencer são removidas. As já recebidas ficam no histórico. Não dá para desfazer.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {SUGESTOES.map((s) => <button key={s} type="button" onClick={() => setMotivo(s)} className="rounded-full border px-2.5 py-1 text-xs hover:border-primary">{s}</button>)}
          </div>
          <Field label="Motivo" htmlFor="cc-motivo" obrigatorio>
            <Textarea id="cc-motivo" maxLength={500} rows={3} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-sm">
            <Checkbox className="mt-0.5" checked={vencidas} onCheckedChange={(v) => setVencidas(!!v)} />
            <span>Remover também as cobranças <b>vencidas</b> em aberto <span className="block text-xs text-muted-foreground">Use só se o cliente não deve esses valores (ex.: contrato lançado por engano).</span></span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Voltar</Button>
          <Button variant="destructive" disabled={motivo.trim().length < 3 || cancelar.isPending} onClick={() => cancelar.mutate()}>{cancelar.isPending && <Loader2 className="animate-spin" />} Cancelar contrato</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ContratoDialog({ contrato, onFechar }: { contrato?: Contrato; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const contas = useQuery({ queryKey: chavesFin.contas(org), queryFn: () => listarContas(org) })
  const [f, setF] = useState<DadosContrato>(
    contrato
      ? { client_id: contrato.client_id, title: contrato.title, kind: contrato.kind, amount: contrato.amount, start_date: contrato.start_date, end_date: contrato.end_date, account_id: contrato.account_id, category: contrato.category, notes: contrato.notes, terms: contrato.terms ?? '' }
      : { client_id: '', title: '', kind: 'mensal', amount: 0, start_date: hoje(), end_date: null, account_id: '', category: CATEGORIAS.receita[0], notes: '', terms: '' },
  )
  const [valorOk, setValorOk] = useState(true)
  const dia = hoje()
  const contaPadrao = contas.data?.find((c) => c.active)?.id ?? ''
  const previstas = !contrato && f.start_date ? cobrancasPrevistas(f, dia) : []
  const retroativas = previstas.filter((d) => d < dia).length
  const salvar = useMutation({
    mutationFn: () => salvarContrato(org, { ...f, title: f.title.trim(), account_id: f.account_id || contaPadrao, end_date: f.kind === 'mensal' ? f.end_date : null }, contrato?.id),
    onSuccess: () => {
      toast.success(contrato ? 'Contrato atualizado.' : `Contrato criado${previstas.length ? ` · ${previstas.length} cobrança(s) lançada(s) no financeiro` : ''}.`)
      void qc.invalidateQueries({ queryKey: RAIZ_FIN })
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><FileSignature className="size-5 text-primary" /> {contrato ? 'Editar contrato' : 'Novo contrato'}</DialogTitle>
          {contrato && <DialogDescription>Cliente, tipo e 1º vencimento não mudam. Para trocar, cancele e crie um novo contrato.</DialogDescription>}
        </DialogHeader>
        <form
          id="form-contrato"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!f.client_id) return toast.error('Escolha o cliente.')
            if (!f.title.trim()) return toast.error('Informe o serviço contratado.')
            if (!valorOk || f.amount <= 0) return toast.error('Informe um valor maior que zero.')
            if (!f.start_date) return toast.error('Informe o 1º vencimento.')
            if (f.kind === 'mensal' && f.end_date && f.end_date < f.start_date) return toast.error('O término não pode ser antes do 1º vencimento.')
            salvar.mutate()
          }}
        >
          <Field label="Cliente" htmlFor="ct-cli" obrigatorio>
            <NativeSelect
              id="ct-cli"
              disabled={!!contrato}
              value={f.client_id}
              onChange={(e) => {
                const c = clientes.data?.find((x) => x.id === e.target.value)
                setF({ ...f, client_id: e.target.value, amount: !f.amount && c?.monthly_fee ? c.monthly_fee : f.amount, title: f.title || c?.service || '' })
              }}
            >
              <option value="">Escolha…</option>
              {clientes.data?.filter((c) => c.active || c.id === f.client_id).map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Tipo" htmlFor="ct-tipo">
            <NativeSelect id="ct-tipo" disabled={!!contrato} value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as DadosContrato['kind'] })}>
              <option value="mensal">Mensal (recorrente)</option>
              <option value="pontual">Pontual (cobrança única)</option>
            </NativeSelect>
          </Field>
          <Field label="Serviço contratado" htmlFor="ct-tit" className="sm:col-span-2" obrigatorio>
            <Input id="ct-tit" maxLength={180} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Gestão de tráfego + social media" />
          </Field>
          <Field label={f.kind === 'mensal' ? 'Valor mensal' : 'Valor'} htmlFor="ct-valor" obrigatorio ajuda={contrato && f.amount !== contrato.amount ? 'Ajusta as cobranças em aberto que ainda vão vencer.' : undefined}>
            <CampoDinheiro id="ct-valor" valor={f.amount} invalido={!valorOk} onChange={(c) => { setValorOk(c !== null); if (c !== null) setF({ ...f, amount: c }) }} />
          </Field>
          <Field label={f.kind === 'mensal' ? '1º vencimento' : 'Vencimento'} htmlFor="ct-ini" obrigatorio ajuda={f.kind === 'mensal' ? 'Os próximos vencem no mesmo dia de cada mês.' : undefined}>
            <Input id="ct-ini" type="date" disabled={!!contrato} value={f.start_date} onChange={(e) => setF({ ...f, start_date: e.target.value })} />
          </Field>
          {f.kind === 'mensal' && (
            <Field label="Término" htmlFor="ct-fim" ajuda="Deixe em branco para prazo indeterminado.">
              <Input id="ct-fim" type="date" min={f.start_date} value={f.end_date ?? ''} onChange={(e) => setF({ ...f, end_date: e.target.value || null })} />
            </Field>
          )}
          <Field label="Conta de recebimento" htmlFor="ct-conta">
            <NativeSelect id="ct-conta" value={f.account_id || contaPadrao} onChange={(e) => setF({ ...f, account_id: e.target.value })}>
              {contas.data?.filter((c) => c.active || c.id === f.account_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Categoria" htmlFor="ct-cat">
            <NativeSelect id="ct-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {[...new Set([...CATEGORIAS.receita, f.category])].map((c) => <option key={c}>{c}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Observações" htmlFor="ct-obs" className="sm:col-span-2">
            <Textarea id="ct-obs" maxLength={2000} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </Field>
          <Field label="Cláusulas do contrato" htmlFor="ct-termos" className="sm:col-span-2" ajuda="Texto que o cliente lê e assina eletronicamente. Fica travado depois do envio para assinatura.">
            <Textarea id="ct-termos" maxLength={50000} rows={8} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} placeholder={PLACEHOLDER_CLAUSULAS} />
          </Field>
          {!contrato && previstas.length > 0 && (
            <div className={cn('rounded-md border p-3 text-sm sm:col-span-2', retroativas > 1 ? 'border-warning/40 bg-warning/5' : 'bg-muted/40')}>
              {f.kind === 'pontual'
                ? `Será lançada 1 cobrança de ${brl(f.amount)} com vencimento em ${data(previstas[0])}.`
                : `Serão lançadas ${previstas.length} cobrança(s) agora (até ${data(previstas.at(-1)!)}); as próximas entram automaticamente todo mês.`}
              {retroativas > 0 && <span className="mt-1 flex items-center gap-1 text-xs"><AlertTriangle className="size-3.5 text-warning" /> {retroativas} já vencida(s): confira se o cliente deve esses meses.</span>}
            </div>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-contrato" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
