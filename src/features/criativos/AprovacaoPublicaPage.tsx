import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Clock, ExternalLink, Loader2, MapPin, MessageSquare, RotateCcw, ShieldAlert, X, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/input'
import { Marca } from '@/features/auth/AuthLayout'
import { data, dataHora } from '@/lib/format'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { abrirPacote, comentarPublico, decidirPublico, urlsDoPacote, type PacoteAprovacao } from './api'
import { DECISOES, nomeFormato, nomePlataforma, tokenDaUrl, type Decisao } from './regras'
import { Visualizador } from './Visualizador'

type Item = PacoteAprovacao['itens'][number]

const DEMO: PacoteAprovacao = {
  agencia: 'DFTARGET', cliente: 'Padaria Sol (exemplo)', aprovador: 'Ana', expira_em: new Date(Date.now() + 6 * 864e5).toISOString(),
  itens: [
    { creative_id: 'demo-1', nome: 'Carrossel Black Friday', formato: 'carrossel', plataforma: 'instagram', publicacao: new Date(Date.now() + 3 * 864e5).toISOString(), prazo: null,
      versao: { id: 'v1', numero: 2, legenda: 'Pão quentinho com 30% OFF só nesta sexta! 🥖\nPeça pelo link da bio.', titulo: '', cta: 'Peça agora', link: 'https://exemplo.com' },
      situacao: 'pendente', decisao: null, arquivos: [],
      comentarios: [{ id: 'c1', autor: 'Equipe DFTARGET', texto: 'Aumentamos o logo como você pediu na versão 1.', arquivo: null, x: null, y: null, em: new Date().toISOString(), resolvido: false, cliente: false }] },
    { creative_id: 'demo-2', nome: 'Stories — horário de Natal', formato: 'stories', plataforma: 'instagram', publicacao: null, prazo: null,
      versao: { id: 'v2', numero: 1, legenda: 'Neste Natal abrimos das 7h às 13h.', titulo: '', cta: '', link: '' },
      situacao: 'aprovado', decisao: { decisao: 'aprovado', comentario: '', em: new Date().toISOString() }, arquivos: [], comentarios: [] },
  ],
}

