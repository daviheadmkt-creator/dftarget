import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Megaphone, Plus, Search, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/features/auth/AuthProvider'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { brl, brlCurto, data, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { chavesAds, excluirCampanha, listarCampanhas, type Campanha } from './api'
import { CampanhaEditor } from './CampanhaEditor'
import { metricas, PLATAFORMAS_ADS, somar, STATUS_CAMPANHA, statusCampanha, type PlataformaAds } from './regras'

export function TrafegoPage() {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesAds.lista(org), queryFn: () => listarCampanhas(org) })
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const [busca, setBusca] = useState('')
  const [cliente, setCliente] = useState('')
  const [plataforma, setPlataforma] = useState('')
  const [status, setStatus] = useState('ativas')
  const [escolher, setEscolher] = useState(false)
  const [editor, setEditor] = useState<{ c?: Campanha; p: PlataformaAds } | null>(null)
  const mes = hoje().slice(0, 7)
  const nomeCliente = (id: string) => clientes.data?.find((c) => c.id === id)?.company ?? 'Cliente'
  const excluir = useMutation({
    mutationFn: excluirCampanha,
    onSuccess: () => { toast.success('Rascunho excluído.'); void qc.invalidateQueries({ queryKey: chavesAds.lista(org) }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  const campanhas = q.data ?? []
  const filtradas = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return campanhas.filter((c) =>
      (status === 'todas' || (status === 'ativas' ? c.status !== 'encerrada' : c.status === status)) &&
      (!cliente || c.client_id === cliente) && (!plataforma || c.platform === plataforma) &&
      (!t || `${c.name} ${nomeCliente(c.client_id)}`.toLowerCase().includes(t)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [campanhas, busca, cliente, plataforma, status, clientes.data])
  const doMes = somar(campanhas.flatMap((c) => c.ad_results.filter((r) => r.day.startsWith(mes))))
  const mm = metricas(doMes)

  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />
  return (
    <div className="space-y-4">
      <PageHeader titulo="Tráfego pago" descricao="Rascunhos de campanhas Meta Ads e Google Ads, revisão e resultados." acoes={pode.editar && <Button onClick={() => setEscolher(true)}><Plus /> Nova campanha</Button>} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        {[['No ar', String(campanhas.filter((c) => c.status === 'no_ar').length)], ['Investido no mês', brlCurto(doMes.spend)], ['Leads no mês', doMes.leads.toLocaleString('pt-BR')],
          ['Custo por lead', mm.cpl === null ? '—' : brl(Math.round(mm.cpl))], ['ROAS do mês', mm.roas === null ? '—' : `${mm.roas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x`]].map(([r, v]) => (
          <div key={r} className="rounded-lg bg-card p-4 shadow-card"><div className="text-xs text-muted-foreground">{r}</div><div className="mt-1 font-display text-xl font-bold">{v}</div></div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-xs">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar campanha ou cliente…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <NativeSelect className="w-44" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Situação">
          <option value="ativas">Não encerradas</option>
          <option value="todas">Todas</option>
          {STATUS_CAMPANHA.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
        </NativeSelect>
        <NativeSelect className="w-40" value={plataforma} onChange={(e) => setPlataforma(e.target.value)} aria-label="Plataforma">
          <option value="">Meta e Google</option>
          <option value="meta">Meta Ads</option>
          <option value="google">Google Ads</option>
        </NativeSelect>
        <NativeSelect className="w-48" value={cliente} onChange={(e) => setCliente(e.target.value)} aria-label="Cliente">
          <option value="">Todos os clientes</option>
          {clientes.data?.map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
        </NativeSelect>
      </div>

      {q.isLoading ? <Carregando /> : !filtradas.length ? (
        <div className="rounded-lg bg-card shadow-card">
          <Vazio titulo={campanhas.length ? 'Nenhuma campanha encontrada' : 'Nenhuma campanha ainda'} descricao={campanhas.length ? 'Ajuste os filtros.' : 'Monte o rascunho da campanha, revise com a equipe e acompanhe os resultados por dia.'}
            acao={!campanhas.length && pode.editar && <Button onClick={() => setEscolher(true)}><Plus /> Nova campanha</Button>} />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Campanha</TableHead>
                <TableHead>Situação</TableHead>
                <TableHead className="text-right">Orçamento</TableHead>
                <TableHead className="hidden md:table-cell">Período</TableHead>
                <TableHead className="text-right">Investido</TableHead>
                <TableHead className="text-right">Leads</TableHead>
                <TableHead className="text-right">CPL</TableHead>
                <TableHead className="text-right">ROAS</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtradas.map((c) => {
                const t = somar(c.ad_results)
                const m = metricas(t)
                const s = statusCampanha(c.status)
                return (
                  <TableRow key={c.id} className="cursor-pointer" onClick={() => setEditor({ c, p: c.platform })}>
                    <TableCell>
                      <div className="font-medium">{c.name}</div>
                      <div className="text-xs text-muted-foreground">{PLATAFORMAS_ADS[c.platform].nome}{c.campaign_type && ` · ${c.campaign_type}`} · {nomeCliente(c.client_id)}</div>
                    </TableCell>
                    <TableCell><Badge variant={s.variante}>{s.nome}</Badge></TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{brl(c.budget)}<span className="text-xs text-muted-foreground">{c.budget_type === 'diario' ? '/dia' : ' total'}</span></TableCell>
                    <TableCell className="hidden whitespace-nowrap text-xs md:table-cell">{data(c.start_date)} – {c.end_date ? data(c.end_date) : '…'}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(t.spend)}</TableCell>
                    <TableCell className="text-right tabular-nums">{t.leads}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.cpl === null ? '—' : brl(Math.round(m.cpl))}</TableCell>
                    <TableCell className="text-right tabular-nums">{m.roas === null ? '—' : `${m.roas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x`}</TableCell>
                    <TableCell className="text-right" onClick={(e) => e.stopPropagation()}>
                      {pode.editar && c.status === 'rascunho' && !c.ad_results.length && (
                        <button aria-label="Excluir rascunho" className="text-muted-foreground hover:text-destructive" onClick={() => window.confirm(`Excluir o rascunho "${c.name}"?`) && excluir.mutate(c.id)}><Trash2 className="size-4" /></button>
                      )}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={escolher} onOpenChange={setEscolher}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Megaphone className="size-5 text-primary" /> Nova campanha</DialogTitle>
            <DialogDescription>Escolha a plataforma.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            {(['meta', 'google'] as const).map((p) => (
              <button key={p} className="rounded-lg border p-4 text-left transition hover:border-primary" onClick={() => { setEscolher(false); setEditor({ p }) }}>
                <p className="font-display text-lg font-bold">{PLATAFORMAS_ADS[p].nome}</p>
                <p className="text-xs text-muted-foreground">{PLATAFORMAS_ADS[p].descricao}</p>
              </button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      {editor && <CampanhaEditor key={editor.c?.id ?? editor.p} campanha={editor.c} plataforma={editor.p} onFechar={() => setEditor(null)} />}
    </div>
  )
}
