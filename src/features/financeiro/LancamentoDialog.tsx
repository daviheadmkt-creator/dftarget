import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDownCircle, ArrowUpCircle, CheckCircle2, History, Loader2, RotateCcw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { CobrancaAsaas } from '@/features/integracoes/CobrancaAsaas'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { chavesOp, listarProjetos } from '@/features/operacao/api'
import { brl, data, dataHora, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import {
  atualizarLancamento, chavesFin, criarLancamento, darBaixa, estornarBaixa, excluirLancamento, historico, listarContas, RAIZ_FIN,
  type DadosLancamento, type Lancamento,
} from './api'
import { CATEGORIAS, SITUACOES, situacao, type TipoLancamento } from './regras'

const useInvalidarFin = () => {
  const qc = useQueryClient()
  return () => void qc.invalidateQueries({ queryKey: RAIZ_FIN })
}

export function LancamentoDialog({ lancamento, tipoInicial = 'receita', onFechar }: { lancamento?: Lancamento; tipoInicial?: TipoLancamento; onFechar: () => void }) {
  const { org } = useAuth()
  const invalidar = useInvalidarFin()
  const contas = useQuery({ queryKey: chavesFin.contas(org), queryFn: () => listarContas(org) })
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const deContrato = Boolean(lancamento?.contract_id)
  const liquidado = Boolean(lancamento?.paid_date)
  const [f, setF] = useState<DadosLancamento>(
    lancamento
      ? {
          kind: lancamento.kind, description: lancamento.description, client_id: lancamento.client_id, party: lancamento.party, category: lancamento.category,
          amount: lancamento.amount, due_date: lancamento.due_date, paid_date: lancamento.paid_date, paid_amount: lancamento.paid_amount,
          account_id: lancamento.account_id, project_id: lancamento.project_id, notes: lancamento.notes,
        }
      : { kind: tipoInicial, description: '', client_id: null, party: '', category: CATEGORIAS[tipoInicial][0], amount: 0, due_date: hoje(), paid_date: null, paid_amount: null, account_id: '', project_id: null, notes: '' },
  )
  const [parcelas, setParcelas] = useState(1)
  const [valorOk, setValorOk] = useState(true)
  const [baixa, setBaixa] = useState(false)
  const contaPadrao = contas.data?.find((c) => c.active)?.id ?? ''

  const salvar = useMutation({
    mutationFn: async () => {
      const dados = { ...f, description: f.description.trim(), party: f.party.trim(), account_id: f.account_id || contaPadrao }
      if (!lancamento) return criarLancamento(org, dados, parcelas)
      // a baixa é feita por ações próprias; aqui só os dados
      const { paid_date: _p, paid_amount: _v, ...resto } = dados
      return atualizarLancamento(lancamento.id, resto)
    },
    onSuccess: () => {
      toast.success(lancamento ? 'Lançamento atualizado.' : parcelas > 1 ? `${parcelas} parcelas lançadas.` : 'Lançamento criado.')
      invalidar()
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const estornar = useMutation({
    mutationFn: () => estornarBaixa(lancamento!.id),
    onSuccess: () => { toast.success('Baixa estornada.'); invalidar(); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({
    mutationFn: () => excluirLancamento(lancamento!.id),
    onSuccess: () => { toast.success('Lançamento excluído.'); invalidar(); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  const trocarTipo = (k: TipoLancamento) => setF({ ...f, kind: k, category: CATEGORIAS[k].includes(f.category) ? f.category : CATEGORIAS[k][0], client_id: k === 'despesa' ? null : f.client_id })
  const valorParcela = parcelas > 1 && f.amount ? Math.floor(f.amount / parcelas) : 0
  const s = lancamento ? SITUACOES[situacao(lancamento, hoje())] : null

  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {f.kind === 'receita' ? <ArrowUpCircle className="size-5 text-success" /> : <ArrowDownCircle className="size-5 text-destructive" />}
            {lancamento ? (f.kind === 'receita' ? 'Receita' : 'Despesa') : f.kind === 'receita' ? 'Nova receita' : 'Nova despesa'}
            {s && <Badge variant={s.variante}>{s.nome}</Badge>}
            {deContrato && <Badge variant="info">Contrato</Badge>}
          </DialogTitle>
          {deContrato && <DialogDescription>Cobrança gerada pelo contrato. Valor, vencimento, conta e observações podem ser ajustados só nesta parcela.</DialogDescription>}
        </DialogHeader>

        {liquidado && lancamento && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-success/30 bg-success/5 p-3 text-sm">
            <span className="flex items-center gap-2"><CheckCircle2 className="size-4 text-success" /> Liquidado em <b>{data(lancamento.paid_date)}</b> · {brl(lancamento.paid_amount ?? lancamento.amount)}
              {lancamento.paid_amount !== null && lancamento.paid_amount !== lancamento.amount && (
                <span className="text-xs text-muted-foreground">({lancamento.paid_amount > lancamento.amount ? 'juros' : 'desconto'} de {brl(Math.abs(lancamento.paid_amount - lancamento.amount))})</span>
              )}
            </span>
            <Button size="sm" variant="outline" disabled={estornar.isPending} onClick={() => window.confirm('Estornar a baixa? O lançamento volta a ficar em aberto.') && estornar.mutate()}>
              <RotateCcw /> Estornar baixa
            </Button>
          </div>
        )}

        {lancamento && <CobrancaAsaas lancamento={lancamento} onMudou={onFechar} />}

        <form
          id="form-lanc"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!f.description.trim()) return toast.error('Informe a descrição.')
            if (!valorOk || f.amount <= 0) return toast.error('Informe um valor maior que zero.')
            if (!f.due_date) return toast.error('Informe o vencimento.')
            if (parcelas > 1 && f.amount < parcelas) return toast.error('Valor pequeno demais para o parcelamento.')
            if (f.paid_date && f.paid_date > hoje()) return toast.error('A data da baixa não pode ser no futuro.')
            salvar.mutate()
          }}
        >
          {!lancamento && (
            <div className="flex gap-2 sm:col-span-2">
              {(['receita', 'despesa'] as const).map((k) => (
                <Button key={k} type="button" className="flex-1" variant={f.kind === k ? 'default' : 'outline'} onClick={() => trocarTipo(k)}>
                  {k === 'receita' ? <ArrowUpCircle /> : <ArrowDownCircle />} {k === 'receita' ? 'Receita (a receber)' : 'Despesa (a pagar)'}
                </Button>
              ))}
            </div>
          )}
          <Field label="Descrição" htmlFor="l-desc" className="sm:col-span-2" obrigatorio>
            <Input id="l-desc" maxLength={190} disabled={deContrato} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} placeholder={f.kind === 'receita' ? 'Ex.: Gestão de tráfego — novembro' : 'Ex.: Assinatura Adobe'} />
          </Field>
          {f.kind === 'receita' ? (
            <Field label="Cliente" htmlFor="l-cli">
              <NativeSelect
                id="l-cli"
                disabled={deContrato}
                value={f.client_id ?? ''}
                onChange={(e) => {
                  const c = clientes.data?.find((x) => x.id === e.target.value)
                  setF({ ...f, client_id: c?.id ?? null, party: c?.company ?? f.party })
                }}
              >
                <option value="">Sem cliente cadastrado</option>
                {clientes.data?.filter((c) => c.active || c.id === f.client_id).map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
              </NativeSelect>
            </Field>
          ) : (
            <Field label="Fornecedor / favorecido" htmlFor="l-forn">
              <Input id="l-forn" maxLength={180} value={f.party} onChange={(e) => setF({ ...f, party: e.target.value })} />
            </Field>
          )}
          <Field label="Categoria" htmlFor="l-cat">
            <NativeSelect id="l-cat" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {[...new Set([...CATEGORIAS[f.kind], f.category])].map((c) => <option key={c}>{c}</option>)}
            </NativeSelect>
          </Field>
          <Field label={parcelas > 1 ? 'Valor total' : 'Valor'} htmlFor="l-valor" obrigatorio ajuda={valorParcela ? `${parcelas}× de ${brl(valorParcela)} (a diferença de centavos vai na 1ª)` : undefined}>
            <CampoDinheiro id="l-valor" valor={f.amount} invalido={!valorOk} onChange={(c) => { setValorOk(c !== null); if (c !== null) setF({ ...f, amount: c }) }} />
          </Field>
          <Field label={parcelas > 1 ? '1º vencimento' : 'Vencimento'} htmlFor="l-venc" obrigatorio>
            <Input id="l-venc" type="date" value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} />
          </Field>
          {!lancamento && (
            <Field label="Parcelas" htmlFor="l-parc" ajuda="Uma por mês, no mesmo dia.">
              <NativeSelect id="l-parc" value={parcelas} onChange={(e) => { const n = Number(e.target.value); setParcelas(n); if (n > 1) setF({ ...f, paid_date: null, paid_amount: null }) }}>
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 18, 24, 36].map((n) => <option key={n} value={n}>{n === 1 ? 'À vista' : `${n}×`}</option>)}
              </NativeSelect>
            </Field>
          )}
          <Field label="Conta" htmlFor="l-conta">
            <NativeSelect id="l-conta" value={f.account_id || contaPadrao} onChange={(e) => setF({ ...f, account_id: e.target.value })}>
              {contas.data?.filter((c) => c.active || c.id === f.account_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Projeto" htmlFor="l-proj">
            <NativeSelect id="l-proj" value={f.project_id ?? ''} onChange={(e) => setF({ ...f, project_id: e.target.value || null })}>
              <option value="">Nenhum</option>
              {projetos.data?.filter((p) => p.status !== 'cancelado' || p.id === f.project_id).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </NativeSelect>
          </Field>
          {!lancamento && parcelas === 1 && (
            <div className="space-y-2 rounded-md border p-3 sm:col-span-2">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={!!f.paid_date} onCheckedChange={(v) => setF({ ...f, paid_date: v ? hoje() : null, paid_amount: null })} />
                Já foi {f.kind === 'receita' ? 'recebido' : 'pago'}
              </label>
              {f.paid_date && (
                <Field label="Data da baixa" htmlFor="l-baixa">
                  <Input id="l-baixa" type="date" max={hoje()} value={f.paid_date} onChange={(e) => setF({ ...f, paid_date: e.target.value || hoje() })} />
                </Field>
              )}
            </div>
          )}
          <Field label="Observações" htmlFor="l-obs" className="sm:col-span-2">
            <Textarea id="l-obs" maxLength={2000} rows={2} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </Field>
        </form>

        {lancamento && <Historico id={lancamento.id} />}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div>
            {lancamento && !deContrato && !liquidado && (
              <Button variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={excluir.isPending} onClick={() => window.confirm(`Excluir "${lancamento.description}"?`) && excluir.mutate()}>
                <Trash2 /> Excluir
              </Button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onFechar}>Fechar</Button>
            {lancamento && !liquidado && <Button variant="outline" onClick={() => setBaixa(true)}><CheckCircle2 /> Dar baixa</Button>}
            <Button type="submit" form="form-lanc" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
          </div>
        </DialogFooter>
        {baixa && lancamento && <BaixaDialog lancamento={lancamento} onFechar={() => setBaixa(false)} onFeito={onFechar} />}
      </DialogContent>
    </Dialog>
  )
}

function Historico({ id }: { id: string }) {
  const q = useQuery({ queryKey: chavesFin.historico(id), queryFn: () => historico(id) })
  if (!q.data?.length) return null
  return (
    <details className="rounded-md border p-3 text-sm">
      <summary className="flex cursor-pointer items-center gap-2 font-medium"><History className="size-4" /> Histórico ({q.data.length})</summary>
      <ul className="mt-2 space-y-1.5">
        {q.data.map((h) => (
          <li key={h.id} className="text-xs">
            <span className="text-muted-foreground">{dataHora(h.created_at)} · {h.actor_name}:</span> {h.text}
          </li>
        ))}
      </ul>
    </details>
  )
}

/** Registrar recebimento/pagamento: data (até hoje), valor efetivo e conta. */
export function BaixaDialog({ lancamento, onFechar, onFeito }: { lancamento: Lancamento; onFechar: () => void; onFeito?: () => void }) {
  const { org } = useAuth()
  const invalidar = useInvalidarFin()
  const contas = useQuery({ queryKey: chavesFin.contas(org), queryFn: () => listarContas(org) })
  const [dia, setDia] = useState(hoje())
  const [valor, setValor] = useState<number | null>(lancamento.amount)
  const [conta, setConta] = useState(lancamento.account_id)
  const salvar = useMutation({
    mutationFn: () => darBaixa(lancamento.id, dia, valor!, conta),
    onSuccess: () => {
      toast.success(lancamento.kind === 'receita' ? 'Recebimento registrado.' : 'Pagamento registrado.')
      invalidar()
      onFechar()
      onFeito?.()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const dif = valor !== null ? valor - lancamento.amount : 0
  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{lancamento.kind === 'receita' ? 'Registrar recebimento' : 'Registrar pagamento'}</DialogTitle>
          <DialogDescription>{lancamento.description} · previsto {brl(lancamento.amount)} em {data(lancamento.due_date)}</DialogDescription>
        </DialogHeader>
        <form
          id="form-baixa"
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            if (!dia || dia > hoje()) return toast.error('A data da baixa não pode ser no futuro.')
            if (valor === null) return toast.error('Valor inválido.')
            salvar.mutate()
          }}
        >
          <Field label="Data" htmlFor="b-data" obrigatorio>
            <Input id="b-data" type="date" max={hoje()} value={dia} onChange={(e) => setDia(e.target.value)} />
          </Field>
          <Field label={lancamento.kind === 'receita' ? 'Valor recebido' : 'Valor pago'} htmlFor="b-valor" ajuda={dif ? `${dif > 0 ? 'Juros/multa' : 'Desconto'} de ${brl(Math.abs(dif))}` : 'Altere se houve juros ou desconto.'}>
            <CampoDinheiro id="b-valor" valor={valor} invalido={valor === null} onChange={setValor} />
          </Field>
          <Field label="Conta" htmlFor="b-conta">
            <NativeSelect id="b-conta" value={conta} onChange={(e) => setConta(e.target.value)}>
              {contas.data?.filter((c) => c.active || c.id === conta).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </NativeSelect>
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-baixa" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Confirmar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
