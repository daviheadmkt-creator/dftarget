import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { ArrowRight, CalendarDays, CheckSquare, RefreshCw } from 'lucide-react'
import { ErroCarregamento, Carregando } from '@/components/common/Estados'
import { Barras, Colunas, Kpi } from '@/components/common/Graficos'
import { Button } from '@/components/ui/button'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { nomeEtapa, ETAPAS_ABERTAS } from '@/features/crm/regras'
import { metricas } from '@/features/trafego/regras'
import { brl, brlCurto, data, dataHora } from '@/lib/format'
import { mensagemErro, modoVisualizacao, supabase, verificar } from '@/lib/supabase'

export interface Resumo {
  clientes: { ativos: number; novos_mes: number }
  crm: { abertos: number; pipeline: number; ponderado: number; leads_mes: number; ganhos_mes: number; ganhos_mes_valor: number; por_etapa: Record<string, number> }
  projetos: { andamento: number; semana: number; atrasados: number }
  tarefas: { abertas: number; atrasadas: number; minhas: number; concluidas_mes: number; carga: { user_id: string; abertas: number; atrasadas: number }[] }
  criativos: { producao: number; revisao: number; cliente: number; atrasados: number; publicados_mes: number }
  trafego: { no_ar: number; investimento_mes: number; leads_mes: number; receita_mes: number; cliques_mes: number; impressoes_mes: number }
  proximos: { tipo: 'tarefa' | 'evento'; id: string; titulo: string; quando: string }[]
  financeiro: null | { saldo: number; recebido_mes: number; pago_mes: number; a_receber_mes: number; vencido_receber: number; vencido_pagar: number; mrr: number; meta: number; serie: { mes: string; receita: number; despesa: number }[] }
  gerado_em: string
}

const VAZIO: Resumo = {
  clientes: { ativos: 0, novos_mes: 0 },
  crm: { abertos: 0, pipeline: 0, ponderado: 0, leads_mes: 0, ganhos_mes: 0, ganhos_mes_valor: 0, por_etapa: {} },
  projetos: { andamento: 0, semana: 0, atrasados: 0 },
  tarefas: { abertas: 0, atrasadas: 0, minhas: 0, concluidas_mes: 0, carga: [] },
  criativos: { producao: 0, revisao: 0, cliente: 0, atrasados: 0, publicados_mes: 0 },
  trafego: { no_ar: 0, investimento_mes: 0, leads_mes: 0, receita_mes: 0, cliques_mes: 0, impressoes_mes: 0 },
  proximos: [],
  financeiro: null,
  gerado_em: new Date().toISOString(),
}

async function carregarResumo(org: string): Promise<Resumo> {
  if (modoVisualizacao) return VAZIO
  return verificar(await supabase.rpc('dashboard_summary', { _org: org })) as Resumo
}

const MESES = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez']

