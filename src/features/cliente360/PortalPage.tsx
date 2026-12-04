import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, ExternalLink, FileText, FolderKanban, Inbox, Loader2, LogOut, MessageSquare, Palette, RotateCcw, Wallet, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Marca } from '@/features/auth/AuthLayout'
import { useAuth } from '@/features/auth/AuthProvider'
import { CamposFormulario } from '@/features/briefings/CamposFormulario'
import { validar, type Respostas } from '@/features/briefings/regras'
import { chavesCri, urlsAssinadas } from '@/features/criativos/api'
import { nomeFormato, nomePlataforma } from '@/features/criativos/regras'
import { Visualizador } from '@/features/criativos/Visualizador'
import { SITUACOES_PROJETO } from '@/features/operacao/regras'
import { numeroProposta } from '@/features/propostas/regras'
import { brl, data } from '@/lib/format'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import { aceitarPropostaPortal, chaves360, decidirPortal, enviarFormularioPortal, visaoPortal, type PortalCliente } from './api'
import { ConversaPortal } from './Componentes'

export function PortalPage() {
  const { session, iniciando, carregandoConta, conta, sair } = useAuth()
  const q = useQuery({ queryKey: chaves360.portal(), queryFn: visaoPortal, enabled: Boolean(session && conta?.portal) && !modoVisualizacao, refetchInterval: 120_000 })
  const [sel, setSel] = useState('')
  if (iniciando || carregandoConta) return <Carregando texto="Verificando acesso…" />
  if (!session) return <Navigate to="/login" replace state={{ de: '/portal' }} />
  if (conta?.org) return (
    <div className="mx-auto mt-16 max-w-md space-y-3 px-4 text-center">
      <h1 className="text-xl font-semibold">Este é o portal dos clientes</h1>
      <p className="text-sm text-muted-foreground">Você é da equipe de uma agência. Para ver como o cliente enxerga, use uma conta de cliente.</p>
      <Button asChild><Link to="/">Voltar ao sistema</Link></Button>
    </div>
  )
  const clientes = q.data ?? []
  const c = clientes.find((x) => x.client_id === sel) ?? clientes[0]
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-4 py-3">
          <Marca />
          <div className="flex items-center gap-2">
            {clientes.length > 1 && (
              <NativeSelect className="w-48" value={c?.client_id ?? ''} onChange={(e) => setSel(e.target.value)} aria-label="Empresa">
                {clientes.map((x) => <option key={x.client_id} value={x.client_id}>{x.empresa}</option>)}
              </NativeSelect>
            )}
            <span className="hidden text-sm text-muted-foreground sm:inline">{conta?.nome}</span>
            <Button size="sm" variant="ghost" onClick={() => void sair()}><LogOut /> Sair</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        {q.isLoading ? <Carregando /> : q.error ? <ErroCarregamento mensagem={mensagemErro(q.error)} /> : !c ? (
          <p className="py-16 text-center text-muted-foreground">{modoVisualizacao ? 'Modo visualização: o portal aparece com uma conta de cliente real.' : 'Seu acesso ainda não foi liberado. Fale com a agência.'}</p>
        ) : <Conteudo c={c} />}
      </main>
    </div>
  )
}

