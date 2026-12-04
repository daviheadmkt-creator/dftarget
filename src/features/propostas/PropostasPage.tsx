import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Eye, Plus, Search } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { Kpi } from '@/components/common/Graficos'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes, listarNegocios } from '@/features/crm/api'
import { brl, brlCurto, data, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { chavesProp, listarPropostas, type Proposta } from './api'
import { PropostaEditor } from './PropostaEditor'
import { numeroProposta, SITUACOES_PROPOSTA, situacaoExibida } from './regras'

export function PropostasPage() {
  const { org, pode } = useAuth()
  const { nome } = useEquipe()
  const q = useQuery({ queryKey: chavesProp.lista(org), queryFn: () => listarPropostas(org) })
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const negocios = useQuery({ queryKey: chavesCrm.negocios(org), queryFn: () => listarNegocios(org) })
  const [busca, setBusca] = useState('')
  const [sit, setSit] = useState('abertas')
  const [aberta, setAberta] = useState<Proposta | 'nova' | null>(null)
  const dia = hoje()
  const destino = (p: Proposta) => clientes.data?.find((c) => c.id === p.client_id)?.company ?? negocios.data?.find((n) => n.id === p.deal_id)?.company ?? '—'
  const lista = q.data ?? []
  const filtradas = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return lista.filter((p) => {
      const s = situacaoExibida(p, dia)
      return (sit === 'todas' || (sit === 'abertas' ? ['rascunho', 'enviada', 'visualizada'].includes(s) : s === sit)) && (!t || `${p.title} ${destino(p)} ${p.number}`.toLowerCase().includes(t))
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lista, busca, sit, dia, clientes.data, negocios.data])
  const mes = dia.slice(0, 7)
  const enviadas = lista.filter((p) => ['enviada', 'visualizada'].includes(situacaoExibida(p, dia)))
  const decididas = lista.filter((p) => ['aceita', 'recusada'].includes(p.status))
  const aceitasMes = lista.filter((p) => p.status === 'aceita' && p.accepted_at?.slice(0, 7) === mes)
  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />
  return (
    <div className="space-y-4">
      <PageHeader titulo="Propostas" descricao="Propostas comerciais com aceite por link. No aceite, viram contrato, cobranças e projeto automaticamente." acoes={pode.editar && <Button onClick={() => setAberta('nova')}><Plus /> Nova proposta</Button>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi rotulo="Aguardando resposta" valor={String(enviadas.length)} detalhe={`${brlCurto(enviadas.reduce((s, p) => s + p.total_monthly, 0))}/mês + ${brlCurto(enviadas.reduce((s, p) => s + p.total_once, 0))}`} />
        <Kpi rotulo="Visualizadas pelo cliente" valor={String(enviadas.filter((p) => p.first_viewed_at).length)} />
        <Kpi rotulo="Aceitas no mês" valor={String(aceitasMes.length)} tom="pos" detalhe={`${brlCurto(aceitasMes.reduce((s, p) => s + p.total_monthly, 0))}/mês + ${brlCurto(aceitasMes.reduce((s, p) => s + p.total_once, 0))}`} />
        <Kpi rotulo="Taxa de aceite" valor={decididas.length ? `${Math.round((decididas.filter((p) => p.status === 'aceita').length / decididas.length) * 100)}%` : '—'} detalhe={`${decididas.length} respondida(s)`} />
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar proposta, cliente ou número…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <NativeSelect className="w-44" value={sit} onChange={(e) => setSit(e.target.value)} aria-label="Situação">
          <option value="abertas">Em aberto</option>
          <option value="todas">Todas</option>
          {Object.entries(SITUACOES_PROPOSTA).map(([id, s]) => <option key={id} value={id}>{s.nome}</option>)}
        </NativeSelect>
      </div>
      {q.isLoading ? <Carregando /> : !filtradas.length ? (
        <div className="rounded-lg bg-card shadow-card"><Vazio titulo={lista.length ? 'Nenhuma proposta encontrada' : 'Nenhuma proposta ainda'} descricao={lista.length ? 'Ajuste os filtros.' : 'Monte a proposta com os serviços, envie o link e acompanhe a visualização e o aceite.'}
          acao={!lista.length && pode.editar && <Button onClick={() => setAberta('nova')}><Plus /> Nova proposta</Button>} /></div>
      ) : (
        <div className="overflow-x-auto rounded-lg bg-card shadow-card">
          <Table>
            <TableHeader><TableRow>{['Nº', 'Proposta', 'Mensal', 'Pontual', 'Situação', 'Validade', 'Responsável'].map((h, i) => <TableHead key={h} className={i === 2 || i === 3 ? 'text-right' : ''}>{h}</TableHead>)}</TableRow></TableHeader>
            <TableBody>
              {filtradas.map((p) => {
                const s = SITUACOES_PROPOSTA[situacaoExibida(p, dia)]
                return (
                  <TableRow key={p.id} className="cursor-pointer" onClick={() => setAberta(p)}>
                    <TableCell className="text-xs text-muted-foreground">{numeroProposta(p.number)}</TableCell>
                    <TableCell><div className="font-medium">{p.title}</div><div className="text-xs text-muted-foreground">{destino(p)}</div></TableCell>
                    <TableCell className="text-right tabular-nums">{p.total_monthly ? brl(p.total_monthly) : '—'}</TableCell>
                    <TableCell className="text-right tabular-nums">{p.total_once ? brl(p.total_once) : '—'}</TableCell>
                    <TableCell><div className="flex items-center gap-1.5"><Badge variant={s.variante}>{s.nome}</Badge>{p.views > 0 && p.status !== 'aceita' && <span className="flex items-center gap-0.5 text-[11px] text-muted-foreground"><Eye className="size-3" />{p.views}</span>}</div></TableCell>
                    <TableCell className="text-xs">{data(p.valid_until)}</TableCell>
                    <TableCell className="text-xs">{nome(p.owner_id)}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {aberta && <PropostaEditor key={aberta === 'nova' ? 'nova' : aberta.id} proposta={aberta === 'nova' ? undefined : aberta} onFechar={() => setAberta(null)} />}
    </div>
  )
}
