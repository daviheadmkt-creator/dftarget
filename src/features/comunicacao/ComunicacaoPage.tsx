import { Link, useSearchParams } from 'react-router-dom'
import { chavesOp, listarProjetos } from '@/features/operacao/api'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Archive, CheckSquare, FileText, Hash, Loader2, MessageSquarePlus, Paperclip, Pencil, Plus, Send, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { hoje, iniciais } from '@/lib/format'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  abrirDireta, ANEXO_MAX, mensagemParaTarefa, apagarMensagem, arquivarCanal, chavesChat, criarCanal, editarMensagem, enviarMensagem, listarCanais, listarMensagens,
  marcarLida, mudarTopico, naoLidas, TIPOS_ANEXO, urlsAnexos, type Canal, type Mensagem,
} from './api'
import { agrupar, mencoesNoTexto, rotuloDia, termoMencao, trechos, type Pessoa } from './regras'
import { caixaPortal, chaves360 } from '@/features/cliente360/api'
import { ConversaPortal } from '@/features/cliente360/Componentes'

export function ComunicacaoPage() {
  const { org, conta } = useAuth()
  const { membros, nome } = useEquipe()
  const qc = useQueryClient()
  const canais = useQuery({ queryKey: chavesChat.canais(org), queryFn: () => listarCanais(org) })
  const nl = useQuery({ queryKey: chavesChat.naoLidas(org), queryFn: () => naoLidas(org), enabled: !modoVisualizacao, refetchInterval: 60_000 })
  const [params] = useSearchParams()
  const [ativoId, setAtivoId] = useState<string | null>(params.get('canal'))
  const [novoCanal, setNovoCanal] = useState(false)
  const [novaDireta, setNovaDireta] = useState(false)
  const [portalCli, setPortalCli] = useState<string | null>(null)
  const caixa = useQuery({ queryKey: chaves360.caixa(org), queryFn: () => caixaPortal(org), refetchInterval: 60_000 })
  const pessoas: Pessoa[] = membros.filter((m) => m.active).map((m) => ({ id: m.user_id, nome: m.display_name || m.email || 'Membro' }))
  const lista = (canais.data ?? []).filter((c) => !c.archived_at)
  const ativo = lista.find((c) => c.id === ativoId) ?? lista.find((c) => c.name === 'geral') ?? lista[0]
  const contagem = (id: string) => nl.data?.find((x) => x.channel_id === id)
  const nomeDireta = (c: Canal) => nome(c.chat_members.find((m) => m.user_id !== conta?.id)?.user_id ?? null)

  const abrir = useMutation({
    mutationFn: (pessoa: string) => abrirDireta(org, pessoa),
    onSuccess: (id) => { setNovaDireta(false); void qc.invalidateQueries({ queryKey: chavesChat.canais(org) }).then(() => setAtivoId(id)) },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  if (canais.error) return <ErroCarregamento mensagem={mensagemErro(canais.error)} />
  if (canais.isLoading) return <Carregando />

  const item = (c: Canal) => {
    const n = contagem(c.id)
    return (
      <button key={c.id} onClick={() => { setAtivoId(c.id); setPortalCli(null) }}
        className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm', !portalCli && ativo?.id === c.id ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted', n?.unread && 'font-semibold')}>
        {c.kind === 'canal' ? <Hash className="size-4 shrink-0 text-muted-foreground" /> : <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[9px]">{iniciais(nomeDireta(c))}</span>}
        <span className="min-w-0 flex-1 truncate">{c.kind === 'canal' ? c.name : nomeDireta(c)}</span>
        {!!n?.mentions && <span className="rounded-full bg-destructive px-1.5 text-[10px] text-white">@{n.mentions}</span>}
        {!n?.mentions && !!n?.unread && <span className="rounded-full bg-primary/15 px-1.5 text-[10px] text-primary">{n.unread > 99 ? '99+' : n.unread}</span>}
      </button>
    )
  }

  return (
    <div className="flex h-[calc(100vh-8.5rem)] min-h-[480px] overflow-hidden rounded-lg bg-card shadow-card">
      <aside className="hidden w-60 shrink-0 flex-col border-r p-2 md:flex">
        <div className="mb-1 flex items-center justify-between px-2 pt-1 text-xs font-semibold uppercase text-muted-foreground">
          Canais <button aria-label="Novo canal" className="hover:text-primary" onClick={() => setNovoCanal(true)}><Plus className="size-4" /></button>
        </div>
        <div className="space-y-0.5">{lista.filter((c) => c.kind === 'canal').map(item)}</div>
        <div className="mb-1 mt-4 flex items-center justify-between px-2 text-xs font-semibold uppercase text-muted-foreground">
          Conversas diretas <button aria-label="Nova conversa" className="hover:text-primary" onClick={() => setNovaDireta(true)}><MessageSquarePlus className="size-4" /></button>
        </div>
        <div className="space-y-0.5 overflow-y-auto">{lista.filter((c) => c.kind === 'direto').map(item)}</div>
        {!!caixa.data?.length && (
          <>
            <div className="mb-1 mt-4 px-2 text-xs font-semibold uppercase text-muted-foreground">Clientes (portal)</div>
            <div className="space-y-0.5 overflow-y-auto">
              {caixa.data.map((x) => (
                <button key={x.client_id} onClick={() => setPortalCli(x.client_id)}
                  className={cn('flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm', portalCli === x.client_id ? 'bg-primary/10 font-medium text-primary' : 'hover:bg-muted', x.nao_lidas > 0 && 'font-semibold')}>
                  <span className="min-w-0 flex-1 truncate">{x.company}</span>
                  {x.atrasada ? <span className="rounded-full bg-destructive px-1.5 text-[10px] text-white" title={`Sem resposta há ${x.aguardando_horas} h`}>{Math.round(x.aguardando_horas ?? 0)}h</span>
                    : x.nao_lidas > 0 && <span className="rounded-full bg-primary/15 px-1.5 text-[10px] text-primary">{x.nao_lidas}</span>}
                </button>
              ))}
            </div>
          </>
        )}
      </aside>
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="border-b p-2 md:hidden">
          <NativeSelect value={ativo?.id ?? ''} onChange={(e) => setAtivoId(e.target.value)} aria-label="Conversa">
            {lista.map((c) => <option key={c.id} value={c.id}>{c.kind === 'canal' ? `# ${c.name}` : nomeDireta(c)}</option>)}
          </NativeSelect>
        </div>
        {portalCli ? (
          <div className="p-3"><p className="mb-2 text-sm font-medium">{caixa.data?.find((x) => x.client_id === portalCli)?.company} · conversa do portal</p><ConversaPortal org={org} cliente={portalCli} lado="equipe" /></div>
        ) : ativo ? <Conversa key={ativo.id} canal={ativo} titulo={ativo.kind === 'canal' ? `#${ativo.name}` : nomeDireta(ativo)} pessoas={pessoas} nome={nome} /> : (
          <p className="m-auto text-sm text-muted-foreground">{modoVisualizacao ? 'Modo visualização: as conversas aparecem quando o banco estiver conectado.' : 'Nenhuma conversa.'}</p>
        )}
      </section>
      {novoCanal && <NovoCanalDialog onFechar={() => setNovoCanal(false)} onCriado={(id) => setAtivoId(id)} />}
      <Dialog open={novaDireta} onOpenChange={setNovaDireta}>
        <DialogContent className="max-w-sm">
          <DialogHeader><DialogTitle>Nova conversa direta</DialogTitle></DialogHeader>
          <ul className="max-h-72 space-y-1 overflow-y-auto">
            {pessoas.filter((p) => p.id !== conta?.id).map((p) => (
              <li key={p.id}><button disabled={abrir.isPending} className="flex w-full items-center gap-2 rounded-md p-2 text-left text-sm hover:bg-muted" onClick={() => abrir.mutate(p.id)}>
                <span className="grid size-7 place-items-center rounded-full bg-muted text-[10px]">{iniciais(p.nome)}</span> {p.nome}
              </button></li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function Conversa({ canal, titulo, pessoas, nome }: { canal: Canal; titulo: string; pessoas: Pessoa[]; nome: (id: string | null) => string }) {
  const { org, conta, pode } = useAuth()
  const qc = useQueryClient()
  const [limite, setLimite] = useState(100)
  const q = useQuery({ queryKey: chavesChat.mensagens(canal.id, limite), queryFn: () => listarMensagens(canal.id, limite) })
  const msgs = q.data ?? []
  const fim = useRef<HTMLDivElement>(null)
  const [editando, setEditando] = useState<Mensagem | null>(null)
  const [topico, setTopico] = useState<string | null>(null)
  const [paraTarefa, setParaTarefa] = useState<Mensagem | null>(null)
  const anexos = msgs.filter((m) => m.attachment_path).map((m) => m.attachment_path!)
  const urls = useQuery({ queryKey: ['chat-anexos', ...anexos], queryFn: () => urlsAnexos(anexos), enabled: anexos.length > 0, staleTime: 50 * 60_000 })
  const grupos = useMemo(() => agrupar(msgs), [msgs])

  // marca como lida ao abrir e quando chegam mensagens novas
  const ultima = msgs.at(-1)?.id
  useEffect(() => {
    if (modoVisualizacao) return
    void marcarLida(canal.id).then(() => qc.invalidateQueries({ queryKey: chavesChat.naoLidas(org) })).catch(() => undefined)
  }, [canal.id, ultima, org, qc])
  useEffect(() => { fim.current?.scrollIntoView({ block: 'end' }) }, [ultima])

  const invalidar = () => void qc.invalidateQueries({ queryKey: ['chat-msgs', canal.id] })
  const apagar = useMutation({ mutationFn: apagarMensagem, onSuccess: invalidar, onError: (e) => toast.error(mensagemErro(e)) })
  const arquivar = useMutation({
    mutationFn: () => arquivarCanal(canal.id),
    onSuccess: () => { toast.success('Canal arquivado.'); void qc.invalidateQueries({ queryKey: chavesChat.canais(org) }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const salvarTopico = useMutation({
    mutationFn: (t: string) => mudarTopico(canal.id, t),
    onSuccess: () => { setTopico(null); void qc.invalidateQueries({ queryKey: chavesChat.canais(org) }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const hojeSP = hoje()

  return (
    <>
      <header className="flex items-center gap-2 border-b px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{titulo}{canal.client_id && <Link to={'/clientes/' + canal.client_id} className="ml-2 text-xs font-normal text-primary hover:underline">ver cliente</Link>}</p>
          {canal.kind === 'canal' && (topico !== null ? (
            <form className="flex gap-1" onSubmit={(e) => { e.preventDefault(); salvarTopico.mutate(topico.trim()) }}>
              <Input autoFocus className="h-7 text-xs" maxLength={200} value={topico} onChange={(e) => setTopico(e.target.value)} />
              <Button size="sm" type="submit" variant="outline" className="h-7">OK</Button>
            </form>
          ) : (
            <button className="truncate text-xs text-muted-foreground hover:text-foreground" onClick={() => setTopico(canal.topic)}>{canal.topic || 'Adicionar descrição'}</button>
          ))}
        </div>
        {canal.kind === 'canal' && canal.name !== 'geral' && (pode.administrar || canal.created_by === conta?.id) && (
          <Button size="sm" variant="ghost" className="text-muted-foreground" onClick={() => window.confirm(`Arquivar #${canal.name}? Ninguém poderá mais enviar mensagens.`) && arquivar.mutate()}><Archive /> Arquivar</Button>
        )}
      </header>
      <div className="flex-1 space-y-4 overflow-y-auto px-4 py-3">
        {q.isLoading ? <Carregando /> : !msgs.length ? <p className="py-10 text-center text-sm text-muted-foreground">Nenhuma mensagem ainda. Comece a conversa!</p> : (
          <>
            {msgs.length >= limite && <div className="text-center"><Button size="sm" variant="ghost" onClick={() => setLimite(limite + 100)}>Carregar anteriores</Button></div>}
            {grupos.map((g) => (
              <div key={g.dia}>
                <div className="my-2 flex items-center gap-2 text-[11px] text-muted-foreground"><span className="h-px flex-1 bg-border" />{rotuloDia(g.dia, hojeSP)}<span className="h-px flex-1 bg-border" /></div>
                {g.itens.map((m) => (
                  <MensagemLinha key={m.id} m={m} continua={m.continua} autor={nome(m.author_id)} pessoas={pessoas} minha={m.author_id === conta?.id}
                    paraMim={!!conta && m.mentions.includes(conta.id)} url={m.attachment_path ? urls.data?.[m.attachment_path] : undefined}
                    podeApagar={m.author_id === conta?.id || pode.administrar}
                    onEditar={() => setEditando(m)} onApagar={() => window.confirm('Apagar esta mensagem?') && apagar.mutate(m.id)}
                    onTarefa={pode.editar ? () => setParaTarefa(m) : undefined} />
                ))}
              </div>
            ))}
          </>
        )}
        <div ref={fim} />
      </div>
      {paraTarefa && <TarefaDaMensagem m={paraTarefa} onFechar={() => setParaTarefa(null)} />}
      <Compositor canal={canal} pessoas={pessoas} editando={editando} onFimEdicao={() => setEditando(null)} onEnviado={invalidar} />
    </>
  )
}

function MensagemLinha({ m, continua, autor, pessoas, minha, paraMim, url, podeApagar, onEditar, onApagar, onTarefa }: {
  m: Mensagem; continua: boolean; autor: string; pessoas: Pessoa[]; minha: boolean; paraMim: boolean; url?: string; podeApagar: boolean; onEditar: () => void; onApagar: () => void; onTarefa?: () => void
}) {
  const hora = new Date(m.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo', hourCycle: 'h23' })
  return (
    <div className={cn('group relative flex gap-3 rounded-md px-2 py-0.5 hover:bg-muted/40', !continua && 'mt-2', paraMim && 'bg-warning/10')}>
      <div className="w-8 shrink-0">{!continua && <span className="grid size-8 place-items-center rounded-full bg-primary/15 text-[11px] font-semibold text-primary">{iniciais(autor)}</span>}</div>
      <div className="min-w-0 flex-1">
        {!continua && <p className="text-sm"><b>{autor}</b> <span className="text-[11px] text-muted-foreground">{hora}</span></p>}
        {m.deleted_at ? <p className="text-sm italic text-muted-foreground">Mensagem apagada.</p> : (
          <>
            {m.body && (
              <p className="whitespace-pre-wrap break-words text-sm">
                {trechos(m.body, pessoas).map((t, i) =>
                  t.tipo === 'link' ? <a key={i} href={t.valor} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">{t.valor}</a>
                    : t.tipo === 'mencao' ? <span key={i} className="rounded bg-primary/15 px-0.5 font-medium text-primary">{t.valor}</span>
                      : <span key={i}>{t.valor}</span>)}
                {m.edited_at && <span className="ml-1 text-[10px] text-muted-foreground">(editada)</span>}
              </p>
            )}
            {m.attachment_path && (
              m.attachment_mime?.startsWith('image/') && url ? (
                <a href={url} target="_blank" rel="noopener noreferrer"><img src={url} alt={m.attachment_name ?? ''} className="mt-1 max-h-60 rounded-md border" /></a>
              ) : (
                <a href={url} target="_blank" rel="noopener noreferrer" className={cn('mt-1 inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm', url ? 'hover:border-primary' : 'pointer-events-none opacity-60')}>
                  <FileText className="size-4" /> {m.attachment_name}
                </a>
              )
            )}
          </>
        )}
      </div>
      {!m.deleted_at && (minha || podeApagar || onTarefa) && (
        <div className="absolute right-2 top-0 hidden gap-1 rounded-md border bg-card p-0.5 shadow-sm group-hover:flex">
          {onTarefa && m.body && <button aria-label="Criar tarefa" title="Criar tarefa a partir desta mensagem" className="p-1 text-muted-foreground hover:text-primary" onClick={onTarefa}><CheckSquare className="size-3.5" /></button>}
          {minha && m.body && <button aria-label="Editar" className="p-1 text-muted-foreground hover:text-primary" onClick={onEditar}><Pencil className="size-3.5" /></button>}
          {podeApagar && <button aria-label="Apagar" className="p-1 text-muted-foreground hover:text-destructive" onClick={onApagar}><Trash2 className="size-3.5" /></button>}
        </div>
      )}
    </div>
  )
}

function Compositor({ canal, pessoas, editando, onFimEdicao, onEnviado }: { canal: Canal; pessoas: Pessoa[]; editando: Mensagem | null; onFimEdicao: () => void; onEnviado: () => void }) {
  const { org, conta } = useAuth()
  const [texto, setTexto] = useState('')
  const [anexo, setAnexo] = useState<File | null>(null)
  const [cursor, setCursor] = useState(0)
  const ref = useRef<HTMLTextAreaElement>(null)
  const arquivo = useRef<HTMLInputElement>(null)
  useEffect(() => { if (editando) { setTexto(editando.body); ref.current?.focus() } }, [editando])
  const termo = termoMencao(texto, cursor)
  const candidatos = termo === null ? [] : pessoas.filter((p) => p.id !== conta?.id && p.nome.toLowerCase().includes(termo.toLowerCase())).slice(0, 6)
  const membrosDireta = canal.kind === 'direto' ? pessoas.filter((p) => canal.chat_members.some((m) => m.user_id === p.id)) : pessoas

  const enviar = useMutation({
    mutationFn: async () => {
      const t = texto.trim()
      if (editando) return editarMensagem(editando.id, t)
      return enviarMensagem(org, canal.id, t, mencoesNoTexto(t, membrosDireta), anexo ?? undefined)
    },
    onSuccess: () => { setTexto(''); setAnexo(null); onFimEdicao(); onEnviado() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const inserir = (p: Pessoa) => {
    const antes = texto.slice(0, cursor).replace(/@[^@]*$/, `@${p.nome} `)
    const novo = antes + texto.slice(cursor)
    setTexto(novo)
    setCursor(antes.length)
    requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(antes.length, antes.length) })
  }
  const pode = (texto.trim() || (anexo && !editando)) && !enviar.isPending

  return (
    <div className="relative border-t p-3">
      {candidatos.length > 0 && (
        <ul className="absolute bottom-full left-3 mb-1 w-64 overflow-hidden rounded-md border bg-popover shadow-lg">
          {candidatos.map((p) => <li key={p.id}><button className="w-full px-3 py-1.5 text-left text-sm hover:bg-muted" onMouseDown={(e) => { e.preventDefault(); inserir(p) }}>@{p.nome}</button></li>)}
        </ul>
      )}
      {editando && <p className="mb-1 flex items-center gap-1 text-xs text-muted-foreground">Editando mensagem <button aria-label="Cancelar edição" onClick={() => { onFimEdicao(); setTexto('') }}><X className="size-3.5" /></button></p>}
      {anexo && <p className="mb-1 flex items-center gap-1 text-xs"><Paperclip className="size-3.5" /> {anexo.name} <button aria-label="Remover anexo" onClick={() => setAnexo(null)}><X className="size-3.5" /></button></p>}
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (pode) enviar.mutate() }}>
        <input ref={arquivo} type="file" className="hidden" accept={TIPOS_ANEXO.join(',')} onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (!f) return
          if (!TIPOS_ANEXO.includes(f.type)) return toast.error('Tipo de arquivo não aceito.')
          if (f.size > ANEXO_MAX) return toast.error('O anexo pode ter até 20 MB.')
          setAnexo(f)
        }} />
        {!editando && <Button type="button" size="icon" variant="ghost" aria-label="Anexar arquivo" onClick={() => arquivo.current?.click()}><Paperclip /></Button>}
        <Textarea
          ref={ref}
          rows={1}
          maxLength={4000}
          value={texto}
          className="max-h-40 min-h-10 resize-none"
          placeholder={`Mensagem para ${canal.kind === 'canal' ? '#' + canal.name : 'a conversa'} · @ para mencionar`}
          onChange={(e) => { setTexto(e.target.value); setCursor(e.target.selectionStart) }}
          onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (candidatos.length) inserir(candidatos[0])
              else if (pode) enviar.mutate()
            }
            if (e.key === 'Escape' && editando) { onFimEdicao(); setTexto('') }
          }}
        />
        <Button type="submit" size="icon" aria-label="Enviar" disabled={!pode}>{enviar.isPending ? <Loader2 className="animate-spin" /> : <Send />}</Button>
      </form>
    </div>
  )
}

function NovoCanalDialog({ onFechar, onCriado }: { onFechar: () => void; onCriado: (id: string) => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const [nome, setNome] = useState('')
  const [topico, setTopico] = useState('')
  const criar = useMutation({
    mutationFn: () => criarCanal(org, nome, topico),
    onSuccess: (id) => { void qc.invalidateQueries({ queryKey: chavesChat.canais(org) }).then(() => onCriado(id)); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Novo canal</DialogTitle></DialogHeader>
        <form id="form-canal" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (nome.trim()) criar.mutate() }}>
          <Field label="Nome" htmlFor="cn-nome" obrigatorio ajuda="Visível para toda a equipe. Ex.: criacao, cliente-padaria-sol"><Input id="cn-nome" maxLength={40} value={nome} onChange={(e) => setNome(e.target.value)} /></Field>
          <Field label="Descrição" htmlFor="cn-top"><Input id="cn-top" maxLength={200} value={topico} onChange={(e) => setTopico(e.target.value)} /></Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-canal" disabled={!nome.trim() || criar.isPending}>{criar.isPending && <Loader2 className="animate-spin" />} Criar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function TarefaDaMensagem({ m, onFechar }: { m: Mensagem; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const projetos = useQuery({ queryKey: chavesOp.projetos(org), queryFn: () => listarProjetos(org) })
  const [f, setF] = useState({ titulo: m.body.slice(0, 120), dono: '', prazo: '', projeto: '' })
  const criar = useMutation({
    mutationFn: () => mensagemParaTarefa(m.id, f.titulo.trim(), f.dono || null, f.prazo || null, f.projeto || null),
    onSuccess: () => { toast.success('Tarefa criada e avisada no canal.'); void qc.invalidateQueries({ queryKey: chavesOp.tarefas(org) }); void qc.invalidateQueries({ queryKey: ['chat-msgs', m.channel_id] }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Criar tarefa a partir da mensagem</DialogTitle></DialogHeader>
        <p className="line-clamp-3 rounded-md bg-muted/50 p-2 text-xs text-muted-foreground">{m.body}</p>
        <form id="form-msg-tarefa" className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (f.titulo.trim()) criar.mutate() }}>
          <Field label="Título" htmlFor="mt-t" obrigatorio><Input id="mt-t" maxLength={200} value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <NativeSelect value={f.dono} onChange={(e) => setF({ ...f, dono: e.target.value })} aria-label="Responsável">
              <option value="">Sem responsável</option>
              {ativos.map((a) => <option key={a.user_id} value={a.user_id}>{a.display_name || a.email}</option>)}
            </NativeSelect>
            <Input type="date" value={f.prazo} onChange={(e) => setF({ ...f, prazo: e.target.value })} aria-label="Prazo" />
          </div>
          <NativeSelect value={f.projeto} onChange={(e) => setF({ ...f, projeto: e.target.value })} aria-label="Projeto">
            <option value="">Sem projeto</option>
            {projetos.data?.filter((p) => !['concluido', 'cancelado'].includes(p.status)).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </NativeSelect>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-msg-tarefa" disabled={!f.titulo.trim() || criar.isPending}>{criar.isPending && <Loader2 className="animate-spin" />} Criar tarefa</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