function Conteudo({ c }: { c: PortalCliente }) {
  return (
    <div className="space-y-5">
      <div>
        <p className="text-sm text-muted-foreground">{c.agencia}</p>
        <h1 className="font-display text-2xl font-bold">{c.empresa}</h1>
        <p className="text-sm text-muted-foreground">Respondemos as mensagens em até {c.prazo_resposta_horas} h úteis.</p>
      </div>
      <Tabs defaultValue={c.aprovacoes.length ? 'aprovacoes' : 'inicio'}>
        <TabsList className="flex-wrap">
          <TabsTrigger value="inicio"><FolderKanban className="mr-1 size-4" /> Projetos</TabsTrigger>
          <TabsTrigger value="aprovacoes"><Palette className="mr-1 size-4" /> Aprovações {c.aprovacoes.length > 0 && <Badge variant="info" className="ml-1">{c.aprovacoes.length}</Badge>}</TabsTrigger>
          {c.propostas.length > 0 && <TabsTrigger value="propostas"><FileText className="mr-1 size-4" /> Propostas</TabsTrigger>}
          {c.formularios.length > 0 && <TabsTrigger value="solicitar"><Inbox className="mr-1 size-4" /> Solicitar</TabsTrigger>}
          {c.financeiro && <TabsTrigger value="financeiro"><Wallet className="mr-1 size-4" /> Financeiro</TabsTrigger>}
          <TabsTrigger value="conversa"><MessageSquare className="mr-1 size-4" /> Conversa {c.nao_lidas > 0 && <Badge variant="danger" className="ml-1">{c.nao_lidas}</Badge>}</TabsTrigger>
        </TabsList>
        <TabsContent value="inicio" className="mt-4 space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            {c.projetos.map((p) => {
              const s = SITUACOES_PROJETO.find((x) => x.id === p.situacao) ?? SITUACOES_PROJETO[0]
              return (
                <div key={p.id} className="space-y-2 rounded-lg bg-card p-4 shadow-card">
                  <div className="flex items-center justify-between gap-2"><p className="font-medium">{p.nome}</p><Badge variant={s.variante}>{s.nome}</Badge></div>
                  <div className="h-2 rounded-full bg-muted"><div className="h-full rounded-full bg-primary" style={{ width: `${p.progresso}%` }} /></div>
                  <p className="text-xs text-muted-foreground">{p.progresso}% concluído{p.entrega && ` · entrega prevista ${data(p.entrega)}`}</p>
                  {p.fases.length > 0 && (
                    <ol className="space-y-0.5 text-xs">{p.fases.map((f, i) => <li key={i}><b>{f.nome}</b> <span className="text-muted-foreground">{f.inicio ? `${data(f.inicio)} – ${data(f.fim)}` : ''}</span></li>)}</ol>
                  )}
                </div>
              )
            })}
            {!c.projetos.length && <p className="text-sm text-muted-foreground">Nenhum projeto em andamento.</p>}
          </div>
          {c.entregas.length > 0 && (
            <section>
              <p className="mb-2 text-sm font-medium">Entregas recentes</p>
              <ul className="space-y-1.5">{c.entregas.map((e, i) => (
                <li key={i} className="flex items-center gap-2 rounded-md border bg-card p-2 text-sm"><CheckCircle2 className="size-4 text-success" /><span className="flex-1">{e.nome}</span>
                  {e.link && <a href={e.link} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs text-primary hover:underline"><ExternalLink className="size-3" /> ver</a>}
                  <span className="text-xs text-muted-foreground">{e.publicado_em ? `publicado ${data(e.publicado_em.slice(0, 10))}` : e.situacao}</span></li>
              ))}</ul>
            </section>
          )}
        </TabsContent>
        <TabsContent value="aprovacoes" className="mt-4 space-y-4">
          {!c.aprovacoes.length ? <p className="text-sm text-muted-foreground">Nada aguardando sua aprovação. 🎉</p> : c.aprovacoes.map((a) => <AprovacaoPortal key={a.id} a={a} />)}
        </TabsContent>
        <TabsContent value="propostas" className="mt-4 space-y-4">{c.propostas.map((p) => <PropostaPortal key={p.id} p={p} />)}</TabsContent>
        <TabsContent value="solicitar" className="mt-4 space-y-4">{c.formularios.map((f) => <SolicitacaoPortal key={f.id} cliente={c.client_id} f={f} />)}</TabsContent>
        {c.financeiro && (
          <TabsContent value="financeiro" className="mt-4">
            <ul className="space-y-1.5">{c.financeiro.map((e, i) => (
              <li key={i} className="flex items-center gap-2 rounded-md border bg-card p-2.5 text-sm">
                <span className="flex-1">{e.descricao}</span><span className="tabular-nums">{brl(e.valor)}</span>
                <span className="w-40 text-right text-xs">{e.pago_em ? <span className="text-success">pago em {data(e.pago_em)}</span> : <span className={e.vencimento < new Date().toISOString().slice(0, 10) ? 'text-destructive' : 'text-muted-foreground'}>vence {data(e.vencimento)}</span>}</span>
              </li>
            ))}{!c.financeiro.length && <p className="text-sm text-muted-foreground">Nenhuma cobrança.</p>}</ul>
          </TabsContent>
        )}
        <TabsContent value="conversa" className="mt-4"><ConversaPortal org={c.org_id} cliente={c.client_id} lado="cliente" /></TabsContent>
      </Tabs>
    </div>
  )
}

