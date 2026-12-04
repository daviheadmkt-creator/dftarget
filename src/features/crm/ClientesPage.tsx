import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, Plus, Search, Target } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/features/auth/AuthProvider'
import { brl, brlCurto, data, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { chavesCrm, listarClientes, salvarCliente, type Cliente, type DadosCliente } from './api'

const NOVO: DadosCliente = { company: '', document: '', contact_name: '', email: '', phone: '', service: '', monthly_fee: 0, active: true, since: '', notes: '' }

export function ClientesPage() {
  const { org, pode } = useAuth()
  const q = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const [busca, setBusca] = useState('')
  const [situacao, setSituacao] = useState<'ativos' | 'inativos' | 'todos'>('ativos')
  const [editando, setEditando] = useState<Cliente | 'novo' | null>(null)

  const clientes = q.data ?? []
  const filtrados = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return clientes.filter(
      (c) =>
        (situacao === 'todos' || c.active === (situacao === 'ativos')) &&
        (!t || [c.company, c.contact_name, c.email, c.document, c.service].some((v) => v.toLowerCase().includes(t))),
    )
  }, [clientes, busca, situacao])
  const ativos = clientes.filter((c) => c.active)
  const mrr = ativos.reduce((s, c) => s + c.monthly_fee, 0)

  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />

  return (
    <div className="space-y-4">
      <PageHeader
        titulo="Clientes"
        descricao="Empresas com venda ganha no funil. Clientes que já existiam antes do sistema podem ser cadastrados aqui."
        acoes={
          <>
            <Button variant="outline" asChild><Link to="/crm"><Target /> Funil de vendas</Link></Button>
            {pode.editar && <Button onClick={() => setEditando('novo')}><Plus /> Cliente existente</Button>}
          </>
        }
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          ['Clientes ativos', String(ativos.length)],
          ['Receita recorrente (MRR)', brlCurto(mrr)],
          ['Ticket médio mensal', brlCurto(ativos.filter((c) => c.monthly_fee > 0).length ? Math.round(mrr / ativos.filter((c) => c.monthly_fee > 0).length) : 0)],
          ['Inativos', String(clientes.length - ativos.length)],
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
          <Input className="pl-9" placeholder="Buscar empresa, contato, CNPJ…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <NativeSelect className="w-36" value={situacao} onChange={(e) => setSituacao(e.target.value as typeof situacao)} aria-label="Situação">
          <option value="ativos">Ativos</option>
          <option value="inativos">Inativos</option>
          <option value="todos">Todos</option>
        </NativeSelect>
      </div>
      <div className="overflow-x-auto rounded-lg bg-card shadow-card">
        {q.isLoading ? (
          <Carregando />
        ) : filtrados.length === 0 ? (
          <Vazio
            titulo={clientes.length ? 'Nenhum cliente encontrado' : 'Nenhum cliente ainda'}
            descricao={clientes.length ? 'Ajuste a busca ou o filtro.' : 'Quando uma venda for marcada como ganha no funil, a empresa aparece aqui automaticamente.'}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Empresa</TableHead><TableHead>Contato</TableHead><TableHead>Serviço</TableHead><TableHead className="text-right">Mensalidade</TableHead>
                <TableHead>Cliente desde</TableHead><TableHead>Origem</TableHead><TableHead>Situação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtrados.map((c) => (
                <TableRow key={c.id} className="cursor-pointer" onClick={() => setEditando(c)}>
                  <TableCell><Link to={`/clientes/${c.id}`} onClick={(e) => e.stopPropagation()} className="font-medium hover:text-primary hover:underline">{c.company}</Link>{c.document && <div className="text-xs text-muted-foreground">{c.document}</div>}</TableCell>
                  <TableCell><div>{c.contact_name || '—'}</div><div className="text-xs text-muted-foreground">{[c.email, c.phone].filter(Boolean).join(' · ')}</div></TableCell>
                  <TableCell>{c.service || '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{c.monthly_fee ? brl(c.monthly_fee) : '—'}</TableCell>
                  <TableCell>{data(c.since)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{c.origin_deal_id ? 'Venda ganha' : 'Cadastro manual'}</TableCell>
                  <TableCell><Badge variant={c.active ? 'success' : 'neutral'}>{c.active ? 'Ativo' : 'Inativo'}</Badge></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      {editando && <ClienteDialog cliente={editando === 'novo' ? undefined : editando} onFechar={() => setEditando(null)} />}
    </div>
  )
}

function ClienteDialog({ cliente, onFechar }: { cliente?: Cliente; onFechar: () => void }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const [f, setF] = useState<DadosCliente>(cliente ? { ...cliente } : { ...NOVO, since: hoje() })
  const [valorOk, setValorOk] = useState(true)
  const leitura = !pode.editar
  const salvar = useMutation({
    mutationFn: () => salvarCliente(org, { ...f, company: f.company.trim(), email: f.email.trim() }, cliente?.id),
    onSuccess: () => {
      toast.success(cliente ? 'Cliente atualizado.' : 'Cliente cadastrado.')
      void qc.invalidateQueries({ queryKey: chavesCrm.clientes(org) })
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const campo = (k: 'company' | 'document' | 'contact_name' | 'email' | 'phone' | 'service', rotulo: string, tipo = 'text') => (
    <Field label={rotulo} htmlFor={`cl-${k}`} obrigatorio={k === 'company'}>
      <Input id={`cl-${k}`} type={tipo} disabled={leitura} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
    </Field>
  )
  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{cliente ? cliente.company : 'Cadastrar cliente existente'}</DialogTitle>
          <DialogDescription>
            {cliente?.origin_deal_id ? 'Cliente gerado por venda ganha no funil.' : cliente ? 'Cliente cadastrado manualmente.' : 'Para clientes que já atendiam a agência antes do sistema. Novos clientes entram pelo funil.'}
          </DialogDescription>
        </DialogHeader>
        <form
          id="form-cliente"
          className="grid gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault()
            if (!f.company.trim()) return toast.error('Informe a empresa.')
            if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return toast.error('E-mail inválido.')
            if (!valorOk) return toast.error('Mensalidade inválida.')
            salvar.mutate()
          }}
        >
          <div className="sm:col-span-2">{campo('company', 'Empresa')}</div>
          {campo('document', 'CNPJ / CPF')}
          {campo('contact_name', 'Contato')}
          {campo('email', 'E-mail', 'email')}
          {campo('phone', 'Telefone', 'tel')}
          {campo('service', 'Serviços contratados')}
          <Field label="Mensalidade" htmlFor="cl-mensal">
            <CampoDinheiro id="cl-mensal" disabled={leitura} valor={f.monthly_fee} onChange={(c) => { setValorOk(c !== null); if (c !== null) setF({ ...f, monthly_fee: c }) }} />
          </Field>
          <Field label="Cliente desde" htmlFor="cl-desde">
            <Input id="cl-desde" type="date" disabled={leitura} value={f.since} onChange={(e) => setF({ ...f, since: e.target.value })} />
          </Field>
          {cliente && (
            <Field label="Situação" htmlFor="cl-ativo" ajuda="Inative quando o cliente encerrar os serviços; o histórico é mantido.">
              <label className="flex h-10 items-center gap-2 text-sm">
                <Switch id="cl-ativo" disabled={leitura} checked={f.active} onCheckedChange={(v) => setF({ ...f, active: v })} /> {f.active ? 'Ativo' : 'Inativo'}
              </label>
            </Field>
          )}
          <Field label="Observações" htmlFor="cl-obs" className="sm:col-span-2">
            <Textarea id="cl-obs" disabled={leitura} maxLength={5000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>{leitura ? 'Fechar' : 'Cancelar'}</Button>
          {!leitura && (
            <Button type="submit" form="form-cliente" disabled={salvar.isPending}>
              {salvar.isPending && <Loader2 className="animate-spin" />} Salvar
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
