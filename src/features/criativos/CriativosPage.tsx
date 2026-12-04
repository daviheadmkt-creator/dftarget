import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CalendarClock, Eye, Pencil, Plus, Search, Send, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento, Vazio } from '@/components/common/Estados'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes } from '@/features/crm/api'
import { data, dataHora, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import { chavesCri, excluirAprovador, listarAprovadores, listarCriativos, listarLinks, revogarLink, type Aprovador, type Criativo } from './api'
import { CriativoPainel } from './CriativoPainel'
import { AprovadorDialog, EnviarClienteDialog } from './Envio'
import { CriativoDialog } from './Formularios'
import { atrasado, ETAPAS, indicadores, nomeFormato, nomePlataforma, PLATAFORMAS } from './regras'

export function CriativosPage() {
  const { org, pode } = useAuth()
  const [params, setParams] = useSearchParams()
  const aba = params.get('aba') ?? 'quadro'
  const q = useQuery({ queryKey: chavesCri.lista(org), queryFn: () => listarCriativos(org) })
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const { nome } = useEquipe()
  const [busca, setBusca] = useState('')
  const [cliente, setCliente] = useState('')
  const [plataforma, setPlataforma] = useState('')
  const [ocultarFinal, setOcultarFinal] = useState(true)
  const [novo, setNovo] = useState(false)
  const [abertoId, setAbertoId] = useState<string | null>(null)
  const [envio, setEnvio] = useState<{ clienteId: string; pre?: string } | null>(null)
  const dia = hoje()
  const nomeCliente = (id: string) => clientes.data?.find((c) => c.id === id)?.company ?? 'Cliente'

  const criativos = q.data ?? []
  const filtrados = useMemo(() => {
    const t = busca.trim().toLowerCase()
    return criativos.filter(
      (c) => (!cliente || c.client_id === cliente) && (!plataforma || c.platform === plataforma) && (!t || `${c.name} ${nomeCliente(c.client_id)}`.toLowerCase().includes(t)),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [criativos, busca, cliente, plataforma, clientes.data])
  const ind = indicadores(criativos, dia)
  const colunas = ETAPAS.filter((e) => !ocultarFinal || !['publicado', 'reprovado'].includes(e.id))
  const aberto = criativos.find((c) => c.id === abertoId) ?? null
  const clientesComPronto = [...new Set(criativos.filter((c) => c.status === 'aguardando_cliente').map((c) => c.client_id))]

  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />

  return (
    <div className="space-y-4">
      <PageHeader
        titulo="Criativos"
        descricao="Peças com versões, revisão interna e aprovação do cliente por link seguro."
        acoes={pode.editar && (
          <div className="flex flex-wrap gap-2">
            {clientesComPronto.length > 0 && (
              <Button variant="outline" onClick={() => setEnvio({ clienteId: cliente && clientesComPronto.includes(cliente) ? cliente : clientesComPronto[0] })}><Send /> Enviar ao cliente</Button>
            )}
            <Button onClick={() => setNovo(true)}><Plus /> Novo criativo</Button>
          </div>
        )}
      />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        {[
          ['Em produção', ind.producao], ['Revisão interna', ind.revisao], ['Com o cliente', ind.cliente],
          ['Aprovados / agendados', ind.aprovados], ['Publicados', ind.publicados], ['Prazo de aprovação vencido', ind.atrasados],
        ].map(([r, v], i) => (
          <div key={r} className="rounded-lg bg-card p-4 shadow-card">
            <div className="text-xs text-muted-foreground">{r}</div>
            <div className={cn('mt-1 font-display text-xl font-bold', i === 5 && Number(v) > 0 && 'text-destructive')}>{v}</div>
          </div>
        ))}
      </div>

      <Tabs value={aba} onValueChange={(v) => setParams({ aba: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="quadro">Quadro</TabsTrigger>
          <TabsTrigger value="links">Links enviados</TabsTrigger>
          <TabsTrigger value="aprovadores">Aprovadores</TabsTrigger>
        </TabsList>

        <TabsContent value="quadro" className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-56 flex-1 sm:max-w-xs">
              <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-9" placeholder="Buscar criativo ou cliente…" value={busca} onChange={(e) => setBusca(e.target.value)} />
            </div>
            <NativeSelect className="w-48" value={cliente} onChange={(e) => setCliente(e.target.value)} aria-label="Cliente">
              <option value="">Todos os clientes</option>
              {clientes.data?.map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
            </NativeSelect>
            <NativeSelect className="w-40" value={plataforma} onChange={(e) => setPlataforma(e.target.value)} aria-label="Plataforma">
              <option value="">Todas as plataformas</option>
              {PLATAFORMAS.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </NativeSelect>
            <label className="flex items-center gap-2 text-sm text-muted-foreground">
              <input type="checkbox" className="accent-primary" checked={ocultarFinal} onChange={(e) => setOcultarFinal(e.target.checked)} /> Ocultar publicados e reprovados
            </label>
          </div>
          {q.isLoading ? <Carregando /> : !criativos.length ? (
            <div className="rounded-lg bg-card shadow-card">
              <Vazio titulo="Nenhum criativo ainda" descricao="Cadastre as peças dos clientes: cada alteração vira uma versão e a aprovação fica registrada." acao={pode.editar && <Button onClick={() => setNovo(true)}><Plus /> Novo criativo</Button>} />
            </div>
          ) : (
            <div className="flex gap-3 overflow-x-auto pb-2">
              {colunas.map((col) => {
                const itens = filtrados.filter((c) => c.status === col.id)
                return (
                  <div key={col.id} className="flex w-64 shrink-0 flex-col rounded-lg bg-muted/40 p-2">
                    <div className="mb-2 flex items-center gap-2 px-1 text-sm font-medium">
                      <span className={cn('size-2 rounded-full', col.cor)} /> {col.nome} <span className="ml-auto text-xs text-muted-foreground">{itens.length}</span>
                    </div>
                    <div className="space-y-2">
                      {itens.map((c) => <Cartao key={c.id} c={c} cliente={nomeCliente(c.client_id)} responsavel={nome(c.owner_id)} dia={dia} onAbrir={() => setAbertoId(c.id)} />)}
                      {!itens.length && <p className="px-1 py-3 text-center text-xs text-muted-foreground">—</p>}
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </TabsContent>

        <TabsContent value="links" className="mt-4">
          <AbaLinks criativos={criativos} nomeCliente={nomeCliente} />
        </TabsContent>
        <TabsContent value="aprovadores" className="mt-4">
          <AbaAprovadores clientes={(clientes.data ?? []).map((c) => ({ id: c.id, nome: c.company, ativo: c.active }))} />
        </TabsContent>
      </Tabs>

      {novo && <CriativoDialog onFechar={() => setNovo(false)} onCriado={(id) => setAbertoId(id)} />}
      {aberto && (
        <CriativoPainel
          key={aberto.id}
          criativo={aberto}
          nomeCliente={nomeCliente(aberto.client_id)}
          onFechar={() => setAbertoId(null)}
          onEnviarCliente={(c) => setEnvio({ clienteId: c.client_id, pre: c.id })}
        />
      )}
      {envio && (
        <EnviarClienteDialog
          key={envio.clienteId}
          clienteId={envio.clienteId}
          nomeCliente={nomeCliente(envio.clienteId)}
          criativos={criativos}
          preSelecionado={envio.pre}
          onFechar={() => setEnvio(null)}
        />
      )}
    </div>
  )
}

function Cartao({ c, cliente, responsavel, dia, onAbrir }: { c: Criativo; cliente: string; responsavel: string; dia: string; onAbrir: () => void }) {
  const late = atrasado(c, dia)
  return (
    <button onClick={onAbrir} className="w-full rounded-md border bg-card p-3 text-left shadow-card transition hover:border-primary">
      <p className="line-clamp-2 text-sm font-medium">{c.name}</p>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">{cliente}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        <Badge variant="neutral" className="text-[10px]">{nomePlataforma(c.platform)}</Badge>
        <Badge variant="neutral" className="text-[10px]">{nomeFormato(c.format)}</Badge>
        <Badge variant="default" className="text-[10px]">v{c.current_version}</Badge>
      </div>
      <div className="mt-2 flex items-center justify-between gap-1 text-[11px] text-muted-foreground">
        <span className="flex min-w-0 items-center gap-1 truncate"><UserRound className="size-3 shrink-0" /> {responsavel}</span>
        {late ? (
          <span className="flex items-center gap-1 font-medium text-destructive"><AlertTriangle className="size-3" /> {data(c.approval_due).slice(0, 5)}</span>
        ) : c.publish_at ? (
          <span className="flex items-center gap-1"><CalendarClock className="size-3" /> {dataHora(c.publish_at).slice(0, 5)}</span>
        ) : null}
      </div>
    </button>
  )
}

function AbaLinks({ criativos, nomeCliente }: { criativos: Criativo[]; nomeCliente: (id: string) => string }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const links = useQuery({ queryKey: chavesCri.links(org), queryFn: () => listarLinks(org) })
  const aprovadores = useQuery({ queryKey: chavesCri.aprovadores(org), queryFn: () => listarAprovadores(org) })
  const revogar = useMutation({
    mutationFn: (id: string) => revogarLink(id),
    onSuccess: () => { toast.success('Link revogado: ele não abre mais.'); void qc.invalidateQueries({ queryKey: chavesCri.links(org) }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  if (links.isLoading) return <Carregando />
  if (!links.data?.length) return <div className="rounded-lg bg-card shadow-card"><Vazio titulo="Nenhum link enviado" descricao="Depois da revisão interna, envie os materiais para o cliente aprovar." /></div>
  const agora = new Date().toISOString()
  return (
    <div className="overflow-x-auto rounded-lg bg-card shadow-card">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Enviado</TableHead>
            <TableHead>Cliente / aprovador</TableHead>
            <TableHead>Materiais</TableHead>
            <TableHead>Visualização</TableHead>
            <TableHead>Situação</TableHead>
            <TableHead />
          </TableRow>
        </TableHeader>
        <TableBody>
          {links.data.map((l) => {
            const situacao = l.revoked_at ? { n: 'Revogado', v: 'neutral' as const } : l.expires_at < agora ? { n: 'Expirado', v: 'neutral' as const } : { n: `Válido até ${dataHora(l.expires_at)}`, v: 'success' as const }
            const ap = aprovadores.data?.find((a) => a.id === l.approver_id)
            return (
              <TableRow key={l.id}>
                <TableCell className="whitespace-nowrap text-xs">{dataHora(l.created_at)}</TableCell>
                <TableCell><div className="font-medium">{nomeCliente(l.client_id)}</div><div className="text-xs text-muted-foreground">{ap?.name ?? '—'}</div></TableCell>
                <TableCell className="max-w-64 text-xs">
                  {l.creative_link_items.map((i) => criativos.find((c) => c.id === i.creative_id)?.name ?? 'Criativo').join(', ')}
                </TableCell>
                <TableCell className="text-xs">
                  {l.first_viewed_at ? <span className="flex items-center gap-1"><Eye className="size-3.5 text-success" /> {l.views}× · último {dataHora(l.last_viewed_at)}</span> : <span className="text-muted-foreground">Ainda não abriu</span>}
                </TableCell>
                <TableCell><Badge variant={situacao.v}>{situacao.n}</Badge></TableCell>
                <TableCell className="text-right">
                  {pode.editar && !l.revoked_at && l.expires_at >= agora && (
                    <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" disabled={revogar.isPending}
                      onClick={() => window.confirm('Revogar o link? O cliente não conseguirá mais abrir.') && revogar.mutate(l.id)}>Revogar</Button>
                  )}
                </TableCell>
              </TableRow>
            )
          })}
        </TableBody>
      </Table>
    </div>
  )
}

function AbaAprovadores({ clientes }: { clientes: { id: string; nome: string; ativo: boolean }[] }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesCri.aprovadores(org), queryFn: () => listarAprovadores(org) })
  const [editando, setEditando] = useState<{ clienteId: string; a?: Aprovador } | null>(null)
  const [novoCliente, setNovoCliente] = useState('')
  const excluir = useMutation({
    mutationFn: (id: string) => excluirAprovador(id),
    onSuccess: () => { toast.success('Aprovador excluído.'); void qc.invalidateQueries({ queryKey: chavesCri.aprovadores(org) }) },
    onError: (e) => toast.error(/foreign key|violates/i.test(String((e as Error).message)) ? 'Este aprovador já recebeu links. Desative-o em vez de excluir.' : mensagemErro(e)),
  })
  if (q.isLoading) return <Carregando />
  const porCliente = clientes.filter((c) => c.ativo || q.data?.some((a) => a.client_id === c.id))
  return (
    <div className="space-y-3">
      {pode.editar && (
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect className="w-56" value={novoCliente} onChange={(e) => setNovoCliente(e.target.value)} aria-label="Cliente do novo aprovador">
            <option value="">Escolha o cliente…</option>
            {clientes.filter((c) => c.ativo).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </NativeSelect>
          <Button variant="outline" disabled={!novoCliente} onClick={() => setEditando({ clienteId: novoCliente })}><Plus /> Novo aprovador</Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Aprovadores são os contatos do cliente que recebem o link. Não precisam de conta no sistema.</p>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {porCliente.map((c) => {
          const lista = (q.data ?? []).filter((a) => a.client_id === c.id)
          if (!lista.length) return null
          return (
            <div key={c.id} className="rounded-lg bg-card p-4 shadow-card">
              <p className="mb-2 font-medium">{c.nome}</p>
              <ul className="space-y-2">
                {lista.map((a) => (
                  <li key={a.id} className={cn('flex items-start gap-2 text-sm', !a.active && 'opacity-60')}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate">{a.name} {!a.active && <Badge variant="neutral" className="ml-1 text-[10px]">Inativo</Badge>}</p>
                      <p className="truncate text-xs text-muted-foreground">{[a.role_title, a.phone, a.email].filter(Boolean).join(' · ') || 'Sem contato'}</p>
                    </div>
                    {pode.editar && (
                      <>
                        <button aria-label={`Editar ${a.name}`} className="text-muted-foreground hover:text-primary" onClick={() => setEditando({ clienteId: c.id, a })}><Pencil className="size-4" /></button>
                        <button className="text-xs text-muted-foreground hover:text-destructive" onClick={() => window.confirm(`Excluir ${a.name}?`) && excluir.mutate(a.id)}>Excluir</button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )
        })}
      </div>
      {!q.data?.length && <div className="rounded-lg bg-card shadow-card"><Vazio titulo="Nenhum aprovador cadastrado" descricao="Cadastre quem aprova as peças em cada cliente (nome e WhatsApp ou e-mail)." /></div>}
      {editando && <AprovadorDialog clienteId={editando.clienteId} aprovador={editando.a} onFechar={() => setEditando(null)} />}
    </div>
  )
}
