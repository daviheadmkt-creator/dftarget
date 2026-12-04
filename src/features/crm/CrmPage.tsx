import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarCheck, CheckCircle2, Circle, Columns3, Linkedin, List, Mail, MessageCircle, Pencil, Phone, Plus, Search, Trash2, Trophy, XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { MotivoDialog } from '@/components/common/MotivoDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogDescription, DialogTitle, SheetContent } from '@/components/ui/dialog'
import { Input, NativeSelect } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { brlCurto, data, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { atualizarNegocio, chavesCrm, excluirNegocio, listarNegocios, marcarPasso, type Negocio } from './api'
import { MOTIVOS_PERDA, NegocioEditor } from './NegocioEditor'
import { ETAPAS, ETAPAS_ABERTAS, indicadores, nomeEtapa, proximoPasso, situacaoPasso, type Canal, type Etapa } from './regras'
import { MetasComerciais, Temperatura } from '@/features/propostas/Qualificacao'

const ICONE_CANAL: Record<Canal, typeof Mail> = { 'E-mail': Mail, WhatsApp: MessageCircle, Ligação: Phone, LinkedIn: Linkedin, Reunião: CalendarCheck }
const sufixo = (n: Negocio) => (n.billing === 'mensal' ? '/mês' : ' pontual')

export function CrmPage() {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos, nome } = useEquipe()
  const q = useQuery({ queryKey: chavesCrm.negocios(org), queryFn: () => listarNegocios(org) })
  const [busca, setBusca] = useState('')
  const [dono, setDono] = useState('')
  const [visao, setVisao] = useState<'quadro' | 'lista'>('quadro')
  const [abertoId, setAbertoId] = useState<string | null>(null)
  const [editor, setEditor] = useState<{ negocio?: Negocio } | null>(null)
  const [perder, setPerder] = useState<Negocio | null>(null)
  const [arrastando, setArrastando] = useState<Etapa | null>(null)
  const dia = hoje()

  const mover = useMutation({
    mutationFn: (v: { n: Negocio; stage: Etapa; motivo?: string }) => atualizarNegocio(v.n.id, { stage: v.stage, ...(v.motivo ? { lost_reason: v.motivo } : {}) }),
    onSuccess: (_r, v) => {
      if (v.stage === 'ganho') toast.success(`${v.n.company} agora é cliente!`)
      void qc.invalidateQueries({ queryKey: chavesCrm.negocios(org) })
      void qc.invalidateQueries({ queryKey: chavesCrm.clientes(org) })
      void qc.invalidateQueries({ queryKey: chavesCrm.detalhe(v.n.id) })
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const passo = useMutation({
    mutationFn: (v: { id: string; feito: boolean }) => marcarPasso(v.id, v.feito),
    onSuccess: () => void qc.invalidateQueries({ queryKey: chavesCrm.negocios(org) }),
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({
    mutationFn: excluirNegocio,
    onSuccess: () => {
      toast.success('Negócio excluído.')
      setAbertoId(null)
      void qc.invalidateQueries({ queryKey: chavesCrm.negocios(org) })
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  function moverPara(n: Negocio, stage: Etapa) {
    if (!pode.editar || n.stage === stage) return
    if (stage === 'perdido') return setPerder(n)
    mover.mutate({ n, stage })
  }

  const negocios = q.data ?? []
  const filtrados = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return negocios.filter(
      (n) => (!dono || n.owner_id === dono) && (!t || [n.title, n.company, n.contact_name, n.service, n.email].some((v) => v.toLowerCase().includes(t))),
    )
  }, [negocios, busca, dono])
  const kpi = indicadores(filtrados, dia)
  const aberto = negocios.find((n) => n.id === abertoId) ?? null

  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />

  return (
    <div className="space-y-4">
      <PageHeader
        titulo="Funil de vendas"
        descricao="Prospects seguem a cadência até a venda ser ganha — só então viram clientes."
        acoes={pode.editar && <Button onClick={() => setEditor({})}><Plus /> Novo negócio</Button>}
      />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          ['Em prospecção', String(kpi.abertos)],
          ['Valor no funil', brlCurto(kpi.valorFunil)],
          ['Previsão ponderada', brlCurto(kpi.previsao)],
          ['Ganhos no mês', `${kpi.ganhosMes} · ${brlCurto(kpi.mrrGanhoMes)}/mês`],
          ['Cadências para hoje', String(kpi.cadenciasHoje)],
        ].map(([r, v]) => (
          <div key={r} className="rounded-lg bg-card p-4 shadow-card">
            <div className="text-xs text-muted-foreground">{r}</div>
            <div className="mt-1 font-display text-lg font-bold">{v}</div>
          </div>
        ))}
      </div>

      <MetasComerciais />

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1 sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input className="pl-9" placeholder="Buscar empresa, contato, serviço…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <NativeSelect className="w-48" value={dono} onChange={(e) => setDono(e.target.value)} aria-label="Responsável">
          <option value="">Todos os responsáveis</option>
          {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
        </NativeSelect>
        <span className="text-xs text-muted-foreground">Conversão: {kpi.taxaConversao}%</span>
        <div className="ml-auto flex rounded-lg border bg-card p-0.5">
          <button onClick={() => setVisao('quadro')} className={cn('flex items-center gap-1 rounded-md px-2.5 py-1 text-xs', visao === 'quadro' && 'bg-primary text-white')}><Columns3 className="size-3.5" /> Quadro</button>
          <button onClick={() => setVisao('lista')} className={cn('flex items-center gap-1 rounded-md px-2.5 py-1 text-xs', visao === 'lista' && 'bg-primary text-white')}><List className="size-3.5" /> Lista</button>
        </div>
      </div>

      {q.isLoading ? (
        <Carregando />
      ) : negocios.length === 0 ? (
        <div className="rounded-lg bg-card shadow-card">
          <Vazio titulo="Nenhum negócio no funil" descricao="Cadastre o primeiro lead para começar a cadência de prospecção." acao={pode.editar && <Button onClick={() => setEditor({})}><Plus /> Novo negócio</Button>} />
        </div>
      ) : visao === 'quadro' ? (
        <div className="flex gap-3 overflow-x-auto pb-3">
          {ETAPAS.map((s) => {
            const itens = filtrados.filter((n) => n.stage === s.id)
            return (
              <div
                key={s.id}
                onDragOver={(e) => { if (pode.editar) { e.preventDefault(); setArrastando(s.id) } }}
                onDragLeave={() => setArrastando(null)}
                onDrop={(e) => {
                  setArrastando(null)
                  const n = negocios.find((x) => x.id === e.dataTransfer.getData('text/plain'))
                  if (n) moverPara(n, s.id)
                }}
                className={cn('flex w-64 shrink-0 flex-col rounded-lg bg-muted/60', arrastando === s.id && 'ring-2 ring-primary')}
              >
                <div className={cn(s.cor, 'rounded-t-lg px-3 py-2 text-white')}>
                  <div className="flex justify-between text-sm font-medium"><span>{s.nome}</span><span>{itens.length}</span></div>
                  <div className="text-xs opacity-80">{brlCurto(itens.reduce((a, n) => a + n.value, 0))}</div>
                </div>
                <div className="flex min-h-40 flex-col gap-2 p-2">
                  {itens.map((n) => <CartaoNegocio key={n.id} n={n} dia={dia} arrastavel={pode.editar} responsavel={nome(n.owner_id)} onAbrir={() => setAbertoId(n.id)} />)}
                </div>
              </div>
            )
          })}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg bg-card shadow-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Negócio</TableHead><TableHead>Etapa</TableHead><TableHead>Responsável</TableHead><TableHead>Próximo passo</TableHead>
                <TableHead>Previsão</TableHead><TableHead className="text-right">Valor</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtrados.map((n) => {
                const p = proximoPasso(n.cadence_start, n.steps)
                return (
                  <TableRow key={n.id} className="cursor-pointer" onClick={() => setAbertoId(n.id)}>
                    <TableCell><div className="font-medium">{n.company}</div><div className="text-xs text-muted-foreground">{n.title}</div></TableCell>
                    <TableCell><Badge variant={n.stage === 'ganho' ? 'success' : n.stage === 'perdido' ? 'danger' : 'default'}>{nomeEtapa(n.stage)}</Badge></TableCell>
                    <TableCell>{nome(n.owner_id)}</TableCell>
                    <TableCell className={cn('text-xs', p && p.vence < dia && 'text-destructive')}>{p && n.stage !== 'ganho' && n.stage !== 'perdido' ? `${data(p.vence)} · ${p.title}` : '—'}</TableCell>
                    <TableCell>{data(n.expected_close)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{brlCurto(n.value)}<span className="text-xs text-muted-foreground">{sufixo(n)}</span></TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}

      <Dialog open={!!aberto} onOpenChange={(v) => !v && setAbertoId(null)}>
        <SheetContent side="right" className="p-5">
          {aberto && (
            <div className="space-y-5">
              <div className="pr-8">
                <DialogTitle className="font-display text-xl font-bold">{aberto.company}</DialogTitle>
                <DialogDescription className="text-sm text-muted-foreground">
                  {[aberto.contact_name, aberto.phone, aberto.source && `Origem: ${aberto.source}`].filter(Boolean).join(' · ') || aberto.title}
                </DialogDescription>
              </div>
              <Button variant="outline" className="w-full" onClick={() => { setEditor({ negocio: aberto }); setAbertoId(null) }}>
                <Pencil /> {pode.editar ? 'Abrir negócio (atividades, comentários, histórico)' : 'Ver detalhes'}
              </Button>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
                <div><dt className="text-[11px] text-muted-foreground">Valor</dt><dd className="font-semibold text-primary">{brlCurto(aberto.value)}{sufixo(aberto)}</dd></div>
                <div><dt className="text-[11px] text-muted-foreground">Responsável</dt><dd>{nome(aberto.owner_id)}</dd></div>
                <div><dt className="text-[11px] text-muted-foreground">Previsão de fechamento</dt><dd>{data(aberto.expected_close)}</dd></div>
                <div><dt className="text-[11px] text-muted-foreground">Probabilidade</dt><dd>{aberto.probability}%</dd></div>
                <div><dt className="text-[11px] text-muted-foreground">Atividades pendentes</dt><dd>{aberto.pendentes}</dd></div>
                <div><dt className="text-[11px] text-muted-foreground">Etapa</dt><dd>{nomeEtapa(aberto.stage)}</dd></div>
              </dl>
              {aberto.stage === 'perdido' && <p className="text-sm text-destructive">Motivo da perda: {aberto.lost_reason}</p>}
              {pode.editar && aberto.stage !== 'ganho' && (
                <div>
                  <p className="mb-2 text-xs text-muted-foreground">Mover para</p>
                  <div className="flex flex-wrap gap-1.5">
                    {ETAPAS_ABERTAS.map((s) => (
                      <button key={s.id} disabled={mover.isPending} onClick={() => moverPara(aberto, s.id)} className={cn('rounded-md border px-2 py-1 text-xs', aberto.stage === s.id ? 'border-primary bg-primary text-white' : 'bg-card hover:border-primary')}>
                        {s.nome}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {aberto.steps.length > 0 && (
                <div>
                  <div className="mb-2 flex items-center justify-between text-sm font-medium">
                    Cadência <span className="text-xs text-muted-foreground">{aberto.steps.filter((s) => s.done_at).length}/{aberto.steps.length}</span>
                  </div>
                  <ol className="space-y-1.5">
                    {aberto.steps.map((s) => {
                      const I = ICONE_CANAL[s.channel]
                      const sit = situacaoPasso(aberto.cadence_start, s, dia)
                      return (
                        <li key={s.id}>
                          <button disabled={!pode.editar || passo.isPending} onClick={() => passo.mutate({ id: s.id, feito: !s.done_at })} className="flex w-full items-center gap-3 rounded-md border bg-card p-2.5 text-left text-sm hover:border-primary">
                            {s.done_at ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4 text-muted-foreground" />}
                            <span className="w-10 text-xs font-semibold text-muted-foreground">D+{s.day}</span>
                            <I className="size-4 text-primary" />
                            <span className={cn('flex-1', s.done_at && 'text-muted-foreground line-through')}>{s.title}</span>
                            {sit === 'atrasado' && <span className="text-[11px] text-destructive">atrasado</span>}
                            {sit === 'hoje' && <span className="text-[11px] text-warning">hoje</span>}
                          </button>
                        </li>
                      )
                    })}
                  </ol>
                </div>
              )}
              {pode.editar && (
                <div className="grid grid-cols-2 gap-2">
                  {aberto.stage === 'ganho' ? (
                    <Button variant="outline" className="col-span-2" onClick={() => window.confirm('Reabrir a venda? O cliente ficará inativo até ser ganha de novo.') && moverPara(aberto, 'negociacao')}>
                      Reabrir negociação
                    </Button>
                  ) : (
                    <>
                      <Button className="bg-success text-white hover:bg-success/90" disabled={mover.isPending} onClick={() => moverPara(aberto, 'ganho')}><Trophy /> Venda ganha</Button>
                      <Button variant="outline" className="text-destructive" disabled={mover.isPending || aberto.stage === 'perdido'} onClick={() => moverPara(aberto, 'perdido')}><XCircle /> Perdido</Button>
                    </>
                  )}
                </div>
              )}
              {aberto.stage === 'ganho' && (
                <p className="text-sm text-success">
                  Convertido em cliente — veja em <Link to="/clientes" className="underline">Clientes</Link>.
                </p>
              )}
              {pode.administrar && aberto.stage !== 'ganho' && !aberto.client_id && (
                <button className="flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive" onClick={() => window.confirm(`Excluir o negócio "${aberto.title}" e todo o seu histórico?`) && excluir.mutate(aberto.id)}>
                  <Trash2 className="size-3.5" /> Excluir negócio
                </button>
              )}
            </div>
          )}
        </SheetContent>
      </Dialog>

      {editor && <NegocioEditor key={editor.negocio?.id ?? 'novo'} negocio={editor.negocio && negocios.find((n) => n.id === editor.negocio!.id)} onFechar={() => setEditor(null)} />}

      <MotivoDialog
        aberto={!!perder}
        titulo={`Marcar "${perder?.company}" como perdido`}
        descricao="Registrar o motivo ajuda a entender onde o funil perde vendas."
        sugestoes={MOTIVOS_PERDA}
        confirmar="Marcar como perdido"
        onFechar={() => setPerder(null)}
        onConfirmar={async (motivo) => {
          if (perder) await mover.mutateAsync({ n: perder, stage: 'perdido', motivo })
        }}
      />
    </div>
  )
}

function CartaoNegocio({ n, dia, arrastavel, responsavel, onAbrir }: { n: Negocio; dia: string; arrastavel: boolean; responsavel: string; onAbrir: () => void }) {
  const feitos = n.steps.filter((s) => s.done_at).length
  const prox = proximoPasso(n.cadence_start, n.steps)
  const aberto = n.stage !== 'ganho' && n.stage !== 'perdido'
  const Icone = prox ? ICONE_CANAL[prox.channel] : CheckCircle2
  return (
    <button
      draggable={arrastavel}
      onDragStart={(e) => e.dataTransfer.setData('text/plain', n.id)}
      onClick={onAbrir}
      className="rounded-lg border bg-card p-3 text-left shadow-card transition hover:border-primary"
    >
      <div className="flex items-center justify-between gap-1 text-sm font-medium"><span className="truncate">{n.company}</span><Temperatura t={n.temperature} /></div>
      <div className="truncate text-xs text-muted-foreground">{[n.contact_name, n.service].filter(Boolean).join(' · ') || n.title}</div>
      <div className="mt-2 text-sm font-semibold text-primary">
        {brlCurto(n.value)}
        <span className="text-xs font-normal text-muted-foreground">{sufixo(n)}</span>
      </div>
      {aberto && n.steps.length > 0 && (
        <>
          <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${(feitos / n.steps.length) * 100}%` }} /></div>
          <div className={cn('mt-1.5 flex items-center gap-1.5 text-[11px]', prox && prox.vence < dia ? 'text-destructive' : 'text-muted-foreground')}>
            <Icone className="size-3 shrink-0" />
            <span className="truncate">{prox ? `D+${prox.day}: ${prox.title}` : 'Cadência concluída'}</span>
          </div>
        </>
      )}
      <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
        <span className="truncate">{responsavel}</span>
        {n.pendentes > 0 && <span>{n.pendentes} pendente{n.pendentes > 1 ? 's' : ''}</span>}
      </div>
      {n.stage === 'ganho' && <div className="mt-1 flex items-center gap-1 text-[11px] font-medium text-success"><Trophy className="size-3" /> Convertido em cliente</div>}
      {n.stage === 'perdido' && <div className="mt-1 truncate text-[11px] text-destructive">{n.lost_reason}</div>}
    </button>
  )
}