function AprovacaoPortal({ a }: { a: PortalCliente['aprovacoes'][number] }) {
  const qc = useQueryClient()
  const caminhos = a.versao?.arquivos.map((f) => f.caminho) ?? []
  const urls = useQuery({ queryKey: chavesCri.urls(caminhos), queryFn: () => urlsAssinadas(caminhos), enabled: caminhos.length > 0 })
  const [pedido, setPedido] = useState<'ajustes' | 'reprovado' | null>(null)
  const [motivo, setMotivo] = useState('')
  const decidir = useMutation({
    mutationFn: (d: 'aprovado' | 'ajustes' | 'reprovado') => decidirPortal(a.id, d, d === 'aprovado' ? '' : motivo.trim()),
    onSuccess: (_, d) => { toast.success(d === 'aprovado' ? 'Aprovado! A agência foi avisada.' : 'Resposta enviada.'); void qc.invalidateQueries({ queryKey: chaves360.portal() }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <section className="grid gap-4 rounded-xl bg-card p-4 shadow-card lg:grid-cols-[1fr_320px]">
      <div className="space-y-2">
        <Visualizador arquivos={(a.versao?.arquivos ?? []).map((f) => ({ id: f.id, nome: f.nome, tipo: f.tipo, url: urls.data?.[f.caminho] }))} carregando={urls.isLoading} />
        {a.versao?.legenda && <p className="whitespace-pre-wrap rounded-md border p-3 text-sm">{a.versao.legenda}</p>}
      </div>
      <div className="space-y-3">
        <div><p className="font-display text-lg font-semibold">{a.nome}</p><p className="text-xs text-muted-foreground">{nomeFormato(a.formato)} · {nomePlataforma(a.plataforma)} · versão {a.versao?.numero}{a.prazo && ` · responder até ${data(a.prazo)}`}</p></div>
        {pedido ? (
          <div className="space-y-2">
            <Textarea autoFocus rows={3} maxLength={5000} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="O que precisa mudar?" />
            <div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => setPedido(null)}>Voltar</Button>
              <Button size="sm" variant={pedido === 'reprovado' ? 'destructive' : 'default'} disabled={!motivo.trim() || decidir.isPending} onClick={() => decidir.mutate(pedido)}>Enviar</Button></div>
          </div>
        ) : (
          <div className="grid gap-2">
            <Button className="bg-success text-white hover:bg-success/90" disabled={decidir.isPending} onClick={() => window.confirm(`Aprovar "${a.nome}"?`) && decidir.mutate('aprovado')}>{decidir.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Aprovar</Button>
            <div className="grid grid-cols-2 gap-2">
              <Button variant="outline" onClick={() => setPedido('ajustes')}><RotateCcw /> Pedir ajustes</Button>
              <Button variant="outline" className="text-destructive" onClick={() => setPedido('reprovado')}><XCircle /> Reprovar</Button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}

function PropostaPortal({ p }: { p: PortalCliente['propostas'][number] }) {
  const qc = useQueryClient()
  const [doc, setDoc] = useState('')
  const aceitar = useMutation({
    mutationFn: () => aceitarPropostaPortal(p.id, doc.trim()),
    onSuccess: () => { toast.success('Proposta aceita! A agência foi avisada.'); void qc.invalidateQueries({ queryKey: chaves360.portal() }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const d = p.documento
  return (
    <section className="space-y-3 rounded-xl bg-card p-5 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><p className="text-xs text-muted-foreground">Proposta {numeroProposta(p.numero)}{p.validade && ` · válida até ${data(p.validade)}`}</p><p className="font-display text-lg font-semibold">{p.titulo}</p></div>
        {p.situacao === 'aceita' ? <Badge variant="success">Aceita</Badge> : <Badge variant="info">Aguardando você</Badge>}
      </div>
      {d.introducao && <p className="whitespace-pre-wrap text-sm">{d.introducao}</p>}
      <ul className="divide-y rounded-md border text-sm">{d.itens.map((i, k) => (
        <li key={k} className="flex justify-between gap-2 p-2.5"><span><b>{i.descricao}</b>{i.detalhes && <span className="block text-xs text-muted-foreground">{i.detalhes}</span>}</span><span className="whitespace-nowrap tabular-nums">{brl(i.total)}{i.cobranca === 'mensal' && '/mês'}</span></li>
      ))}</ul>
      <p className="text-right text-sm">{p.total_mensal > 0 && <>Mensal: <b>{brl(p.total_mensal)}</b> </>}{p.total_pontual > 0 && <>· Único: <b>{brl(p.total_pontual)}</b></>}</p>
      {d.termos && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{d.termos}</p>}
      {p.situacao !== 'aceita' && (
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <Input className="w-56" placeholder="CPF ou CNPJ (opcional)" maxLength={30} value={doc} onChange={(e) => setDoc(e.target.value)} />
          <Button className="bg-success text-white hover:bg-success/90" disabled={aceitar.isPending} onClick={() => window.confirm('Confirmar o aceite desta proposta? Ele fica registrado com data e hora.') && aceitar.mutate()}>
            {aceitar.isPending ? <Loader2 className="animate-spin" /> : <CheckCircle2 />} Aceitar proposta
          </Button>
        </div>
      )}
    </section>
  )
}

function SolicitacaoPortal({ cliente, f }: { cliente: string; f: PortalCliente['formularios'][number] }) {
  const [r, setR] = useState<Respostas>({})
  const [erros, setErros] = useState<Record<string, string>>({})
  const enviar = useMutation({
    mutationFn: () => enviarFormularioPortal(cliente, f.id, r),
    onSuccess: (m) => { toast.success(m); setR({}) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <details className="rounded-xl bg-card p-4 shadow-card">
      <summary className="cursor-pointer font-medium">{f.nome} <span className="text-xs font-normal text-muted-foreground">{f.descricao}</span></summary>
      <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); const er = validar(f.campos, r); setErros(er); if (!Object.keys(er).length) enviar.mutate() }}>
        <CamposFormulario campos={f.campos} valores={r} onChange={setR} erros={erros} />
        <Button type="submit" disabled={enviar.isPending}>{enviar.isPending && <Loader2 className="animate-spin" />} Enviar</Button>
      </form>
    </details>
  )
}