export function AprovacaoPublicaPage() {
  const [token, setToken] = useState(() => tokenDaUrl(window.location.hash))
  useEffect(() => {
    const f = () => setToken(tokenDaUrl(window.location.hash))
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  useEffect(() => {
    document.title = 'Aprovação de materiais'
  }, [])

  const pacote = useQuery({
    queryKey: ['aprovacao', token],
    queryFn: () => (modoVisualizacao ? Promise.resolve(DEMO) : abrirPacote(token!)),
    enabled: modoVisualizacao || !!token,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const urls = useQuery({
    queryKey: ['aprovacao-urls', token],
    queryFn: () => urlsDoPacote(token!),
    enabled: !modoVisualizacao && !!token && !!pacote.data,
    refetchInterval: 10 * 60 * 1000, // as URLs valem 15 min
    retry: 1,
  })

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <Marca />
          {pacote.data && <span className="text-right text-xs text-muted-foreground">Link válido até {dataHora(pacote.data.expira_em)}</span>}
        </div>
      </header>
      <main className="mx-auto max-w-5xl space-y-5 px-4 py-6">
        {!modoVisualizacao && !token ? (
          <Aviso titulo="Link incompleto" texto="Abra o endereço completo que a agência enviou (ele termina com uma sequência longa de letras e números)." />
        ) : pacote.isLoading ? (
          <div className="flex justify-center py-20 text-muted-foreground"><Loader2 className="animate-spin" /></div>
        ) : pacote.error ? (
          <Aviso titulo="Não foi possível abrir" texto={mensagemErro(pacote.error)} />
        ) : !pacote.data ? (
          <Aviso titulo="Link inválido ou expirado" texto="Peça à agência um novo link de aprovação." />
        ) : (
          <>
            {modoVisualizacao && <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">Modo visualização: exemplo de como o cliente vê o link. Nada é gravado.</p>}
            <div>
              <h1 className="font-display text-2xl font-bold">Olá, {pacote.data.aprovador.split(/[\s(]/)[0]}!</h1>
              <p className="text-sm text-muted-foreground">
                A {pacote.data.agencia} enviou {pacote.data.itens.length === 1 ? '1 material' : `${pacote.data.itens.length} materiais`} de {pacote.data.cliente} para a sua aprovação.
                Aprove, peça ajustes ou comente: clique na imagem para apontar exatamente onde.
              </p>
              <Resumo itens={pacote.data.itens} />
            </div>
            {pacote.data.itens.map((item) => (
              <ItemAprovacao key={item.creative_id} token={token ?? ''} item={item} urls={urls.data ?? {}} carregandoUrls={urls.isLoading} erroUrls={urls.error ? mensagemErro(urls.error) : null} />
            ))}
          </>
        )}
      </main>
    </div>
  )
}

function Resumo({ itens }: { itens: Item[] }) {
  const pend = itens.filter((i) => i.situacao === 'pendente').length
  return (
    <p className="mt-2 text-sm">
      {pend ? <><b>{pend}</b> aguardando sua decisão · </> : <b className="text-success">Tudo respondido. Obrigado! · </b>}
      {itens.length - pend} respondido(s)
    </p>
  )
}

function Aviso({ titulo, texto }: { titulo: string; texto: string }) {
  return (
    <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-3 text-center">
      <div className="rounded-full bg-muted p-4 text-muted-foreground"><ShieldAlert className="size-8" /></div>
      <h1 className="text-xl font-semibold">{titulo}</h1>
      <p className="text-sm text-muted-foreground">{texto}</p>
    </div>
  )
}

const SITUACAO: Record<Item['situacao'], { nome: string; variante: 'success' | 'danger' | 'info' | 'neutral' }> = {
  pendente: { nome: 'Aguardando sua decisão', variante: 'info' },
  aprovado: { nome: 'Você aprovou', variante: 'success' },
  ajustes: { nome: 'Você pediu ajustes', variante: 'info' },
  reprovado: { nome: 'Você reprovou', variante: 'danger' },
  substituido: { nome: 'A agência está preparando uma nova versão', variante: 'neutral' },
  indisponivel: { nome: 'Indisponível para decisão', variante: 'neutral' },
}

function ItemAprovacao({ token, item, urls, carregandoUrls, erroUrls }: { token: string; item: Item; urls: Record<string, string>; carregandoUrls: boolean; erroUrls: string | null }) {
  const qc = useQueryClient()
  const [ponto, setPonto] = useState<{ file_id: string; x: number; y: number } | null>(null)
  const [texto, setTexto] = useState('')
  const [pedido, setPedido] = useState<Decisao | null>(null)
  const [motivo, setMotivo] = useState('')
  const pendente = item.situacao === 'pendente'
  const recarregar = () => void qc.invalidateQueries({ queryKey: ['aprovacao', token] })
  const demo = () => { toast.info('Modo visualização: nada foi gravado.'); return Promise.resolve() }

  const comentar = useMutation({
    mutationFn: () => (modoVisualizacao ? demo() : comentarPublico(token, item.creative_id, texto.trim(), ponto?.file_id ?? null, ponto?.x ?? null, ponto?.y ?? null)),
    onSuccess: () => { setTexto(''); setPonto(null); toast.success('Comentário enviado à agência.'); recarregar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const decidir = useMutation({
    mutationFn: (d: Decisao) => (modoVisualizacao ? demo() : decidirPublico(token, item.creative_id, d, d === 'aprovado' ? '' : motivo.trim())),
    onSuccess: (_, d) => { setPedido(null); setMotivo(''); toast.success(d === 'aprovado' ? 'Aprovado! A agência foi avisada.' : 'Resposta enviada à agência.'); recarregar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const marcadores = item.comentarios.map((c, i) => ({ id: c.id, numero: i + 1, file_id: c.arquivo, x: c.x, y: c.y }))
  const s = SITUACAO[item.situacao]

  return (
    <section className="overflow-hidden rounded-xl bg-card shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
        <div>
          <h2 className="font-display text-lg font-semibold">{item.nome}</h2>
          <p className="text-xs text-muted-foreground">
            {nomeFormato(item.formato)} · {nomePlataforma(item.plataforma)} · versão {item.versao.numero}
            {item.publicacao && ` · publicação prevista ${dataHora(item.publicacao)}`}
            {item.prazo && ` · responder até ${data(item.prazo)}`}
          </p>
        </div>
        <Badge variant={s.variante}>{s.nome}</Badge>
      </div>
      <div className="grid gap-5 p-4 lg:grid-cols-[1fr_360px]">
        <div className="space-y-3">
          {erroUrls && <p className="text-xs text-destructive">{erroUrls}</p>}
          <Visualizador
            arquivos={item.arquivos.map((a) => ({ id: a.id, nome: a.nome, tipo: a.tipo, url: urls[a.id] }))}
            marcadores={marcadores}
            ponto={ponto}
            carregando={carregandoUrls}
            onMarcar={pendente ? (file_id, x, y) => setPonto({ file_id, x, y }) : undefined}
          />
          {(item.versao.titulo || item.versao.legenda || item.versao.cta || item.versao.link) && (
            <div className="space-y-2 rounded-lg border p-3 text-sm">
              {item.versao.titulo && <p><b>{item.versao.titulo}</b></p>}
              {item.versao.legenda && <p className="whitespace-pre-wrap">{item.versao.legenda}</p>}
              <p className="flex flex-wrap gap-3 text-xs">
                {item.versao.cta && <span className="rounded bg-muted px-2 py-0.5">{item.versao.cta}</span>}
                {item.versao.link && <a href={item.versao.link} target="_blank" rel="noopener noreferrer nofollow" className="flex items-center gap-1 text-primary hover:underline"><ExternalLink className="size-3" /> {item.versao.link}</a>}
              </p>
            </div>
          )}
        </div>

        <div className="space-y-4">
          {item.decisao && (
            <div className="rounded-lg border p-3 text-sm">
              <Badge variant={DECISOES[item.decisao.decisao].variante}>{DECISOES[item.decisao.decisao].nome}</Badge>
              {item.decisao.comentario && <p className="mt-1 whitespace-pre-wrap">{item.decisao.comentario}</p>}
              <p className="mt-1 text-[11px] text-muted-foreground">{dataHora(item.decisao.em)}</p>
            </div>
          )}
          {pendente && (
            pedido ? (
              <div className="space-y-2 rounded-lg border p-3">
                <p className="text-sm font-medium">{pedido === 'ajustes' ? 'O que precisa mudar?' : 'Por que reprovar?'}</p>
                <Textarea autoFocus rows={3} maxLength={5000} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: trocar a foto e aumentar o preço em destaque" />
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setPedido(null)}>Voltar</Button>
                  <Button size="sm" variant={pedido === 'reprovado' ? 'destructive' : 'default'} disabled={!motivo.trim() || decidir.isPending} onClick={() => decidir.mutate(pedido)}>
                    {decidir.isPending && <Loader2 className="animate-spin" />} Enviar
                  </Button>
                </div>
              </div>
            ) : (
              <div className="grid gap-2">
                <Button className="bg-success text-white hover:bg-success/90" disabled={decidir.isPending} onClick={() => window.confirm(`Aprovar "${item.nome}" (versão ${item.versao.numero})?`) && decidir.mutate('aprovado')}>
                  {decidir.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Aprovar
                </Button>
                <div className="grid grid-cols-2 gap-2">
                  <Button variant="outline" onClick={() => setPedido('ajustes')}><RotateCcw /> Pedir ajustes</Button>
                  <Button variant="outline" className="text-destructive" onClick={() => setPedido('reprovado')}><XCircle /> Reprovar</Button>
                </div>
              </div>
            )
          )}
          {item.situacao === 'substituido' && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Clock className="size-4" /> Você receberá um novo link quando a próxima versão estiver pronta.</p>}

          <div>
            <p className="mb-2 flex items-center gap-1.5 text-sm font-medium"><MessageSquare className="size-4" /> Comentários</p>
            {!item.comentarios.length ? <p className="text-xs text-muted-foreground">Nenhum comentário.</p> : (
              <ul className="space-y-2">
                {item.comentarios.map((c, i) => (
                  <li key={c.id} className={cn('rounded-md border p-2.5 text-sm', c.cliente ? 'bg-primary/5' : 'bg-muted/30')}>
                    <div className="flex items-center gap-2 text-xs">
                      <span className="flex size-5 items-center justify-center rounded-full bg-primary text-[10px] font-bold text-primary-foreground">{i + 1}</span>
                      <span className="font-medium">{c.autor}</span>
                      {!c.cliente && <Badge variant="neutral" className="text-[10px]">Agência</Badge>}
                      {c.x !== null && <MapPin className="size-3 text-muted-foreground" />}
                      {c.resolvido && <Badge variant="success" className="text-[10px]">Resolvido</Badge>}
                      <span className="ml-auto text-muted-foreground">{dataHora(c.em)}</span>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap">{c.texto}</p>
                  </li>
                ))}
              </ul>
            )}
            {pendente && (
              <form className="mt-2 space-y-2" onSubmit={(e) => { e.preventDefault(); if (texto.trim()) comentar.mutate() }}>
                {ponto && (
                  <p className="flex items-center gap-1 text-xs text-warning"><MapPin className="size-3.5" /> No ponto marcado
                    <button type="button" aria-label="Remover ponto" className="text-muted-foreground" onClick={() => setPonto(null)}><X className="size-3.5" /></button></p>
                )}
                <Textarea rows={2} maxLength={5000} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escreva um comentário…" />
                <Button size="sm" type="submit" variant="outline" disabled={!texto.trim() || comentar.isPending}>{comentar.isPending && <Loader2 className="animate-spin" />} Comentar</Button>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
