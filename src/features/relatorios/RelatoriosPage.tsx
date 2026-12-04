import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Download, Printer } from 'lucide-react'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { Barras, Colunas, Kpi } from '@/components/common/Graficos'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { brl, brlCurto, data, hoje } from '@/lib/format'
import { mensagemErro, modoVisualizacao, supabase, verificar } from '@/lib/supabase'
import { AnaliseIA } from '@/features/assistente/Componentes'
import { csvRelatorio, indicadores, periodo, PRESETS, type Preset, type Relatorio } from './regras'

const vazio = (de: string, ate: string): Relatorio => ({
  de, ate,
  comercial: { novos: 0, ganhos: 0, ganhos_valor: 0, perdidos: 0, origens: [], motivos_perda: [], por_responsavel: [] },
  operacao: { concluidas: 0, no_prazo: 0, criadas: 0, por_pessoa: [], projetos_concluidos: 0 },
  criativos: { decididos: 0, aprovados_primeira: 0, ajustes: 0, reprovados: 0, publicados: 0, versoes_media: null },
  trafego: { total: { investimento: 0, impressoes: 0, cliques: 0, leads: 0, vendas: 0, receita: 0 }, campanhas: [] },
  financeiro: null,
})

async function carregar(org: string, de: string, ate: string, cliente: string): Promise<Relatorio> {
  if (modoVisualizacao) return vazio(de, ate)
  return verificar(await supabase.rpc('report_data', { _org: org, _from: de, _to: ate, _client: cliente || null })) as Relatorio
}

