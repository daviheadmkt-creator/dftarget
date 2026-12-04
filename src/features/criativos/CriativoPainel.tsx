import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Circle, ExternalLink, History, Loader2, MapPin, MessageSquare, Pencil, Plus, Send, ShieldCheck, Trash2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { MotivoDialog } from '@/components/common/MotivoDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, Textarea } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { data, dataHora, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  chavesCri, comentar, detalheCriativo, excluirCriativo, moverCriativo, resolverComentario, revisarInterno, urlsAssinadas,
  type Criativo,
} from './api'
import { CriativoDialog, NovaVersaoDialog } from './Formularios'
import { atrasado, DECISOES, etapa, movimentosPermitidos, nomeFormato, nomePlataforma, type Decisao, type EtapaCriativo } from './regras'
import { Visualizador } from './Visualizador'

const ROTULO_MOVIMENTO: Partial<Record<EtapaCriativo, string>> = {
  briefing: 'Voltar para briefing',
  criacao: 'Mover para criação',
  revisao_interna: 'Enviar para revisão interna',
  agendado: 'Agendar publicação',
  aprovado: 'Desagendar',
  publicado: 'Marcar como publicado',
}

export function CriativoPainel({ criativo, nomeCliente, onFechar, onEnviarCliente }: {
  criativo: Criativo
  nomeCliente: string
  onFechar: () => void
  onEnviarCliente: (c: Criativo) => void
}) {
  const { org, pode } = useAuth()
  const { nome } = useEquipe()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesCri.detalhe(criativo.id), queryFn: () => detalheCriativo(criativo.id) })
  const [numero, setNumero] = useState<number | null>(null)
  const [editar, setEditar] = useState(false)
  const [versaoNova, setVersaoNova] = useState(false)
  const [decisao, setDecisao] = useState<Decisao | null>(null)
  const [publicar, setPublicar] = useState(false)
  const versoes = q.data?.versoes ?? []
  const v = versoes.find((x) => x.number === (numero ?? criativo.current_version)) ?? versoes[0]
  const ehAtual = v?.number === criativo.current_version
  const caminhos = (v?.creative_files ?? []).map((f) => f.storage_path)
  const urls = useQuery({ queryKey: chavesCri.urls(caminhos), queryFn: () => urlsAssinadas(caminhos), enabled: caminhos.length > 0, staleTime: 50 * 60 * 1000 })
  const comentarios = (q.data?.comentarios ?? []).filter((c) => c.version_id === v?.id)
  const marcadores = comentarios.map((c, i) => ({ id: c.id, numero: i + 1, file_id: c.file_id, x: c.x, y: c.y }))
  const [ponto, setPonto] = useState<{ file_id: string; x: number; y: number } | null>(null)

  const invalidar = () => {
    void qc.invalidateQueries({ queryKey: chavesCri.lista(org) })
    void qc.invalidateQueries({ queryKey: chavesCri.detalhe(criativo.id) })
  }
  const mover = useMutation({
    mutationFn: ({ s, url }: { s: EtapaCriativo; url?: string }) => moverCriativo(criativo.id, s, url),
    onSuccess: (_, { s }) => { toast.success(`Etapa: ${etapa(s).nome}.`); invalidar(); setPublicar(false) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const revisar = useMutation({
    mutationFn: ({ d, c }: { d: Decisao; c: string }) => revisarInterno(criativo.id, criativo.current_version, d, c),
    onSuccess: (s) => { toast.success(s === 'aguardando_cliente' ? 'Aprovado internamente. Já pode enviar ao cliente.' : `Etapa: ${etapa(s).nome}.`); invalidar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({
    mutationFn: () => excluirCriativo(criativo.id),
    onSuccess: () => { toast.success('Criativo excluído.'); void qc.invalidateQueries({ queryKey: chavesCri.lista(org) }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  const s = etapa(criativo.status)
  const movimentos = movimentosPermitidos(criativo.status)
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[94vh] max-w-6xl overflow-y-auto p-0">
        <div className="grid lg:grid-cols-[1fr_400px]">
          {/* prévia */}
          <div className="space-y-3 border-b p-5 lg:border-b-0 lg:border-r">
            <div className="flex flex-wrap items-center gap-1.5">
              {versoes.map((x) => (
                <button key={x.id} onClick={() => { setNumero(x.number); setPonto(null) }}
                  className={cn('rounded-md border px-2.5 py-1 text-xs', x.id === v?.id ? 'border-primary bg-primary/10 font-medium text-primary' : 'hover:border-primary')}>
                  v{x.number}{x.number === criativo.current_version && ' (atual)'}
                </button>
              ))}
            </div>
            {q.isLoading ? <Carregando /> : q.error ? <ErroCarregamento mensagem={mensagemErro(q.error)} /> : v && (
              <>
                <Visualizador
                  key={v.id}
                  arquivos={v.creative_files.map((f) => ({ id: f.id, nome: f.name, tipo: f.mime_type, url: urls.data?.[f.storage_path] }))}
                  marcadores={marcadores}
                  ponto={ponto}
                  carregando={urls.isLoading}
                  onMarcar={(file_id, x, y) => setPonto({ file_id, x, y })}
                />
                <div className="space-y-2 rounded-lg border p-3 text-sm">
                  {v.change_note && <p><span className="text-muted-foreground">O que mudou:</span> {v.change_note}</p>}
                  {v.headline && <p><span className="text-muted-foreground">Título:</span> <b>{v.headline}</b></p>}
                  {v.caption ? <p className="whitespace-pre-wrap">{v.caption}</p> : <p className="text-muted-foreground">Sem legenda.</p>}
                  {(v.cta || v.link_url) && (
                    <p className="flex flex-wrap gap-3 text-xs">
                      {v.cta && <span className="rounded bg-muted px-2 py-0.5">{v.cta}</span>}
                      {v.link_url && <a href={v.link_url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-primary hover:underline"><ExternalLink className="size-3" /> {v.link_url}</a>}
                    </p>
                  )}
                  <p className="text-[11px] text-muted-foreground">v{v.number} por {v.created_by_name || '—'} em {dataHora(v.created_at)}</p>
                </div>
              </>
            )}
          </div>

          {/* informações e ações */}
          <div className="space-y-4 p-5">
            <div className="pr-8">
              <DialogTitle className="font-display text-xl font-bold">{criativo.name}</DialogTitle>
              <DialogDescription>{nomeCliente} · {nomeFormato(criativo.format)} · {nomePlataforma(criativo.platform)}</DialogDescription>
            </div>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-lg border bg-muted/40 p-3 text-sm">
              <div><dt className="text-[11px] text-muted-foreground">Etapa</dt><dd><Badge variant={s.variante}>{s.nome}</Badge></dd></div>
              <div><dt className="text-[11px] text-muted-foreground">Responsável</dt><dd>{nome(criativo.owner_id)}</dd></div>
              <div><dt className="text-[11px] text-muted-foreground">Prazo do cliente</dt><dd className={cn(atrasado(criativo, hoje()) && 'font-medium text-destructive')}>{data(criativo.approval_due)}</dd></div>
              <div><dt className="text-[11px] text-muted-foreground">Publicação</dt><dd>{criativo.publish_at ? dataHora(criativo.publish_at) : '—'}</dd></div>
              <div className="col-span-2"><dt className="text-[11px] text-muted-foreground">Aprovação</dt><dd>{criativo.client_approval ? 'Interna + cliente' : 'Só interna'}</dd></div>
              {criativo.published_url && (
                <div className="col-span-2"><dt className="text-[11px] text-muted-foreground">Publicado em {dataHora(criativo.published_at)}</dt>
                  <dd><a className="break-all text-primary hover:underline" href={criativo.published_url} target="_blank" rel="noopener noreferrer">{criativo.published_url}</a></dd></div>
              )}
            </dl>
            {criativo.internal_notes && <p className="whitespace-pre-wrap rounded-md bg-muted/40 p-3 text-sm"><span className="text-xs font-medium text-muted-foreground">Briefing interno</span><br />{criativo.internal_notes}</p>}

            {/* revisão interna */}
            {criativo.status === 'revisao_interna' && pode.revisar && (
              <div className="space-y-2 rounded-lg border border-tile-1/40 bg-tile-1/5 p-3">
                <p className="flex items-center gap-2 text-sm font-medium"><ShieldCheck className="size-4" /> Revisão interna da v{criativo.current_version}</p>
                {!ehAtual && <p className="text-xs text-muted-foreground">Você está vendo uma versão antiga; a decisão vale para a atual.</p>}
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" disabled={revisar.isPending} onClick={() => revisar.mutate({ d: 'aprovado', c: '' })}><CheckCircle2 /> Aprovar</Button>
                  <Button size="sm" variant="outline" onClick={() => setDecisao('ajustes')}>Pedir ajustes</Button>
                  <Button size="sm" variant="outline" className="text-destructive" onClick={() => setDecisao('reprovado')}>Reprovar</Button>
                </div>
              </div>
            )}
            {criativo.status === 'aguardando_cliente' && pode.editar && (
              <Button className="w-full" onClick={() => onEnviarCliente(criativo)}><Send /> Enviar link de aprovação ao cliente</Button>
            )}

            {pode.editar && (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditar(true)}><Pencil /> Editar dados</Button>
                {criativo.status !== 'publicado' && <Button size="sm" variant="outline" onClick={() => setVersaoNova(true)}><Plus /> Nova versão</Button>}
                {movimentos.map((m) => (
                  <Button key={m} size="sm" variant={m === 'revisao_interna' || m === 'publicado' ? 'default' : 'outline'} disabled={mover.isPending}
                    onClick={() => (m === 'publicado' ? setPublicar(true) : mover.mutate({ s: m }))}>
                    {ROTULO_MOVIMENTO[m]}
                  </Button>
                ))}
              </div>
            )}

            <Tabs defaultValue="comentarios">
              <TabsList className="w-full">
                <TabsTrigger value="comentarios" className="flex-1"><MessageSquare className="mr-1 size-4" /> Comentários ({comentarios.length})</TabsTrigger>
                <TabsTrigger value="aprovacoes" className="flex-1"><ShieldCheck className="mr-1 size-4" /> Aprovações</TabsTrigger>
                <TabsTrigger value="historico" className="flex-1"><History className="mr-1 size-4" /> Histórico</TabsTrigger>
              </TabsList>
              <TabsContent value="comentarios" className="mt-3">
                <Comentarios
                  criativoId={criativo.id}
                  versaoId={v?.id}
                  itens={comentarios}
                  ponto={ponto}
                  limparPonto={() => setPonto(null)}
                  onMudou={invalidar}
                />
              </TabsContent>
              <TabsContent value="aprovacoes" className="mt-3">
                {!q.data?.revisoes.length ? <p className="py-4 text-center text-sm text-muted-foreground">Nenhuma decisão ainda.</p> : (
                  <ul className="space-y-2">
                    {q.data.revisoes.map((r) => {
                      const n = versoes.find((x) => x.id === r.version_id)?.number
                      return (
                        <li key={r.id} className="rounded-md border p-2.5 text-sm">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge variant={DECISOES[r.decision].variante}>{DECISOES[r.decision].nome}</Badge>
                            <span className="text-xs text-muted-foreground">{r.stage === 'interna' ? 'Revisão interna' : 'Cliente'} · v{n} · {r.reviewer_name}</span>
                          </div>
                          {r.comment && <p className="mt-1 whitespace-pre-wrap">{r.comment}</p>}
                          <p className="mt-1 text-[11px] text-muted-foreground">{dataHora(r.created_at)}</p>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </TabsContent>
              <TabsContent value="historico" className="mt-3">
                <ul className="space-y-1.5">
                  {q.data?.historico.map((h) => (
                    <li key={h.id} className="text-xs"><span className="text-muted-foreground">{dataHora(h.created_at)} · {h.actor_name}:</span> {h.text}</li>
                  ))}
                </ul>
              </TabsContent>
            </Tabs>

            {pode.administrar && (
              <button className="flex items-center gap-1 text-xs text-muted-foreground hover:text-destructive" onClick={() => window.confirm(`Excluir "${criativo.name}" e todas as versões?`) && excluir.mutate()}>
                <Trash2 className="size-3.5" /> Excluir criativo
              </button>
            )}
          </div>
        </div>

        <MotivoDialog
          aberto={!!decisao}
          titulo={decisao === 'reprovado' ? 'Reprovar criativo' : 'Pedir ajustes'}
          descricao="Explique o que precisa mudar: o comentário fica registrado na aprovação."
          sugestoes={['Revisar ortografia da legenda', 'Ajustar identidade visual do cliente', 'Melhorar a chamada (CTA)', 'Trocar a imagem principal']}
          confirmar={decisao === 'reprovado' ? 'Reprovar' : 'Pedir ajustes'}
          onFechar={() => setDecisao(null)}
          onConfirmar={async (motivo) => { await revisar.mutateAsync({ d: decisao!, c: motivo }); setDecisao(null) }}
        />
        {publicar && <PublicarDialog pendente={mover.isPending} onFechar={() => setPublicar(false)} onConfirmar={(url) => mover.mutate({ s: 'publicado', url })} />}
        {editar && <CriativoDialog criativo={criativo} onFechar={() => setEditar(false)} />}
        {versaoNova && <NovaVersaoDialog criativo={criativo} atual={versoes.find((x) => x.number === criativo.current_version)} onFechar={() => setVersaoNova(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function Comentarios({ criativoId, versaoId, itens, ponto, limparPonto, onMudou }: {
  criativoId: string
  versaoId: string | undefined
  itens: { id: string; body: string; author_name: string; internal: boolean; approver_id: string | null; resolved: boolean; created_at: string; x: number | null }[]
  ponto: { file_id: string; x: number; y: number } | null
  limparPonto: () => void
  onMudou: () => void
}) {
  const { org, pode } = useAuth()
  const [texto, setTexto] = useState('')
  const [paraCliente, setParaCliente] = useState(false)
  const numerados = useMemo(() => itens.map((c, i) => ({ ...c, numero: i + 1 })), [itens])
  const enviar = useMutation({
    mutationFn: () => comentar(org, { creative_id: criativoId, version_id: versaoId!, body: texto.trim(), internal: !paraCliente, file_id: ponto?.file_id ?? null, x: ponto?.x ?? null, y: ponto?.y ?? null }),
    onSuccess: () => { setTexto(''); limparPonto(); onMudou() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const resolver = useMutation({
    mutationFn: ({ id, r }: { id: string; r: boolean }) => resolverComentario(id, r),
    onSuccess: onMudou,
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <div className="space-y-3">
      {!numerados.length ? <p className="py-2 text-center text-sm text-muted-foreground">Nenhum comentário nesta versão.</p> : (
        <ul className="space-y-2">
          {numerados.map((c) => (
            <li key={c.id} className={cn('rounded-md border p-2.5 text-sm', c.resolved && 'opacity-60')}>
              <div className="flex items-center gap-2 text-xs">
                <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">{c.numero}</span>
                <span className="font-medium">{c.author_name}</span>
                {c.approver_id ? <Badge variant="info" className="text-[10px]">Cliente</Badge> : !c.internal && <Badge variant="neutral" className="text-[10px]">Visível ao cliente</Badge>}
                {c.x !== null && <MapPin className="size-3 text-muted-foreground" aria-label="Comentário num ponto da imagem" />}
                <span className="ml-auto text-muted-foreground">{dataHora(c.created_at)}</span>
              </div>
              <p className={cn('mt-1 whitespace-pre-wrap', c.resolved && 'line-through')}>{c.body}</p>
              {pode.editar && (
                <button className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground hover:text-primary" onClick={() => resolver.mutate({ id: c.id, r: !c.resolved })}>
                  {c.resolved ? <CheckCircle2 className="size-3 text-success" /> : <Circle className="size-3" />} {c.resolved ? 'Resolvido' : 'Marcar como resolvido'}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {versaoId && (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (texto.trim()) enviar.mutate() }}>
          {ponto && (
            <p className="flex items-center gap-1 text-xs text-warning">
              <MapPin className="size-3.5" /> Comentário no ponto marcado da imagem
              <button type="button" className="ml-1 text-muted-foreground hover:text-foreground" onClick={limparPonto} aria-label="Remover ponto"><X className="size-3.5" /></button>
            </p>
          )}
          <Textarea rows={2} maxLength={5000} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escreva um comentário… (clique na imagem para marcar um ponto)" />
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs text-muted-foreground"><Checkbox checked={paraCliente} onCheckedChange={(x) => setParaCliente(!!x)} /> Visível para o cliente</label>
            <Button size="sm" type="submit" disabled={!texto.trim() || enviar.isPending}>{enviar.isPending && <Loader2 className="animate-spin" />} Comentar</Button>
          </div>
        </form>
      )}
    </div>
  )
}

function PublicarDialog({ pendente, onFechar, onConfirmar }: { pendente: boolean; onFechar: () => void; onConfirmar: (url: string) => void }) {
  const [url, setUrl] = useState('')
  const ok = /^https?:\/\/\S+$/.test(url.trim())
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Marcar como publicado</DialogTitle>
          <DialogDescription>Cole o link da publicação no ar: ele fica como comprovante no criativo.</DialogDescription>
        </DialogHeader>
        <Input type="url" autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.instagram.com/p/…" />
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button disabled={!ok || pendente} onClick={() => onConfirmar(url.trim())}>{pendente && <Loader2 className="animate-spin" />} Confirmar publicação</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
