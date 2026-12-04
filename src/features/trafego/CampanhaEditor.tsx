import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ClipboardPaste, Download, Loader2, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { chavesCri, listarCriativos } from '@/features/criativos/api'
import { brl, data, hoje, paraCentavos } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { chavesAds, excluirResultado, gravarResultados, listarResultados, mudarStatus, salvarCampanha, type Campanha, type DadosCampanha } from './api'
import { lerResultadosColados, metricas, OBJETIVOS, pendencias, PLATAFORMAS_ADS, secoes, somar, statusCampanha, TIPOS_GOOGLE, type Campo, type PlataformaAds, type StatusCampanha } from './regras'

const ACOES: Partial<Record<StatusCampanha, { para: StatusCampanha; rotulo: string; exigeCompleto?: boolean }[]>> = {
  rascunho: [{ para: 'em_revisao', rotulo: 'Enviar para revisão', exigeCompleto: true }],
  em_revisao: [{ para: 'aprovada', rotulo: 'Aprovar campanha', exigeCompleto: true }, { para: 'rascunho', rotulo: 'Voltar a rascunho' }],
  aprovada: [{ para: 'no_ar', rotulo: 'Marcar como no ar', exigeCompleto: true }, { para: 'rascunho', rotulo: 'Voltar a rascunho' }],
  no_ar: [{ para: 'pausada', rotulo: 'Pausar' }, { para: 'encerrada', rotulo: 'Encerrar' }],
  pausada: [{ para: 'no_ar', rotulo: 'Retomar' }, { para: 'encerrada', rotulo: 'Encerrar' }],
}