const fmtPct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })}%`)

function Secao({ titulo, children }: { titulo: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 break-inside-avoid">
      <h2 className="border-b pb-1 font-display text-lg font-semibold">{titulo}</h2>
      {children}
    </section>
  )
}

export function RelatoriosPage() {
  const { org, conta } = useAuth()
  const { nome } = useEquipe()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const dia = hoje()
  const [preset, setPreset] = useState<Preset>('mes')
  const [custom, setCustom] = useState(periodo('mes', dia))
  const [cliente, setCliente] = useState('')
  const p = preset === 'personalizado' ? custom : periodo(preset, dia)
  const valido = p.de && p.ate && p.de <= p.ate
  const q = useQuery({ queryKey: ['relatorio', org, p.de, p.ate, cliente], queryFn: () => carregar(org, p.de, p.ate, cliente), enabled: Boolean(valido) })
  const nomeCliente = (id: string) => clientes.data?.find((c) => c.id === id)?.company ?? 'Cliente'

  const exportar = () => {
    if (!q.data) return
    const blob = new Blob([csvRelatorio(q.data, nome, nomeCliente)], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `relatorio-${p.de}-a-${p.ate}${cliente ? `-${nomeCliente(cliente).replace(/[^\w-]+/g, '_')}` : ''}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const r = q.data
  const i = r ? indicadores(r) : null
  const n = (v: number) => Number(v).toLocaleString('pt-BR')

  return (
    <div className="space-y-5">
      <PageHeader titulo="Relatórios" descricao="Resultados do período: comercial, operação, criativos, tráfego e financeiro." acoes={
        <div className="flex flex-wrap gap-2">
          {!modoVisualizacao && <AnaliseIA de={p.de} ate={p.ate} cliente={cliente} />}
          <Button variant="outline" className="print:hidden" disabled={!r} onClick={exportar}><Download /> CSV</Button>
          <Button variant="outline" className="print:hidden" disabled={!r} onClick={() => window.print()}><Printer /> Imprimir / PDF</Button>
        </div>
      } />
      <div className="flex flex-wrap items-end gap-2 print:hidden">
        <NativeSelect className="w-44" value={preset} onChange={(e) => setPreset(e.target.value as Preset)} aria-label="Período">
          {PRESETS.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
        </NativeSelect>
        {preset === 'personalizado' && (
          <>
            <Input type="date" className="w-40" value={custom.de} onChange={(e) => setCustom({ ...custom, de: e.target.value })} aria-label="De" />
            <Input type="date" className="w-40" value={custom.ate} onChange={(e) => setCustom({ ...custom, ate: e.target.value })} aria-label="Até" />
          </>
        )}
        <NativeSelect className="w-56" value={cliente} onChange={(e) => setCliente(e.target.value)} aria-label="Cliente">
          <option value="">Toda a agência</option>
          {clientes.data?.map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
        </NativeSelect>
        {!valido && <span className="text-sm text-destructive">A data inicial precisa ser antes da final.</span>}
      </div>
      <p className="hidden text-sm print:block">{conta?.org?.nome} · {cliente ? nomeCliente(cliente) : 'Toda a agência'} · {data(p.de)} a {data(p.ate)}</p>
      {modoVisualizacao && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm print:hidden">Modo visualização: os números aparecem quando o banco estiver conectado.</p>}

      {q.error ? <ErroCarregamento mensagem={mensagemErro(q.error)} /> : q.isLoading || !r || !i ? <Carregando /> : (
        <div className="space-y-8">
          <Secao titulo="Comercial">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <Kpi rotulo="Novos negócios" valor={n(r.comercial.novos)} />
              <Kpi rotulo="Vendas ganhas" valor={n(r.comercial.ganhos)} detalhe={brlCurto(r.comercial.ganhos_valor)} tom="pos" />
              <Kpi rotulo="Perdidos" valor={n(r.comercial.perdidos)} />
              <Kpi rotulo="Taxa de conversão" valor={fmtPct(i.conversao)} detalhe="ganhos ÷ fechados" />
              <Kpi rotulo="Ticket médio" valor={i.ticket === null ? '—' : brlCurto(i.ticket)} />
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <div className="rounded-lg bg-card p-4 shadow-card"><p className="mb-3 text-sm font-medium">Origem dos leads</p>
                <Barras itens={r.comercial.origens.map((o) => ({ rotulo: o.origem, valor: o.novos, detalhe: `${o.ganhos} ganho(s)` }))} /></div>
              <div className="rounded-lg bg-card p-4 shadow-card"><p className="mb-3 text-sm font-medium">Motivos de perda</p>
                <Barras cor="bg-destructive" itens={r.comercial.motivos_perda.map((m) => ({ rotulo: m.motivo, valor: m.n }))} vazio="Nenhuma perda no período." /></div>
              <div className="rounded-lg bg-card p-4 shadow-card"><p className="mb-3 text-sm font-medium">Vendas por responsável</p>
                <Barras cor="bg-success" formatar={(v) => brlCurto(v)} itens={r.comercial.por_responsavel.map((x) => ({ rotulo: nome(x.user_id), valor: Number(x.valor), detalhe: `${x.ganhos} venda(s)` }))} vazio="Nenhuma venda no período." /></div>
            </div>
          </Secao>

          <Secao titulo="Operação">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Kpi rotulo="Tarefas criadas" valor={n(r.operacao.criadas)} />
              <Kpi rotulo="Tarefas concluídas" valor={n(r.operacao.concluidas)} />
              <Kpi rotulo="Entregues no prazo" valor={fmtPct(i.noPrazo)} tom={i.noPrazo !== null && i.noPrazo < 70 ? 'neg' : undefined} />
              <Kpi rotulo="Projetos concluídos" valor={n(r.operacao.projetos_concluidos)} />
            </div>
            <div className="rounded-lg bg-card p-4 shadow-card"><p className="mb-3 text-sm font-medium">Tarefas concluídas por pessoa</p>
              <Barras itens={r.operacao.por_pessoa.map((x) => ({ rotulo: nome(x.user_id), valor: x.concluidas, detalhe: `${x.no_prazo} no prazo` }))} vazio="Nenhuma tarefa concluída no período." /></div>
          </Secao>

          <Secao titulo="Criativos">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <Kpi rotulo="Decididos pelo cliente" valor={n(r.criativos.decididos)} />
              <Kpi rotulo="Aprovados de primeira" valor={fmtPct(i.aprovacaoPrimeira)} tom={i.aprovacaoPrimeira !== null && i.aprovacaoPrimeira >= 70 ? 'pos' : undefined} />
              <Kpi rotulo="Pediram ajustes" valor={n(r.criativos.ajustes)} />
              <Kpi rotulo="Publicados" valor={n(r.criativos.publicados)} />
              <Kpi rotulo="Versões até aprovar" valor={r.criativos.versoes_media === null ? '—' : String(r.criativos.versoes_media).replace('.', ',')} detalhe="média" />
            </div>
          </Secao>

          <Secao titulo="Tráfego pago">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
              <Kpi rotulo="Investido" valor={brlCurto(r.trafego.total.investimento)} />
              <Kpi rotulo="Impressões" valor={n(r.trafego.total.impressoes)} />
              <Kpi rotulo="CTR" valor={i.ctr === null ? '—' : fmtPct(i.ctr)} />
              <Kpi rotulo="Leads" valor={n(r.trafego.total.leads)} />
              <Kpi rotulo="Custo por lead" valor={i.cpl === null ? '—' : brl(i.cpl)} />
              <Kpi rotulo="ROAS" valor={i.roas === null ? '—' : `${i.roas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x`} tom={i.roas !== null && i.roas >= 1 ? 'pos' : undefined} />
            </div>
            {!!r.trafego.campanhas.length && (
              <div className="overflow-x-auto rounded-lg bg-card shadow-card">
                <Table>
                  <TableHeader><TableRow>{['Campanha', 'Cliente', 'Investido', 'Cliques', 'Leads', 'CPL', 'Receita', 'ROAS'].map((h, k) => <TableHead key={h} className={k > 1 ? 'text-right' : ''}>{h}</TableHead>)}</TableRow></TableHeader>
                  <TableBody>
                    {r.trafego.campanhas.map((c) => (
                      <TableRow key={c.id}>
                        <TableCell><div className="font-medium">{c.nome}</div><div className="text-xs text-muted-foreground">{c.plataforma === 'meta' ? 'Meta Ads' : 'Google Ads'}</div></TableCell>
                        <TableCell className="text-sm">{nomeCliente(c.client_id)}</TableCell>
                        <TableCell className="text-right tabular-nums">{brl(c.investimento)}</TableCell>
                        <TableCell className="text-right tabular-nums">{n(c.cliques)}</TableCell>
                        <TableCell className="text-right tabular-nums">{n(c.leads)}</TableCell>
                        <TableCell className="text-right tabular-nums">{c.leads ? brl(Math.round(c.investimento / c.leads)) : '—'}</TableCell>
                        <TableCell className="text-right tabular-nums">{brl(c.receita)}</TableCell>
                        <TableCell className="text-right tabular-nums">{c.investimento ? `${(c.receita / c.investimento).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x` : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Secao>

          {r.financeiro && (
            <Secao titulo="Financeiro (pelo caixa)">
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Kpi rotulo="Receitas recebidas" valor={brlCurto(r.financeiro.receitas)} tom="pos" />
                <Kpi rotulo="Despesas pagas" valor={brlCurto(r.financeiro.despesas)} tom="neg" />
                <Kpi rotulo="Resultado" valor={brlCurto(i.resultado ?? 0)} tom={(i.resultado ?? 0) < 0 ? 'neg' : 'pos'} />
                <Kpi rotulo="Margem" valor={fmtPct(i.margem)} />
              </div>
              <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-lg bg-card p-4 shadow-card"><p className="mb-3 text-sm font-medium">Por mês</p>
                  {r.financeiro.por_mes.length ? (
                    <Colunas grupos={r.financeiro.por_mes.map((m) => ({ rotulo: `${m.mes.slice(5, 7)}/${m.mes.slice(2, 4)}`, valores: [Number(m.receita ?? 0), Number(m.despesa ?? 0)] }))}
                      series={[{ nome: 'Receitas', cor: 'bg-success' }, { nome: 'Despesas', cor: 'bg-destructive' }]} formatar={(v) => brl(v)} />
                  ) : <p className="py-4 text-center text-sm text-muted-foreground">Sem movimento no período.</p>}
                </div>
                <div className="rounded-lg bg-card p-4 shadow-card"><p className="mb-3 text-sm font-medium">Despesas por categoria</p>
                  <Barras cor="bg-destructive" formatar={(v) => brl(v)} itens={r.financeiro.por_categoria.filter((c) => c.tipo === 'despesa').map((c) => ({ rotulo: c.categoria, valor: Number(c.valor) }))} /></div>
              </div>
              <div className="rounded-lg bg-card p-4 shadow-card"><p className="mb-3 text-sm font-medium">Inadimplência hoje (a receber vencido)</p>
                <Barras cor="bg-warning" formatar={(v) => brl(v)} itens={r.financeiro.inadimplencia.map((x) => ({ rotulo: x.cliente || 'Sem cliente', valor: Number(x.valor), detalhe: `${x.cobrancas} cobrança(s)` }))} vazio="Nenhum valor vencido. 🎉" /></div>
            </Secao>
          )}
        </div>
      )}
    </div>
  )
}
