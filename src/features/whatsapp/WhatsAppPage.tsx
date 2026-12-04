import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CheckCircle2, Clock, FileText, Loader2, MessageCircle, Paperclip, Plus, RotateCcw, Search, SendHorizontal, Target, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, Vazio } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { dataHora } from '@/lib/format'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  abrirConversa, abrirMidia, atualizarConversa, chavesWa, criarNegocio, enviarModelo, enviarTexto, excluirRapida, historicoDoCliente, listarConversas, listarMensagens,
  listarModelos, listarRapidas, marcarLida, salvarRapida, useStatusWa, useTempoRealWa,
} from './api'
import {
  filtrarConversas, formatarTelefone, ICONE_STATUS, minutosNaJanela, nomeConversa, parametrosDoModelo, previaModelo, sugerirRapidas, textoJanela,
  type Conversa, type Filtro, type Mensagem,
} from './regras'

const FILTROS: { id: Filtro; nome: string }[] = [
  { id: 'abertas', nome: 'Abertas' }, { id: 'minhas', nome: 'Minhas' }, { id: 'nao_atribuidas', nome: 'Sem responsável' }, { id: 'resolvidas', nome: 'Resolvidas' },
]

/** Caixa compartilhada do WhatsApp oficial. */
export function WhatsAppPage() {
  const { org, conta } = useAuth()
  useTempoRealWa()
  const st = useStatusWa()
  const q = useQuery({ queryKey: chavesWa.conversas(org), queryFn: () => listarConversas(org), enabled: !modoVisualizacao })
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const [params, setParams] = useSearchParams()
  const aberta = params.get('c')
  const [filtro, setFiltro] = useState<Filtro>('abertas')
  const [busca, setBusca] = useState('')
  const [nova, setNova] = useState(false)
  const nomeCliente = (id: string) => clientes.data?.find((c) => c.id === id)?.company ?? ''
  const lista = useMemo(() => filtrarConversas(q.data ?? [], filtro, conta?.id ?? '', busca, nomeCliente), [q.data, filtro, conta?.id, busca, clientes.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const atual = q.data?.find((c) => c.id === aberta) ?? null
  const abrir = (id: string | null) => setParams(id ? { c: id } : {}, { replace: true })

  if (modoVisualizacao) return <><PageHeader titulo="WhatsApp" descricao="Caixa compartilhada do WhatsApp oficial." /><p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">Modo visualização: conecte o banco e o WhatsApp para usar a caixa compartilhada.</p></>
  if (st.data && !st.data.conectado) {
    return (
      <div className="space-y-4">
        <PageHeader titulo="WhatsApp" descricao="Caixa compartilhada do WhatsApp oficial (API da Meta)." />
        <Vazio titulo="WhatsApp ainda não conectado" descricao="Um administrador conecta o número em Configurações → Integrações → WhatsApp."
          acao={<Button asChild variant="outline"><Link to="/configuracoes?aba=integracoes">Abrir integrações</Link></Button>} />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader titulo="WhatsApp" descricao={`Caixa compartilhada${st.data?.numero ? ` · ${st.data.numero}` : ''}. Todos da equipe veem; quem edita responde.`}
        acoes={<Button onClick={() => setNova(true)}><Plus /> Nova conversa</Button>} />
      <div className="grid h-[calc(100vh-12rem)] min-h-[480px] overflow-hidden rounded-lg bg-card shadow-card lg:grid-cols-[340px_1fr]">
        <aside className={cn('flex min-h-0 flex-col border-r', atual && 'hidden lg:flex')}>
          <div className="space-y-2 border-b p-3">
            <div className="flex flex-wrap gap-1">
              {FILTROS.map((f) => (
                <button key={f.id} onClick={() => setFiltro(f.id)} className={cn('rounded-full px-2.5 py-1 text-xs', filtro === f.id ? 'bg-primary text-primary-foreground' : 'bg-muted hover:bg-accent')}>{f.nome}</button>
              ))}
            </div>
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-8" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome, telefone ou cliente" aria-label="Buscar conversa" />
            </div>
          </div>
          <ul className="flex-1 overflow-y-auto">
            {q.isLoading ? <Carregando /> : !lista.length ? <li className="p-6 text-center text-sm text-muted-foreground">Nenhuma conversa aqui.</li> : lista.map((c) => (
              <li key={c.id}>
                <button onClick={() => abrir(c.id)} className={cn('flex w-full items-start gap-3 border-b px-3 py-2.5 text-left hover:bg-accent', c.id === aberta && 'bg-accent')}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-success/15 text-success"><MessageCircle className="size-4" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="truncate text-sm font-medium">{nomeConversa(c)}</span>
                      <span className="ml-auto shrink-0 text-[10px] text-muted-foreground">{c.last_message_at ? dataHora(c.last_message_at) : ''}</span>
                    </span>
                    <span className="flex items-center gap-2">
                      <span className="truncate text-xs text-muted-foreground">{c.client_id ? `${nomeCliente(c.client_id)} · ` : ''}{c.last_preview}</span>
                      {c.unread > 0 && <span className="ml-auto grid min-w-5 place-items-center rounded-full bg-success px-1.5 text-[10px] font-semibold text-white">{c.unread}</span>}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <section className={cn('min-h-0', !atual && 'hidden lg:block')}>
          {atual ? <PainelConversa key={atual.id} c={atual} nomeCliente={nomeCliente} onVoltar={() => abrir(null)} /> : (
            <div className="grid h-full place-items-center p-8 text-center text-sm text-muted-foreground">Escolha uma conversa ao lado.</div>
          )}
        </section>
      </div>
      {nova && <NovaConversa onFechar={() => setNova(false)} onAberta={(id) => { setNova(false); abrir(id) }} />}
    </div>
  )
}

/* ------------------------------------------------------------------ conversa aberta */
function PainelConversa({ c, nomeCliente, onVoltar }: { c: Conversa; nomeCliente: (id: string) => string; onVoltar: () => void }) {
  const { org, pode } = useAuth()
  const { ativos, nome } = useEquipe()
  const qc = useQueryClient()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const msgs = useQuery({ queryKey: chavesWa.mensagens(c.id), queryFn: () => listarMensagens(c.id) })
  const fim = useRef<HTMLDivElement>(null)
  const atualizarTudo = () => { void qc.invalidateQueries({ queryKey: chavesWa.conversas(org) }); void qc.invalidateQueries({ queryKey: chavesWa.mensagens(c.id) }) }
  useEffect(() => {
    if (c.unread > 0) void marcarLida(c.id).then(() => qc.invalidateQueries({ queryKey: chavesWa.conversas(org) }))
  }, [c.id, c.unread, org, qc])
  useEffect(() => fim.current?.scrollIntoView({ block: 'end' }), [msgs.data?.length])

  const mudar = useMutation({ mutationFn: (m: Record<string, unknown>) => atualizarConversa(c.id, m), onSuccess: atualizarTudo, onError: (e) => toast.error(mensagemErro(e)) })
  const negocio = useMutation({
    mutationFn: () => criarNegocio(c.id),
    onSuccess: () => { toast.success('Negócio criado no CRM.'); atualizarTudo() },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Button variant="ghost" size="icon" className="lg:hidden" onClick={onVoltar} aria-label="Voltar"><ArrowLeft /></Button>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{nomeConversa(c)}</p>
          <p className="text-xs text-muted-foreground">{formatarTelefone(c.wa_id)}{c.client_id && <> · <Link className="underline-offset-2 hover:underline" to={`/clientes/${c.client_id}`}>{nomeCliente(c.client_id)}</Link></>}</p>
        </div>
        {pode.editar ? (
          <>
            <NativeSelect className="h-8 w-40 text-xs" value={c.assigned_to ?? ''} onChange={(e) => mudar.mutate({ assigned_to: e.target.value || null })} aria-label="Responsável">
              <option value="">Sem responsável</option>
              {ativos.filter((m) => m.role !== 'convidado').map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
            </NativeSelect>
            <NativeSelect className="h-8 w-40 text-xs" value={c.client_id ?? ''} onChange={(e) => mudar.mutate({ client_id: e.target.value || null })} aria-label="Cliente">
              <option value="">Sem cliente</option>
              {clientes.data?.map((x) => <option key={x.id} value={x.id}>{x.company}</option>)}
            </NativeSelect>
            {c.deal_id ? <Button size="sm" variant="outline" asChild><Link to="/crm"><Target /> No CRM</Link></Button>
              : <Button size="sm" variant="outline" disabled={negocio.isPending} onClick={() => negocio.mutate()}><Target /> Criar negócio</Button>}
            {c.status === 'aberta'
              ? <Button size="sm" variant="outline" onClick={() => mudar.mutate({ status: 'resolvida' })}><CheckCircle2 /> Resolver</Button>
              : <Button size="sm" variant="outline" onClick={() => mudar.mutate({ status: 'aberta' })}><RotateCcw /> Reabrir</Button>}
          </>
        ) : <span className="text-xs text-muted-foreground">Responsável: {nome(c.assigned_to)}</span>}
      </header>

      <div className="flex-1 space-y-2 overflow-y-auto bg-muted/30 p-4">
        {msgs.isLoading ? <Carregando /> : msgs.data?.map((m) => <Balao key={m.id} m={m} autor={m.sent_by ? nome(m.sent_by) : ''} />)}
        <div ref={fim} />
      </div>
      {pode.editar ? <Compositor c={c} onEnviado={atualizarTudo} /> : <p className="border-t p-3 text-sm text-muted-foreground">Seu papel permite ler as conversas; quem edita responde.</p>}
    </div>
  )
}

function Balao({ m, autor }: { m: Mensagem; autor: string }) {
  const sai = m.direction === 'saida'
  const [abrindo, setAbrindo] = useState(false)
  const midia = async () => {
    setAbrindo(true)
    try { await abrirMidia(m.id) } catch (e) { toast.error((e as Error).message) } finally { setAbrindo(false) }
  }
  return (
    <div className={cn('flex', sai ? 'justify-end' : 'justify-start')}>
      <div className={cn('max-w-[80%] rounded-2xl px-3 py-2 text-sm shadow-sm', sai ? 'rounded-br-sm bg-success/15' : 'rounded-bl-sm bg-card', m.status === 'falhou' && 'border border-destructive/50')}>
        {m.template_name && <p className="mb-0.5 flex items-center gap-1 text-[10px] uppercase text-muted-foreground"><FileText className="size-3" /> Modelo {m.template_name}</p>}
        {m.media_id && (
          <button onClick={() => void midia()} className="mb-1 flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 text-xs hover:border-primary">
            {abrindo ? <Loader2 className="size-3 animate-spin" /> : <Paperclip className="size-3" />}
            {m.file_name || { imagem: 'Imagem', video: 'Vídeo', audio: 'Áudio', figurinha: 'Figurinha' }[m.type] || 'Arquivo'}
          </button>
        )}
        {m.type === 'reacao' ? <p>Reagiu {m.body}</p> : m.body && <p className="whitespace-pre-wrap break-words">{m.body}</p>}
        <p className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
          {sai && autor && <span>{autor} ·</span>}
          {dataHora(m.sent_at)}
          {sai && <span className={cn(m.status === 'lida' && 'text-info', m.status === 'falhou' && 'text-destructive')} title={m.status}>{ICONE_STATUS[m.status]}</span>}
        </p>
        {m.status === 'falhou' && m.error && <p className="text-[11px] text-destructive">{m.error}</p>}
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ compositor */
function Compositor({ c, onEnviado }: { c: Conversa; onEnviado: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const modelos = useQuery({ queryKey: chavesWa.modelos(org), queryFn: () => listarModelos(org) })
  const rapidas = useQuery({ queryKey: chavesWa.rapidas(org), queryFn: () => listarRapidas(org) })
  const [texto, setTexto] = useState('')
  const [usarModelo, setUsarModelo] = useState(false)
  const [modelo, setModelo] = useState('')
  const [vals, setVals] = useState<string[]>([])
  const [gerirRapidas, setGerirRapidas] = useState(false)
  const [agora, setAgora] = useState(() => Date.now())
  useEffect(() => { const t = window.setInterval(() => setAgora(Date.now()), 60_000); return () => window.clearInterval(t) }, [])
  const min = minutosNaJanela(c.last_inbound_at, agora)
  const modoModelo = usarModelo || min <= 0
  const mod = modelos.data?.find((m) => m.id === modelo)
  const n = mod ? parametrosDoModelo(mod.body) : 0
  const sugestoes = sugerirRapidas(texto, rapidas.data ?? [])

  const enviar = useMutation({
    mutationFn: () => (modoModelo ? enviarModelo(c.id, modelo, vals.slice(0, n).map((v) => v.trim())) : enviarTexto(c.id, texto.trim())),
    onSuccess: () => { setTexto(''); setVals([]); setUsarModelo(false); onEnviado() },
    onError: (e) => { toast.error((e as Error).message); onEnviado() },
  })
  const podeEnviar = modoModelo ? !!mod && vals.slice(0, n).filter((v) => v?.trim()).length === n : !!texto.trim()
  const teclas = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      if (sugestoes.length === 1) return setTexto(sugestoes[0].body)
      if (podeEnviar && !enviar.isPending) enviar.mutate()
    }
  }

  return (
    <div className="space-y-2 border-t p-3">
      <div className="flex items-center gap-2 text-xs">
        <Clock className={cn('size-3.5', min > 0 ? 'text-success' : 'text-warning')} />
        <span className={min > 0 ? 'text-muted-foreground' : 'text-warning'}>{textoJanela(min)}</span>
        <span className="flex-1" />
        {min > 0 && <button className="underline-offset-2 hover:underline" onClick={() => setUsarModelo((v) => !v)}>{usarModelo ? 'Texto livre' : 'Usar modelo'}</button>}
        <button className="flex items-center gap-1 underline-offset-2 hover:underline" onClick={() => setGerirRapidas(true)}><Zap className="size-3" /> Respostas rápidas</button>
      </div>
      {modoModelo ? (
        <div className="space-y-2">
          {!modelos.data?.length ? (
            <p className="text-sm text-muted-foreground">Nenhum modelo cadastrado. Um administrador cadastra os modelos aprovados na Meta em Configurações → Integrações → WhatsApp.</p>
          ) : (
            <>
              <NativeSelect value={modelo} onChange={(e) => { setModelo(e.target.value); setVals([]) }} aria-label="Modelo">
                <option value="">Escolha um modelo aprovado…</option>
                {modelos.data.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.language})</option>)}
              </NativeSelect>
              {mod && (
                <>
                  {Array.from({ length: n }, (_, i) => (
                    <Input key={i} value={vals[i] ?? ''} maxLength={1000} placeholder={`Parâmetro {{${i + 1}}}`} onChange={(e) => { const v = [...vals]; v[i] = e.target.value; setVals(v) }} />
                  ))}
                  <p className="rounded-md bg-muted p-2 text-xs whitespace-pre-wrap">{previaModelo(mod.body, vals)}</p>
                </>
              )}
            </>
          )}
          <div className="flex justify-end"><Button disabled={!podeEnviar || enviar.isPending} onClick={() => enviar.mutate()}>{enviar.isPending ? <Loader2 className="animate-spin" /> : <SendHorizontal />} Enviar modelo</Button></div>
        </div>
      ) : (
        <div className="relative">
          {!!sugestoes.length && (
            <ul className="absolute bottom-full left-0 z-10 mb-1 w-full overflow-hidden rounded-md border bg-card text-sm shadow-card">
              {sugestoes.map((r) => (
                <li key={r.id}><button className="w-full px-3 py-1.5 text-left hover:bg-accent" onClick={() => setTexto(r.body)}><b>/{r.shortcut}</b> <span className="text-muted-foreground">{r.body.slice(0, 80)}</span></button></li>
              ))}
            </ul>
          )}
          <div className="flex items-end gap-2">
            <Textarea rows={2} maxLength={4096} value={texto} onChange={(e) => setTexto(e.target.value)} onKeyDown={teclas} className="resize-none" placeholder="Mensagem (Enter envia · / para respostas rápidas)" aria-label="Mensagem" />
            <Button size="icon" disabled={!podeEnviar || enviar.isPending} onClick={() => enviar.mutate()} aria-label="Enviar">{enviar.isPending ? <Loader2 className="animate-spin" /> : <SendHorizontal />}</Button>
          </div>
        </div>
      )}
      {gerirRapidas && <GerirRapidas onFechar={() => { setGerirRapidas(false); void qc.invalidateQueries({ queryKey: chavesWa.rapidas(org) }) }} />}
    </div>
  )
}

function GerirRapidas({ onFechar }: { onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesWa.rapidas(org), queryFn: () => listarRapidas(org) })
  const [f, setF] = useState({ shortcut: '', body: '' })
  const salvar = useMutation({
    mutationFn: () => salvarRapida(org, { shortcut: f.shortcut.trim().toLowerCase(), body: f.body.trim() }),
    onSuccess: () => { setF({ shortcut: '', body: '' }); void qc.invalidateQueries({ queryKey: chavesWa.rapidas(org) }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({ mutationFn: excluirRapida, onSuccess: () => void qc.invalidateQueries({ queryKey: chavesWa.rapidas(org) }) })
  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Respostas rápidas</DialogTitle></DialogHeader>
        <ul className="max-h-64 space-y-1.5 overflow-y-auto">
          {q.data?.map((r) => (
            <li key={r.id} className="flex items-start gap-2 rounded-md border p-2 text-sm">
              <span className="min-w-0 flex-1"><b>/{r.shortcut}</b> <span className="text-muted-foreground">{r.body}</span></span>
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => excluir.mutate(r.id)}>Excluir</Button>
            </li>
          ))}
        </ul>
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (!/^[a-z0-9_-]{1,30}$/i.test(f.shortcut.trim())) return toast.error('Atalho: letras, números, - ou _ (sem espaço).'); if (!f.body.trim()) return toast.error('Escreva o texto.'); salvar.mutate() }}>
          <Field label="Atalho" htmlFor="rr-at"><Input id="rr-at" maxLength={30} value={f.shortcut} onChange={(e) => setF({ ...f, shortcut: e.target.value })} placeholder="pix" /></Field>
          <Field label="Texto" htmlFor="rr-tx"><Textarea id="rr-tx" rows={3} maxLength={2000} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></Field>
          <DialogFooter><Button type="submit" disabled={salvar.isPending}>Adicionar</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function NovaConversa({ onFechar, onAberta }: { onFechar: () => void; onAberta: (id: string) => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const [f, setF] = useState({ telefone: '', nome: '', cliente: '' })
  const criar = useMutation({
    mutationFn: () => abrirConversa(org, f.telefone, f.nome.trim(), f.cliente || null),
    onSuccess: (id) => { void qc.invalidateQueries({ queryKey: chavesWa.conversas(org) }); onAberta(id) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(v) => !v && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Nova conversa</DialogTitle></DialogHeader>
        <form id="nova-wa" className="space-y-3" onSubmit={(e) => { e.preventDefault(); criar.mutate() }}>
          <Field label="Cliente (opcional)" htmlFor="nw-cli">
            <NativeSelect id="nw-cli" value={f.cliente} onChange={(e) => {
              const cl = clientes.data?.find((x) => x.id === e.target.value)
              setF({ cliente: e.target.value, telefone: cl?.phone || f.telefone, nome: cl?.contact_name || cl?.company || f.nome })
            }}>
              <option value="">—</option>
              {clientes.data?.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.company}</option>)}
            </NativeSelect>
          </Field>
          <Field label="WhatsApp" htmlFor="nw-tel" obrigatorio ajuda="DDD + número; para outros países, comece com +DDI."><Input id="nw-tel" inputMode="tel" value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} /></Field>
          <Field label="Nome" htmlFor="nw-nome"><Input id="nw-nome" maxLength={150} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></Field>
          <p className="text-xs text-muted-foreground">Pela regra da Meta, a primeira mensagem para quem não escreveu nas últimas 24h precisa ser um modelo aprovado.</p>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="nova-wa" disabled={criar.isPending}>{criar.isPending && <Loader2 className="animate-spin" />} Abrir conversa</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** histórico de WhatsApp na ficha do cliente */
export function WhatsAppDoCliente({ cliente }: { cliente: string }) {
  const { nome } = useEquipe()
  const q = useQuery({ queryKey: chavesWa.doCliente(cliente), queryFn: () => historicoDoCliente(cliente), enabled: !modoVisualizacao })
  if (q.isLoading) return <Carregando />
  const d = q.data
  if (!d?.contatos.length) return <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma conversa de WhatsApp ligada a este cliente. Ligue uma conversa ao cliente na caixa do WhatsApp (ou cadastre o telefone do cliente).</p>
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {d.contatos.map((c) => (
          <Button key={c.id} size="sm" variant="outline" asChild><Link to={`/whatsapp?c=${c.id}`}><MessageCircle /> {nomeConversa(c)} {c.unread > 0 && <Badge variant="success">{c.unread}</Badge>}</Link></Button>
        ))}
      </div>
      <div className="max-h-[480px] space-y-2 overflow-y-auto rounded-lg bg-muted/30 p-3">
        {d.mensagens.map((m) => <Balao key={m.id} m={m} autor={m.sent_by ? nome(m.sent_by) : ''} />)}
      </div>
    </div>
  )
}