export function CampanhaEditor({ campanha, plataforma, onFechar }: { campanha?: Campanha; plataforma: PlataformaAds; onFechar: () => void }) {
  const { org, pode, conta } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const criativos = useQuery({ queryKey: chavesCri.lista(org), queryFn: () => listarCriativos(org) })
  const [id, setId] = useState(campanha?.id)
  const [f, setF] = useState<DadosCampanha>(
    campanha
      ? { client_id: campanha.client_id, creative_id: campanha.creative_id, platform: campanha.platform, name: campanha.name, objective: campanha.objective, campaign_type: campanha.campaign_type, status: campanha.status, budget_type: campanha.budget_type, budget: campanha.budget, start_date: campanha.start_date, end_date: campanha.end_date, ad_account: campanha.ad_account, fields: campanha.fields, owner_id: campanha.owner_id, notes: campanha.notes }
      : { client_id: '', creative_id: null, platform: plataforma, name: '', objective: 'Leads', campaign_type: plataforma === 'google' ? 'Pesquisa' : '', status: 'rascunho', budget_type: 'diario', budget: 0, start_date: hoje(), end_date: null, ad_account: '', fields: plataforma === 'meta' ? { destination: 'Site', placements: 'Automáticos (Advantage+)', gender: 'Todos', format: 'Imagem única', cta: 'Saiba mais', event: 'Lead' } : { language: 'Português', network: 'Somente Pesquisa Google', devices: 'Todos' }, owner_id: conta?.id ?? null, notes: '' },
  )
  const [passo, setPasso] = useState(0)
  const [valorOk, setValorOk] = useState(true)
  const so = !pode.editar
  const sec = useMemo(() => secoes(f.platform, f.campaign_type), [f.platform, f.campaign_type])
  const passos = ['Campanha', ...sec.map((s) => s.titulo), 'Revisão', ...(id ? ['Resultados'] : [])]
  const falta = pendencias({ ...f, client_id: f.client_id })
  const criativosCliente = (criativos.data ?? []).filter((c) => c.client_id === f.client_id && ['aprovado', 'agendado', 'publicado'].includes(c.status))

  const invalidar = () => void qc.invalidateQueries({ queryKey: chavesAds.lista(org) })
  const salvar = useMutation({
    mutationFn: () => salvarCampanha(org, { ...f, name: f.name.trim(), ad_account: f.ad_account.trim() }, id),
    onSuccess: (novoId) => { toast.success(id ? 'Campanha salva.' : 'Rascunho salvo.'); setId(novoId); invalidar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const status = useMutation({
    mutationFn: async (s: StatusCampanha) => { await salvarCampanha(org, f, id); await mudarStatus(id!, s); return s },
    onSuccess: (s) => { setF((x) => ({ ...x, status: s })); toast.success(`Campanha: ${statusCampanha(s).nome}.`); invalidar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const podeSalvar = () => {
    if (!f.client_id) return toast.error('Escolha o cliente.'), false
    if (!f.name.trim()) return toast.error('Dê um nome à campanha.'), false
    if (!valorOk) return toast.error('Orçamento inválido.'), false
    if (f.end_date && f.start_date && f.end_date < f.start_date) return toast.error('O término não pode ser antes do início.'), false
    return true
  }
  const campo = (c: Campo) => {
    const v = f.fields[c.chave] ?? ''
    const set = (x: string) => setF({ ...f, fields: { ...f.fields, [c.chave]: x } })
    const idc = `ad-${c.chave}`
    return (
      <Field key={c.chave} label={c.rotulo} htmlFor={idc} className={c.largo ? 'sm:col-span-2' : undefined} ajuda={c.limite ? `${v.length}/${c.limite}${c.dica ? ` · ${c.dica}` : ''}` : c.dica}>
        {c.tipo === 'opcoes' ? (
          <NativeSelect id={idc} disabled={so} value={v} onChange={(e) => set(e.target.value)}>
            <option value="">Selecionar…</option>
            {c.opcoes!.map((o) => <option key={o}>{o}</option>)}
          </NativeSelect>
        ) : c.tipo === 'longo' ? (
          <Textarea id={idc} disabled={so} rows={3} maxLength={c.limite ?? 5000} value={v} onChange={(e) => set(e.target.value)} />
        ) : (
          <Input id={idc} disabled={so} type={c.tipo === 'url' ? 'url' : 'text'} maxLength={c.limite ?? 1000} value={v} onChange={(e) => set(e.target.value)} placeholder={c.tipo === 'url' ? 'https://' : undefined} />
        )}
      </Field>
    )
  }
  const exportar = () => {
    const nomeCli = clientes.data?.find((c) => c.id === f.client_id)?.company ?? ''
    const blob = new Blob([JSON.stringify({ plataforma: PLATAFORMAS_ADS[f.platform].nome, cliente: nomeCli, ...f, budget_reais: f.budget / 100 }, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${f.platform}-${f.name.trim().replace(/[^\w-]+/g, '_') || 'campanha'}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const st = statusCampanha(f.status)

  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[94vh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {PLATAFORMAS_ADS[f.platform].nome} · {f.name || 'Nova campanha'} <Badge variant={st.variante}>{st.nome}</Badge>
          </DialogTitle>
          <DialogDescription>Rascunho organizado aqui e publicado no gerenciador da plataforma. O sistema não publica anúncios sozinho.</DialogDescription>
        </DialogHeader>
        <nav className="flex flex-wrap gap-1 border-b pb-2" aria-label="Etapas">
          {passos.map((p, i) => (
            <button key={p} onClick={() => setPasso(i)} aria-current={passo === i ? 'step' : undefined}
              className={cn('rounded-md px-3 py-1.5 text-xs', passo === i ? 'bg-primary/10 font-medium text-primary' : 'text-muted-foreground hover:bg-muted')}>
              {i + 1}. {p}
            </button>
          ))}
        </nav>

        {passo === 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nome da campanha" htmlFor="ad-nome" className="sm:col-span-2" obrigatorio>
              <Input id="ad-nome" disabled={so} maxLength={200} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Captação de leads — Dezembro" />
            </Field>
            <Field label="Cliente" htmlFor="ad-cli" obrigatorio>
              <NativeSelect id="ad-cli" disabled={so || !!id} value={f.client_id} onChange={(e) => setF({ ...f, client_id: e.target.value, creative_id: null })}>
                <option value="">Escolha…</option>
                {clientes.data?.filter((c) => c.active || c.id === f.client_id).map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
              </NativeSelect>
            </Field>
            <Field label="ID da conta de anúncios" htmlFor="ad-conta">
              <Input id="ad-conta" disabled={so} maxLength={60} value={f.ad_account} onChange={(e) => setF({ ...f, ad_account: e.target.value })} placeholder={f.platform === 'meta' ? 'act_…' : '000-000-0000'} />
            </Field>
            <Field label="Objetivo" htmlFor="ad-obj">
              <NativeSelect id="ad-obj" disabled={so} value={f.objective} onChange={(e) => setF({ ...f, objective: e.target.value })}>
                {OBJETIVOS[f.platform].map((o) => <option key={o}>{o}</option>)}
              </NativeSelect>
            </Field>
            {f.platform === 'google' && (
              <Field label="Tipo de campanha" htmlFor="ad-tipo">
                <NativeSelect id="ad-tipo" disabled={so} value={f.campaign_type} onChange={(e) => setF({ ...f, campaign_type: e.target.value })}>
                  {TIPOS_GOOGLE.map((o) => <option key={o}>{o}</option>)}
                </NativeSelect>
              </Field>
            )}
            <Field label="Orçamento" htmlFor="ad-orc" obrigatorio>
              <div className="flex gap-2">
                <NativeSelect className="w-32" disabled={so} value={f.budget_type} onChange={(e) => setF({ ...f, budget_type: e.target.value as DadosCampanha['budget_type'] })} aria-label="Tipo de orçamento">
                  <option value="diario">Diário</option>
                  <option value="total">Total</option>
                </NativeSelect>
                <div className="flex-1"><CampoDinheiro id="ad-orc" disabled={so} valor={f.budget} invalido={!valorOk} onChange={(c) => { setValorOk(c !== null); if (c !== null) setF({ ...f, budget: c }) }} /></div>
              </div>
            </Field>
            <Field label="Início" htmlFor="ad-ini"><Input id="ad-ini" disabled={so} type="date" value={f.start_date ?? ''} onChange={(e) => setF({ ...f, start_date: e.target.value || null })} /></Field>
            <Field label="Término (opcional)" htmlFor="ad-fim"><Input id="ad-fim" disabled={so} type="date" value={f.end_date ?? ''} onChange={(e) => setF({ ...f, end_date: e.target.value || null })} /></Field>
            <Field label="Responsável" htmlFor="ad-resp">
              <NativeSelect id="ad-resp" disabled={so} value={f.owner_id ?? ''} onChange={(e) => setF({ ...f, owner_id: e.target.value || null })}>
                <option value="">Ninguém</option>
                {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Criativo aprovado" htmlFor="ad-cri" ajuda="Só aparecem criativos aprovados deste cliente.">
              <NativeSelect id="ad-cri" disabled={so || !f.client_id} value={f.creative_id ?? ''} onChange={(e) => setF({ ...f, creative_id: e.target.value || null })}>
                <option value="">Nenhum</option>
                {criativosCliente.map((c) => <option key={c.id} value={c.id}>{c.name} (v{c.current_version})</option>)}
              </NativeSelect>
            </Field>
            <Field label="Observações" htmlFor="ad-obs" className="sm:col-span-2">
              <Textarea id="ad-obs" disabled={so} rows={2} maxLength={5000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
            </Field>
          </div>
        )}

        {passo > 0 && passo <= sec.length && <div className="grid gap-3 sm:grid-cols-2">{sec[passo - 1].campos.map(campo)}</div>}

        {passo === sec.length + 1 && (
          <div className="space-y-4">
            {falta.length ? (
              <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
                <p className="flex items-center gap-2 font-medium"><AlertTriangle className="size-4 text-warning" /> Falta preencher ({falta.length})</p>
                <ul className="mt-1 list-inside list-disc text-muted-foreground">{falta.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            ) : (
              <p className="flex items-center gap-2 rounded-md border border-success/30 bg-success/5 p-3 text-sm"><CheckCircle2 className="size-4 text-success" /> Rascunho completo: pronto para revisão e para subir na plataforma.</p>
            )}
            <dl className="grid gap-x-4 gap-y-1.5 rounded-md border p-3 text-sm sm:grid-cols-2">
              {[['Cliente', clientes.data?.find((c) => c.id === f.client_id)?.company ?? '—'], ['Objetivo', f.objective], ['Tipo', f.campaign_type || '—'],
                ['Orçamento', `${brl(f.budget)} ${f.budget_type === 'diario' ? 'por dia' : 'no total'}`], ['Período', `${data(f.start_date)} a ${f.end_date ? data(f.end_date) : 'sem término'}`], ['Conta', f.ad_account || '—'],
              ].map(([k, v]) => <div key={k}><dt className="inline text-muted-foreground">{k}: </dt><dd className="inline">{v}</dd></div>)}
            </dl>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={exportar}><Download /> Baixar rascunho (JSON)</Button>
              {pode.editar && id && (ACOES[f.status] ?? []).map((a) => (
                <Button key={a.para} variant={a.exigeCompleto ? 'default' : 'outline'} disabled={status.isPending || (a.exigeCompleto && falta.length > 0)}
                  title={a.exigeCompleto && falta.length ? 'Complete o rascunho primeiro' : undefined}
                  onClick={() => podeSalvar() && status.mutate(a.para)}>
                  {status.isPending && <Loader2 className="animate-spin" />} {a.rotulo}
                </Button>
              ))}
            </div>
            {!id && <p className="text-xs text-muted-foreground">Salve o rascunho para mudar a situação e lançar resultados.</p>}
          </div>
        )}

        {id && passo === sec.length + 2 && <Resultados campanhaId={id} />}

        {pode.editar && passo <= sec.length + 1 && (
          <div className="flex justify-between gap-2 border-t pt-3">
            <Button variant="ghost" disabled={passo === 0} onClick={() => setPasso(passo - 1)}>Voltar</Button>
            <div className="flex gap-2">
              <Button variant="outline" disabled={salvar.isPending} onClick={() => podeSalvar() && salvar.mutate()}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
              {passo < sec.length + 1 && <Button onClick={() => setPasso(passo + 1)}>Avançar</Button>}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function Resultados({ campanhaId }: { campanhaId: string }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesAds.resultados(campanhaId), queryFn: () => listarResultados(campanhaId) })
  const [dia, setDia] = useState(hoje())
  const [valores, setValores] = useState({ spend: '', impressions: '', clicks: '', leads: '', sales: '', revenue: '' })
  const [colar, setColar] = useState(false)
  const [texto, setTexto] = useState('')
  const invalidar = () => { void qc.invalidateQueries({ queryKey: chavesAds.resultados(campanhaId) }); void qc.invalidateQueries({ queryKey: chavesAds.lista(org) }) }
  const gravar = useMutation({
    mutationFn: (linhas: Parameters<typeof gravarResultados>[2]) => gravarResultados(org, campanhaId, linhas),
    onSuccess: (_, l) => { toast.success(l.length === 1 ? 'Resultado do dia salvo.' : `${l.length} dias importados.`); invalidar(); setTexto(''); setColar(false) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({ mutationFn: excluirResultado, onSuccess: invalidar, onError: (e) => toast.error(mensagemErro(e)) })
  const lista = q.data ?? []
  const t = somar(lista)
  const m = metricas(t)
  const pct = (v: number | null) => (v === null ? '—' : `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`)
  const din = (v: number | null) => (v === null ? '—' : brl(Math.round(v)))

  const lancarDia = () => {
    const spend = paraCentavos(valores.spend || '0'), revenue = paraCentavos(valores.revenue || '0')
    const n = (s: string) => (s.trim() === '' ? 0 : /^\d+$/.test(s.replace(/\./g, '')) ? Number(s.replace(/\./g, '')) : NaN)
    const [impressions, clicks, leads, sales] = [n(valores.impressions), n(valores.clicks), n(valores.leads), n(valores.sales)]
    if (spend === null || revenue === null || [impressions, clicks, leads, sales].some(Number.isNaN)) return toast.error('Confira os números.')
    if (dia > hoje()) return toast.error('Não lance resultados de datas futuras.')
    if (impressions > 0 && clicks > impressions) return toast.error('Mais cliques que impressões.')
    gravar.mutate([{ day: dia, spend, impressions, clicks, leads, sales, revenue }])
    setValores({ spend: '', impressions: '', clicks: '', leads: '', sales: '', revenue: '' })
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
        {[['Investido', brl(t.spend)], ['Impressões', t.impressions.toLocaleString('pt-BR')], ['Cliques', t.clicks.toLocaleString('pt-BR')], ['CTR', pct(m.ctr)],
          ['Leads', t.leads.toLocaleString('pt-BR')], ['CPL', din(m.cpl)], ['ROAS', m.roas === null ? '—' : `${m.roas.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}x`]].map(([r, v]) => (
          <div key={r} className="rounded-md border p-2.5"><div className="text-[11px] text-muted-foreground">{r}</div><div className="font-semibold tabular-nums">{v}</div></div>
        ))}
      </div>
      {pode.editar && (
        <div className="space-y-2 rounded-md border p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium">Lançar resultado do dia</p>
            <Button size="sm" variant="ghost" onClick={() => setColar(!colar)}><ClipboardPaste /> Colar da planilha</Button>
          </div>
          {colar ? (
            <div className="space-y-2">
              <Textarea rows={5} value={texto} onChange={(e) => setTexto(e.target.value)} className="font-mono text-xs"
                placeholder={'data;investimento;impressões;cliques;leads;vendas;receita\n01/12/2026;150,00;12000;340;18;2;900,00'} />
              <Button size="sm" disabled={!texto.trim() || gravar.isPending} onClick={() => {
                const r = lerResultadosColados(texto)
                r.erros.forEach((e) => toast.error(e))
                const futuras = r.linhas.filter((l) => l.day > hoje())
                if (futuras.length) return toast.error('Há linhas com datas futuras.')
                if (r.linhas.length) gravar.mutate(r.linhas)
              }}>Importar (substitui os dias que já existem)</Button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
              <Input type="date" max={hoje()} value={dia} onChange={(e) => setDia(e.target.value)} aria-label="Dia" className="col-span-2 sm:col-span-1 lg:col-span-1" />
              {([['spend', 'Investido R$'], ['impressions', 'Impressões'], ['clicks', 'Cliques'], ['leads', 'Leads'], ['sales', 'Vendas'], ['revenue', 'Receita R$']] as const).map(([k, r]) => (
                <Input key={k} inputMode="decimal" placeholder={r} aria-label={r} value={valores[k]} onChange={(e) => setValores({ ...valores, [k]: e.target.value })} />
              ))}
              <Button disabled={gravar.isPending} onClick={lancarDia}><Plus /> Salvar</Button>
            </div>
          )}
        </div>
      )}
      {!!lista.length && (
        <div className="overflow-x-auto rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                {['Dia', 'Investido', 'Impressões', 'Cliques', 'CTR', 'Leads', 'CPL', 'Receita', ''].map((h) => <TableHead key={h} className={h && h !== 'Dia' ? 'text-right' : ''}>{h}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {lista.map((r) => {
                const mm = metricas(r)
                return (
                  <TableRow key={r.id}>
                    <TableCell>{data(r.day)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(r.spend)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.impressions.toLocaleString('pt-BR')}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.clicks.toLocaleString('pt-BR')}</TableCell>
                    <TableCell className="text-right tabular-nums">{pct(mm.ctr)}</TableCell>
                    <TableCell className="text-right tabular-nums">{r.leads}</TableCell>
                    <TableCell className="text-right tabular-nums">{din(mm.cpl)}</TableCell>
                    <TableCell className="text-right tabular-nums">{brl(r.revenue)}</TableCell>
                    <TableCell className="text-right">
                      {pode.editar && <button aria-label="Excluir dia" className="text-muted-foreground hover:text-destructive" onClick={() => window.confirm(`Excluir o resultado de ${data(r.day)}?`) && excluir.mutate(r.id)}><Trash2 className="size-4" /></button>}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  )
}