function Painel({ titulo, link, children }: { titulo: string; link?: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg bg-card shadow-card">
      <header className="flex items-center justify-between border-b px-4 py-3">
        <h2 className="text-sm font-medium">{titulo}</h2>
        {link && <Link to={link} className="flex items-center gap-1 text-xs text-primary hover:underline">Abrir <ArrowRight className="size-3" /></Link>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  )
}

export function DashboardPage() {
  const { org, conta } = useAuth()
  const { nome } = useEquipe()
  const q = useQuery({ queryKey: ['dashboard', org], queryFn: () => carregarResumo(org), refetchInterval: 5 * 60_000 })
  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />
  if (q.isLoading || !q.data) return <Carregando />
  const r = q.data
  const n = (v: number) => Number(v).toLocaleString('pt-BR')
  const t = metricas({ spend: r.trafego.investimento_mes, impressions: r.trafego.impressoes_mes, clicks: r.trafego.cliques_mes, leads: r.trafego.leads_mes, sales: 0, revenue: r.trafego.receita_mes })
  const f = r.financeiro
  const primeiroNome = (conta?.nome || '').split(' ')[0]
  const pctMeta = f && f.meta > 0 ? Math.round((f.recebido_mes / f.meta) * 100) : null

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="font-display text-2xl font-bold">{primeiroNome ? `Olá, ${primeiroNome}!` : 'Dashboard'}</h1>
          <p className="text-sm text-muted-foreground">Visão geral da agência com os dados reais do sistema · atualizado {dataHora(r.gerado_em)}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => void q.refetch()} disabled={q.isFetching}><RefreshCw className={q.isFetching ? 'animate-spin' : ''} /> Atualizar</Button>
      </div>
      {modoVisualizacao && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">Modo visualização: os indicadores aparecem com os dados reais quando o banco estiver conectado.</p>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi rotulo="Clientes ativos" valor={n(r.clientes.ativos)} detalhe={`${n(r.clientes.novos_mes)} novo(s) no mês`} />
        <Kpi rotulo="Leads no mês" valor={n(r.crm.leads_mes)} detalhe={`${n(r.crm.ganhos_mes)} venda(s) · ${brlCurto(r.crm.ganhos_mes_valor)}`} />
        <Kpi rotulo="Funil em aberto" valor={brlCurto(r.crm.pipeline)} detalhe={`${n(r.crm.abertos)} negócio(s) · previsão ${brlCurto(r.crm.ponderado)}`} />
        <Kpi rotulo="Projetos em andamento" valor={n(r.projetos.andamento)} detalhe={`${n(r.projetos.semana)} entrega(s) em 7 dias${r.projetos.atrasados ? ` · ${r.projetos.atrasados} atrasado(s)` : ''}`} tom={r.projetos.atrasados ? 'neg' : undefined} />
        <Kpi rotulo="Tarefas em aberto" valor={n(r.tarefas.abertas)} detalhe={`${n(r.tarefas.atrasadas)} atrasada(s) · ${n(r.tarefas.minhas)} sua(s)`} tom={r.tarefas.atrasadas ? 'neg' : undefined} />
        <Kpi rotulo="Criativos com o cliente" valor={n(r.criativos.cliente)} detalhe={`${n(r.criativos.revisao)} em revisão · ${n(r.criativos.atrasados)} com prazo vencido`} tom={r.criativos.atrasados ? 'neg' : undefined} />
      </div>

      {f && (
        <div className="grid gap-4 lg:grid-cols-[1fr_1.4fr]">
          <div className="grid grid-cols-2 gap-3">
            <Kpi rotulo="Saldo em contas" valor={brlCurto(f.saldo)} tom={f.saldo < 0 ? 'neg' : undefined} />
            <Kpi rotulo="Recebido no mês" valor={brlCurto(f.recebido_mes)} tom="pos" detalhe={pctMeta !== null ? `${pctMeta}% da meta de ${brlCurto(f.meta)}` : `pago ${brlCurto(f.pago_mes)}`} />
            <Kpi rotulo="A receber no mês" valor={brlCurto(f.a_receber_mes)} />
            <Kpi rotulo="Vencido a receber" valor={brlCurto(f.vencido_receber)} tom={f.vencido_receber ? 'neg' : undefined} detalhe={f.vencido_pagar ? `e ${brlCurto(f.vencido_pagar)} a pagar` : undefined} />
            <div className="col-span-2"><Kpi rotulo="Receita recorrente (contratos mensais)" valor={brlCurto(f.mrr)} /></div>
          </div>
          <Painel titulo="Receitas × despesas recebidas/pagas (6 meses)" link="/financeiro?aba=fluxo">
            <Colunas
              grupos={f.serie.map((s) => ({ rotulo: `${MESES[Number(s.mes.slice(5, 7)) - 1]}/${s.mes.slice(2, 4)}`, valores: [Number(s.receita), Number(s.despesa)] }))}
              series={[{ nome: 'Receitas', cor: 'bg-success' }, { nome: 'Despesas', cor: 'bg-destructive' }]}
              formatar={(v) => brl(v)}
            />
          </Painel>
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Painel titulo="Funil comercial (negócios em aberto)" link="/crm">
          <Barras itens={ETAPAS_ABERTAS.map((e) => ({ rotulo: nomeEtapa(e.id), valor: Number(r.crm.por_etapa[e.id] ?? 0) }))} vazio="Nenhum negócio em aberto." />
        </Painel>
        <Painel titulo="Carga da equipe (tarefas em aberto)" link="/tarefas">
          <Barras itens={r.tarefas.carga.slice(0, 8).map((c) => ({ rotulo: nome(c.user_id), valor: c.abertas, detalhe: c.atrasadas ? `${c.atrasadas} atrasada(s)` : undefined }))} vazio="Nenhuma tarefa com responsável." />
        </Painel>
        <Painel titulo="Tráfego pago no mês" link="/trafego">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {[['Campanhas no ar', n(r.trafego.no_ar)], ['Investido', brl(r.trafego.investimento_mes)], ['Leads', n(r.trafego.leads_mes)],
              ['Custo por lead', t.cpl === null ? '—' : brl(Math.round(t.cpl))], ['CTR', t.ctr === null ? '—' : `${t.ctr.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`],
              ['ROAS', t.roas === null ? '—' : `${t.roas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x`]].map(([k, v]) => (
              <div key={k}><dt className="text-[11px] text-muted-foreground">{k}</dt><dd className="font-semibold tabular-nums">{v}</dd></div>
            ))}
          </dl>
        </Painel>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Painel titulo="Seus próximos 7 dias" link="/agenda">
          {!r.proximos.length ? <p className="py-4 text-center text-sm text-muted-foreground">Nada agendado para você.</p> : (
            <ul className="space-y-1.5">
              {r.proximos.map((p) => {
                const atrasada = p.tipo === 'tarefa' && p.quando < new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
                return (
                  <li key={`${p.tipo}-${p.id}`}>
                    <Link to={p.tipo === 'tarefa' ? '/tarefas' : '/agenda'} className="flex items-center gap-2 rounded-md border p-2 text-sm hover:border-primary">
                      {p.tipo === 'tarefa' ? <CheckSquare className="size-4 text-warning" /> : <CalendarDays className="size-4 text-primary" />}
                      <span className="min-w-0 flex-1 truncate">{p.titulo}</span>
                      <span className={atrasada ? 'text-xs font-medium text-destructive' : 'text-xs text-muted-foreground'}>
                        {p.tipo === 'tarefa' ? (atrasada ? `venceu ${data(p.quando)}` : data(p.quando)) : `${data(p.quando.slice(0, 10))} ${p.quando.slice(11, 16)}`}
                      </span>
                    </Link>
                  </li>
                )
              })}
            </ul>
          )}
        </Painel>
        <Painel titulo="Produção do mês">
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
            {[['Tarefas concluídas', n(r.tarefas.concluidas_mes)], ['Criativos em produção', n(r.criativos.producao)], ['Publicados no mês', n(r.criativos.publicados_mes)]].map(([k, v]) => (
              <div key={k}><dt className="text-[11px] text-muted-foreground">{k}</dt><dd className="font-display text-xl font-bold">{v}</dd></div>
            ))}
          </dl>
          <Link to="/relatorios" className="mt-4 flex items-center gap-1 text-xs text-primary hover:underline">Ver relatórios do período <ArrowRight className="size-3" /></Link>
        </Painel>
      </div>
    </div>
  )
}
