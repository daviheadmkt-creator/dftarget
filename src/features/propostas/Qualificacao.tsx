import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { FileText, Flame, Loader2, Plus, Snowflake, Target, ThermometerSun, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, type Negocio } from '@/features/crm/api'
import { brl, brlCurto, dataHora, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { chavesProp, excluirMeta, listarPropostas, progressoMetas, salvarMeta, salvarQualificacao } from './api'
import { avaliarDiagnostico, BANT, DIAGNOSTICO, numeroProposta, pontuacaoBant, progressoMeta, SITUACOES_PROPOSTA, situacaoExibida, type ChaveBant } from './regras'

export type QualificacaoNegocio = Partial<Record<ChaveBant, boolean | null>> & {
  temperature?: 'frio' | 'morno' | 'quente' | null
  diagnostic?: Record<string, string>
  diagnostic_score?: number | null
  diagnostic_at?: string | null
}

const TEMPERATURAS = [
  { id: 'frio', nome: 'Frio', icone: Snowflake, cor: 'text-info' },
  { id: 'morno', nome: 'Morno', icone: ThermometerSun, cor: 'text-warning' },
  { id: 'quente', nome: 'Quente', icone: Flame, cor: 'text-destructive' },
] as const

export function Temperatura({ t }: { t: QualificacaoNegocio['temperature'] }) {
  const x = TEMPERATURAS.find((y) => y.id === t)
  if (!x) return null
  return <span className={cn('inline-flex items-center gap-0.5 text-[11px] font-medium', x.cor)} title={`Lead ${x.nome.toLowerCase()}`}><x.icone className="size-3" />{x.nome}</span>
}

/** Aba de qualificação do negócio: BANT, temperatura e diagnóstico pontuado. */
export function Qualificacao({ negocio, somenteLeitura }: { negocio: Negocio & QualificacaoNegocio; somenteLeitura: boolean }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const [bant, setBant] = useState<Partial<Record<ChaveBant, boolean | null>>>(Object.fromEntries(BANT.map((b) => [b.chave, negocio[b.chave] ?? null])))
  const [temp, setTemp] = useState(negocio.temperature ?? null)
  const [resp, setResp] = useState<Record<string, string>>(negocio.diagnostic ?? {})
  const aval = avaliarDiagnostico(resp)
  const salvar = useMutation({
    mutationFn: () => salvarQualificacao(negocio.id, { ...bant, temperature: temp, diagnostic: resp, diagnostic_score: aval?.score ?? null }),
    onSuccess: () => { toast.success('Qualificação salva.'); void qc.invalidateQueries({ queryKey: chavesCrm.negocios(org) }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const b = pontuacaoBant(bant)
  return (
    <div className="space-y-5 pt-3">
      <section className="space-y-2">
        <p className="flex items-center justify-between text-sm font-medium">Qualificação (BANT) {b !== null && <Badge variant={b >= 75 ? 'success' : b >= 50 ? 'info' : 'neutral'}>{b}/100</Badge>}</p>
        {BANT.map((x) => (
          <div key={x.chave} className="flex items-center justify-between gap-2 rounded-md border bg-card p-2 text-sm">
            <span><b>{x.nome}:</b> <span className="text-muted-foreground">{x.pergunta}</span></span>
            <div className="flex shrink-0 gap-1">
              {[[true, 'Sim'], [false, 'Não'], [null, '?']].map(([v, r]) => (
                <button key={String(r)} type="button" disabled={somenteLeitura} onClick={() => setBant({ ...bant, [x.chave]: v as boolean | null })}
                  className={cn('rounded px-2 py-0.5 text-xs', bant[x.chave] === v ? (v === true ? 'bg-success text-white' : v === false ? 'bg-destructive text-white' : 'bg-muted-foreground text-white') : 'bg-muted')}>{String(r)}</button>
              ))}
            </div>
          </div>
        ))}
      </section>
      <section className="space-y-2">
        <p className="text-sm font-medium">Temperatura do lead</p>
        <div className="flex gap-2">
          {TEMPERATURAS.map((t) => (
            <button key={t.id} type="button" disabled={somenteLeitura} onClick={() => setTemp(temp === t.id ? null : t.id)}
              className={cn('flex items-center gap-1 rounded-md border px-3 py-1.5 text-sm', temp === t.id ? 'border-primary bg-primary/10 font-medium' : 'bg-card')}>
              <t.icone className={cn('size-4', t.cor)} /> {t.nome}
            </button>
          ))}
        </div>
      </section>
      <section className="space-y-2">
        <p className="flex items-center justify-between text-sm font-medium">
          Diagnóstico do lead
          {aval && <span className="text-xs font-normal">{aval.score}/100 · sugere <b>{aval.temperatura}</b> · {aval.respondidas}/{aval.total} respondidas</span>}
        </p>
        {DIAGNOSTICO.map((p) => (
          <label key={p.chave} className="grid gap-1 text-sm">
            <span className="text-muted-foreground">{p.pergunta}</span>
            <NativeSelect disabled={somenteLeitura} value={resp[p.chave] ?? ''} onChange={(e) => setResp({ ...resp, [p.chave]: e.target.value })}>
              <option value="">—</option>
              {p.opcoes.map((o) => <option key={o.texto}>{o.texto}</option>)}
            </NativeSelect>
          </label>
        ))}
        {negocio.diagnostic_at && <p className="text-[11px] text-muted-foreground">Último diagnóstico: {dataHora(negocio.diagnostic_at)}</p>}
      </section>
      {!somenteLeitura && (
        <div className="flex flex-wrap gap-2">
          <Button disabled={salvar.isPending} onClick={() => salvar.mutate()}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar qualificação</Button>
          {aval && aval.temperatura !== temp && <Button variant="outline" onClick={() => setTemp(aval.temperatura)}>Usar temperatura sugerida</Button>}
        </div>
      )}
    </div>
  )
}

/** Propostas ligadas ao negócio (aba no CRM). */
export function PropostasDoNegocio({ negocio, onNova }: { negocio: Negocio; onNova: () => void }) {
  const { org, pode } = useAuth()
  const q = useQuery({ queryKey: chavesProp.lista(org), queryFn: () => listarPropostas(org) })
  const lista = (q.data ?? []).filter((p) => p.deal_id === negocio.id || (negocio.client_id && p.client_id === negocio.client_id))
  const dia = hoje()
  return (
    <div className="space-y-3 pt-3">
      {pode.editar && <Button size="sm" onClick={onNova}><FileText /> Nova proposta para este lead</Button>}
      {!lista.length ? <p className="text-sm text-muted-foreground">Nenhuma proposta ainda.</p> : (
        <ul className="space-y-1.5">
          {lista.map((p) => {
            const s = SITUACOES_PROPOSTA[situacaoExibida(p, dia)]
            return (
              <li key={p.id} className="flex items-center gap-2 rounded-md border bg-card p-2.5 text-sm">
                <span className="text-xs text-muted-foreground">{numeroProposta(p.number)}</span>
                <span className="min-w-0 flex-1 truncate">{p.title}</span>
                <span className="text-xs tabular-nums">{p.total_monthly ? `${brlCurto(p.total_monthly)}/mês` : ''}{p.total_monthly && p.total_once ? ' + ' : ''}{p.total_once ? brlCurto(p.total_once) : ''}</span>
                <Badge variant={s.variante}>{s.nome}</Badge>
              </li>
            )
          })}
        </ul>
      )}
      <p className="text-[11px] text-muted-foreground">Abra em Propostas para editar, enviar o link ou ver o aceite.</p>
    </div>
  )
}

/** Painel de metas do mês no CRM. */
export function MetasComerciais() {
  const { org, pode } = useAuth()
  const { nome } = useEquipe()
  const [aberto, setAberto] = useState(false)
  const mes = hoje().slice(0, 7)
  const q = useQuery({ queryKey: chavesProp.metas(org, mes), queryFn: () => progressoMetas(org, mes) })
  const metas = q.data ?? []
  if (!metas.length && !pode.administrar) return null
  return (
    <section className="rounded-lg bg-card p-4 shadow-card">
      <div className="mb-3 flex items-center justify-between">
        <p className="flex items-center gap-2 text-sm font-medium"><Target className="size-4 text-primary" /> Metas comerciais do mês</p>
        {pode.administrar && <Button size="sm" variant="outline" onClick={() => setAberto(true)}>Definir metas</Button>}
      </div>
      {!metas.length ? <p className="text-sm text-muted-foreground">Nenhuma meta definida para este mês.</p> : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {metas.map((m) => {
            const pv = progressoMeta(m.valor, m.target_value), pg = progressoMeta(m.ganhos, m.target_deals), pl = progressoMeta(m.leads, m.target_leads)
            return (
              <div key={m.id} className="space-y-2 rounded-md border p-3 text-sm">
                <p className="font-medium">{m.user_id ? nome(m.user_id) : 'Equipe'}</p>
                {[[`Vendas: ${brlCurto(m.valor)} de ${brlCurto(m.target_value)}`, pv], [`Contratos: ${m.ganhos} de ${m.target_deals}`, pg], [`Leads: ${m.leads} de ${m.target_leads}`, pl]]
                  .filter(([, p]) => p !== null).map(([r, p]) => (
                    <div key={String(r)}>
                      <div className="flex justify-between text-xs"><span>{String(r)}</span><span className="tabular-nums">{String(p)}%</span></div>
                      <div className="mt-1 h-1.5 rounded-full bg-muted"><div className={cn('h-full rounded-full', Number(p) >= 100 ? 'bg-success' : 'bg-primary')} style={{ width: `${Math.min(100, Number(p))}%` }} /></div>
                    </div>
                  ))}
              </div>
            )
          })}
        </div>
      )}
      {aberto && <MetasDialog mes={mes} metas={metas} onFechar={() => setAberto(false)} />}
    </section>
  )
}

function MetasDialog({ mes, metas, onFechar }: { mes: string; metas: Awaited<ReturnType<typeof progressoMetas>>; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const { ativos, nome } = useEquipe()
  const [novo, setNovo] = useState({ user_id: '', target_value: 0, target_deals: '', target_leads: '' })
  const inval = () => void qc.invalidateQueries({ queryKey: chavesProp.metas(org, mes) })
  const salvar = useMutation({
    mutationFn: () => salvarMeta(org, mes, { user_id: novo.user_id || null, target_value: novo.target_value, target_deals: Number(novo.target_deals || 0), target_leads: Number(novo.target_leads || 0) }),
    onSuccess: () => { setNovo({ user_id: '', target_value: 0, target_deals: '', target_leads: '' }); inval() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({ mutationFn: excluirMeta, onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Metas de {mes.slice(5)}/{mes.slice(0, 4)}</DialogTitle>
          <DialogDescription>Meta da equipe (todos) e, se quiser, por pessoa. O realizado conta vendas ganhas e leads criados no mês.</DialogDescription></DialogHeader>
        <ul className="space-y-1.5">
          {metas.map((m) => (
            <li key={m.id} className="flex items-center justify-between rounded-md border p-2 text-sm">
              <span>{m.user_id ? nome(m.user_id) : 'Equipe'} · {brl(m.target_value)} · {m.target_deals} contrato(s) · {m.target_leads} lead(s)</span>
              <button aria-label="Excluir meta" className="text-muted-foreground hover:text-destructive" onClick={() => excluir.mutate(m.id)}><Trash2 className="size-4" /></button>
            </li>
          ))}
        </ul>
        <form id="form-meta" className="grid gap-2 border-t pt-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); salvar.mutate() }}>
          <NativeSelect value={novo.user_id} onChange={(e) => setNovo({ ...novo, user_id: e.target.value })} aria-label="Para quem">
            <option value="">Equipe toda</option>
            {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
          </NativeSelect>
          <CampoDinheiro valor={novo.target_value} onChange={(c) => c !== null && setNovo({ ...novo, target_value: c })} />
          <Input type="number" min={0} placeholder="Contratos fechados" value={novo.target_deals} onChange={(e) => setNovo({ ...novo, target_deals: e.target.value })} />
          <Input type="number" min={0} placeholder="Leads novos" value={novo.target_leads} onChange={(e) => setNovo({ ...novo, target_leads: e.target.value })} />
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Fechar</Button>
          <Button type="submit" form="form-meta" disabled={salvar.isPending}><Plus /> Adicionar meta</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
