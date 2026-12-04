import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Bot, Download, Loader2, Plus, Receipt, RefreshCw, Send, Trash2, Webhook as IconeWebhook, Inbox } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input, NativeSelect } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { dataHora, hoje } from '@/lib/format'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import {
  chavesInt, configurarAsaas, criarToken, desconectarAsaas, excluirWebhook, gerarTokenAsaas, gerarTokenLeads, lerStatus, linhasContabeis,
  listarEntregas, listarTokens, listarWebhooks, revogarToken, revogarTokenLeads, salvarWebhook, testarWebhook, trocarSegredo, type Webhook,
} from './api'
import { Copiavel, SegredoUmaVez } from './Copiavel'
import { ConfigWhatsApp } from '@/features/whatsapp/ConfigWhatsApp'
import { csvContabil, EVENTOS_WEBHOOK, exemploLead, exemploMcp, exemploVerificacao, nomeEvento, urlBase } from './regras'

function Cartao({ icone: Icone, titulo, descricao, children }: { icone: typeof Receipt; titulo: string; descricao: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3 rounded-lg bg-card p-5 shadow-card">
      <div className="flex items-start gap-3">
        <div className="rounded-md bg-primary/10 p-2 text-primary"><Icone className="size-5" /></div>
        <div><h2 className="font-semibold">{titulo}</h2><p className="text-sm text-muted-foreground">{descricao}</p></div>
      </div>
      {children}
    </section>
  )
}

/** Configurações → Integrações */
export function IntegracoesConfig() {
  const { pode } = useAuth()
  if (modoVisualizacao) return <p className="rounded-md border border-warning/40 bg-warning/10 p-3 text-sm">Modo visualização: as integrações ficam disponíveis quando o banco estiver conectado.</p>
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      {pode.financeiro && <Asaas />}
      {pode.financeiro && <ExportacaoContabil />}
      {pode.administrar && <ConfigWhatsApp />}
      {pode.administrar && <Webhooks />}
      {pode.administrar && <EntradaLeads />}
      <TokensMcp />
    </div>
  )
}

/* ------------------------------------------------------------------ Asaas */
function Asaas() {
  const { org } = useAuth()
  const qc = useQueryClient()
  const st = useQuery({ queryKey: chavesInt.status(org), queryFn: () => lerStatus(org) })
  const [amb, setAmb] = useState<'sandbox' | 'producao' | null>(null)
  const [chave, setChave] = useState('')
  const [token, setToken] = useState<string | null>(null)
  const a = st.data?.asaas
  const ambiente = amb ?? a?.ambiente ?? 'sandbox'
  const atualizar = () => void qc.invalidateQueries({ queryKey: chavesInt.status(org) })
  const salvar = useMutation({
    mutationFn: () => configurarAsaas(org, ambiente, chave.trim() || null),
    onSuccess: () => { toast.success('Asaas configurado.'); setChave(''); atualizar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const desconectar = useMutation({ mutationFn: () => desconectarAsaas(org), onSuccess: () => { toast.success('Asaas desconectado.'); atualizar() }, onError: (e) => toast.error(mensagemErro(e)) })
  const gerar = useMutation({ mutationFn: () => gerarTokenAsaas(org), onSuccess: (t) => { setToken(t); atualizar() }, onError: (e) => toast.error(mensagemErro(e)) })
  return (
    <Cartao icone={Receipt} titulo="Asaas · cobranças" descricao="Gere boleto/Pix/cartão a partir das receitas e receba a baixa automática quando o cliente pagar.">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {a?.conectado ? <Badge variant="success">Conectado · chave …{a.final_chave}</Badge> : <Badge variant="neutral">Não conectado</Badge>}
        {a?.conectado && <Badge variant={a.ambiente === 'producao' ? 'info' : 'default'}>{a.ambiente === 'producao' ? 'Produção' : 'Sandbox (testes)'}</Badge>}
        {a?.webhook ? <Badge variant="success">Baixa automática ativa</Badge> : a?.conectado && <Badge variant="danger">Falta o webhook</Badge>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Ambiente" htmlFor="as-amb">
          <NativeSelect id="as-amb" value={ambiente} onChange={(e) => setAmb(e.target.value as 'sandbox' | 'producao')}>
            <option value="sandbox">Sandbox (testes)</option><option value="producao">Produção</option>
          </NativeSelect>
        </Field>
        <Field label={a?.conectado ? 'Nova chave de API (opcional)' : 'Chave de API'} htmlFor="as-chave" ajuda="Asaas → Integrações → Chave de API. Fica guardada no cofre.">
          <Input id="as-chave" type="password" autoComplete="off" value={chave} onChange={(e) => setChave(e.target.value)} placeholder="$aact_..." />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={salvar.isPending} onClick={() => salvar.mutate()}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
        {a?.conectado && <Button variant="outline" disabled={gerar.isPending} onClick={() => (!a.webhook || window.confirm('Gerar novo token? O anterior para de funcionar.')) && gerar.mutate()}>{a.webhook ? 'Trocar token do webhook' : 'Ativar baixa automática'}</Button>}
        {a?.conectado && <Button variant="ghost" className="text-destructive" onClick={() => window.confirm('Desconectar o Asaas? A chave é apagada do cofre.') && desconectar.mutate()}>Desconectar</Button>}
      </div>
      {token && (
        <SegredoUmaVez titulo="Configure no Asaas → Integrações → Webhooks → Adicionar" valor={token} onFechar={() => setToken(null)}>
          <Copiavel rotulo="URL do webhook" texto={`${urlBase()}/api/asaas-webhook?org=${org}`} />
          <p className="text-xs text-muted-foreground">Cole o valor acima no campo “Token de autenticação”, versão da API v3, e marque os eventos de cobrança (Cobranças).</p>
        </SegredoUmaVez>
      )}
    </Cartao>
  )
}

/* ------------------------------------------------------------------ Contabilidade */
function ExportacaoContabil() {
  const { org } = useAuth()
  const mes = hoje().slice(0, 7)
  const [de, setDe] = useState(`${mes}-01`)
  const [ate, setAte] = useState(hoje())
  const [baixando, setBaixando] = useState(false)
  const baixar = async () => {
    if (!de || !ate || de > ate) return toast.error('Período inválido.')
    setBaixando(true)
    try {
      const linhas = await linhasContabeis(org, de, ate)
      if (!linhas.length) return toast.info('Nenhum lançamento no período.')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([csvContabil(linhas)], { type: 'text/csv;charset=utf-8' }))
      a.download = `lancamentos-${de}-a-${ate}.csv`
      a.click()
      URL.revokeObjectURL(a.href)
    } catch (e) {
      toast.error(mensagemErro(e))
    } finally {
      setBaixando(false)
    }
  }
  return (
    <Cartao icone={Download} titulo="Contabilidade · Conta Azul e outros" descricao="Planilha de receitas e despesas (por vencimento) para importar no Conta Azul, no sistema do contador ou no Excel.">
      <div className="flex flex-wrap items-end gap-2">
        <Field label="De" htmlFor="cx-de"><Input id="cx-de" type="date" value={de} onChange={(e) => setDe(e.target.value)} /></Field>
        <Field label="Até" htmlFor="cx-ate"><Input id="cx-ate" type="date" value={ate} onChange={(e) => setAte(e.target.value)} /></Field>
        <Button variant="outline" disabled={baixando} onClick={() => void baixar()}>{baixando ? <Loader2 className="animate-spin" /> : <Download />} Baixar planilha</Button>
      </div>
      <p className="text-xs text-muted-foreground">A conexão direta com a API do Conta Azul exige cadastrar um aplicativo no portal de desenvolvedores deles; quando tiver as credenciais, dá para ligar a sincronização automática.</p>
    </Cartao>
  )
}

/* ------------------------------------------------------------------ Webhooks */
function Webhooks() {
  const { org } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesInt.webhooks(org), queryFn: () => listarWebhooks(org) })
  const ent = useQuery({ queryKey: chavesInt.entregas(org), queryFn: () => listarEntregas(org), refetchInterval: 30_000 })
  const [edit, setEdit] = useState<Partial<Webhook> | null>(null)
  const [segredo, setSegredo] = useState<string | null>(null)
  const atualizar = () => { void qc.invalidateQueries({ queryKey: chavesInt.webhooks(org) }); void qc.invalidateQueries({ queryKey: chavesInt.entregas(org) }) }
  const salvar = useMutation({
    mutationFn: () => salvarWebhook(org, { id: edit?.id, url: edit?.url ?? '', description: edit?.description ?? '', events: edit?.events ?? [], active: edit?.active ?? true }),
    onSuccess: (r) => { if (r.segredo) setSegredo(r.segredo); toast.success('Webhook salvo.'); setEdit(null); atualizar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const acao = useMutation({
    mutationFn: async (a: { tipo: 'testar' | 'excluir' | 'segredo' | 'ativo'; w: Webhook }) => {
      if (a.tipo === 'testar') return testarWebhook(a.w.id)
      if (a.tipo === 'excluir') return excluirWebhook(a.w.id)
      if (a.tipo === 'segredo') return setSegredo(await trocarSegredo(a.w.id))
      return salvarWebhook(org, { ...a.w, active: !a.w.active })
    },
    onSuccess: (_r, a) => { if (a.tipo === 'testar') toast.success('Teste na fila: sai em até 1 minuto.'); atualizar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const evs = edit?.events ?? []
  return (
    <Cartao icone={IconeWebhook} titulo="Webhooks · enviar eventos" descricao="Avise outros sistemas (Zapier, Make, n8n, seu site) quando algo acontece no ERP. Cada envio é assinado e repetido em caso de falha.">
      {segredo && (
        <SegredoUmaVez titulo="Segredo de assinatura do webhook" valor={segredo} onFechar={() => setSegredo(null)}>
          <details className="text-xs"><summary className="cursor-pointer">Como conferir a assinatura</summary><pre className="mt-1 overflow-x-auto rounded bg-muted p-2">{exemploVerificacao}</pre></details>
        </SegredoUmaVez>
      )}
      <ul className="space-y-1.5">
        {q.data?.map((w) => (
          <li key={w.id} className="space-y-1 rounded-md border p-2.5 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">{w.description || w.url}</span>
              <Badge variant={w.active ? 'success' : 'neutral'}>{w.active ? 'Ativo' : 'Pausado'}</Badge>
            </div>
            <p className="truncate text-xs text-muted-foreground">{w.url} · {w.events.map(nomeEvento).join(', ')}</p>
            <div className="flex flex-wrap gap-1">
              <Button size="sm" variant="ghost" onClick={() => setEdit(w)}>Editar</Button>
              <Button size="sm" variant="ghost" onClick={() => acao.mutate({ tipo: 'ativo', w })}>{w.active ? 'Pausar' : 'Ativar'}</Button>
              {w.active && <Button size="sm" variant="ghost" onClick={() => acao.mutate({ tipo: 'testar', w })}><Send /> Testar</Button>}
              <Button size="sm" variant="ghost" onClick={() => window.confirm('Trocar o segredo? Atualize-o no sistema que recebe.') && acao.mutate({ tipo: 'segredo', w })}><RefreshCw /> Segredo</Button>
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => window.confirm('Excluir este webhook?') && acao.mutate({ tipo: 'excluir', w })}><Trash2 /></Button>
            </div>
          </li>
        ))}
      </ul>
      {edit ? (
        <form className="space-y-3 rounded-lg border p-3" onSubmit={(e) => { e.preventDefault(); if (!evs.length) return toast.error('Escolha ao menos um evento.'); salvar.mutate() }}>
          <Field label="Endereço (https)" htmlFor="wh-url" obrigatorio><Input id="wh-url" type="url" maxLength={500} value={edit.url ?? ''} onChange={(e) => setEdit({ ...edit, url: e.target.value })} placeholder="https://hooks.zapier.com/..." /></Field>
          <Field label="Descrição" htmlFor="wh-desc"><Input id="wh-desc" maxLength={150} value={edit.description ?? ''} onChange={(e) => setEdit({ ...edit, description: e.target.value })} placeholder="Ex.: Zapier → planilha de vendas" /></Field>
          <fieldset className="grid gap-1.5 sm:grid-cols-2">
            <legend className="mb-1 text-sm font-medium">Eventos</legend>
            {EVENTOS_WEBHOOK.map((ev) => (
              <label key={ev.id} className="flex items-center gap-2 text-sm">
                <Checkbox checked={evs.includes(ev.id)} onCheckedChange={(v) => setEdit({ ...edit, events: v ? [...evs, ev.id] : evs.filter((x) => x !== ev.id) })} />{ev.nome}
              </label>
            ))}
          </fieldset>
          <div className="flex gap-2"><Button type="button" variant="outline" onClick={() => setEdit(null)}>Cancelar</Button><Button type="submit" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button></div>
        </form>
      ) : <Button variant="outline" onClick={() => setEdit({ events: [], active: true })}><Plus /> Novo webhook</Button>}
      {!!ent.data?.length && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Últimos envios</summary>
          <ul className="mt-2 space-y-1 text-xs">
            {ent.data.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-2">
                <Badge variant={d.status === 'ok' ? 'success' : d.status === 'falhou' ? 'danger' : 'neutral'}>{d.status === 'ok' ? 'Entregue' : d.status === 'falhou' ? 'Falhou' : d.status === 'enviando' ? 'Enviando' : 'Na fila'}</Badge>
                <span>{nomeEvento(d.event)}</span>
                <span className="text-muted-foreground">{dataHora(d.created_at)}{d.attempts > 1 ? ` · ${d.attempts} tentativas` : ''}{d.error ? ` · ${d.error}` : ''}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      <p className="text-xs text-muted-foreground">Os envios são feitos pelo próprio banco (Supabase pg_net), a cada minuto.</p>
    </Cartao>
  )
}

/* ------------------------------------------------------------------ Entrada de leads */
function EntradaLeads() {
  const { org } = useAuth()
  const qc = useQueryClient()
  const st = useQuery({ queryKey: chavesInt.status(org), queryFn: () => lerStatus(org) })
  const [token, setToken] = useState<string | null>(null)
  const atualizar = () => void qc.invalidateQueries({ queryKey: chavesInt.status(org) })
  const gerar = useMutation({ mutationFn: () => gerarTokenLeads(org), onSuccess: (t) => { setToken(t); atualizar() }, onError: (e) => toast.error(mensagemErro(e)) })
  const revogar = useMutation({ mutationFn: () => revogarTokenLeads(org), onSuccess: () => { toast.success('Entrada de leads desligada.'); atualizar() }, onError: (e) => toast.error(mensagemErro(e)) })
  const ativa = st.data?.entrada_leads
  return (
    <Cartao icone={Inbox} titulo="Entrada de leads" descricao="Formulários do site, landing pages, Zapier ou Make criam negócios direto no CRM (etapa Prospecção).">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={ativa ? 'success' : 'neutral'}>{ativa ? 'Ativa' : 'Desligada'}</Badge>
        <Button size="sm" variant="outline" disabled={gerar.isPending} onClick={() => (!ativa || window.confirm('Gerar novo token? O anterior para de funcionar.')) && gerar.mutate()}>{ativa ? 'Trocar token' : 'Ativar'}</Button>
        {ativa && <Button size="sm" variant="ghost" className="text-destructive" onClick={() => window.confirm('Desligar a entrada de leads?') && revogar.mutate()}>Desligar</Button>}
      </div>
      {token && (
        <SegredoUmaVez titulo="Token da entrada de leads" valor={token} onFechar={() => setToken(null)}>
          <Copiavel rotulo="Exemplo (terminal, Zapier “Webhooks by Zapier” ou Make “HTTP”)" texto={exemploLead(urlBase(), token)} bloco />
        </SegredoUmaVez>
      )}
      <p className="text-xs text-muted-foreground">Endereço: <code>{urlBase()}/api/entrada-lead</code>. Campos: nome, empresa, email, telefone, servico, origem, valor, mensagem (também aceita os nomes em inglês). Outros campos, como UTMs, vão para a descrição. Limite de 300 leads por hora.</p>
    </Cartao>
  )
}

/* ------------------------------------------------------------------ Tokens pessoais (MCP) */
function TokensMcp() {
  const { org, pode, conta } = useAuth()
  const { nome } = useEquipe()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesInt.tokens(org), queryFn: () => listarTokens(org) })
  const [f, setF] = useState({ nome: 'Claude', escrita: false, dias: '90' })
  const [novo, setNovo] = useState<string | null>(null)
  const atualizar = () => void qc.invalidateQueries({ queryKey: chavesInt.tokens(org) })
  const criar = useMutation({
    mutationFn: () => criarToken(org, f.nome.trim(), f.escrita, f.dias === 'sem' ? null : Number(f.dias)),
    onSuccess: (t) => { setNovo(t); atualizar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const revogar = useMutation({ mutationFn: revogarToken, onSuccess: atualizar, onError: (e) => toast.error(mensagemErro(e)) })
  const ativos = (q.data ?? []).filter((t) => !t.revoked_at && (!t.expires_at || new Date(t.expires_at) > new Date()))
  return (
    <Cartao icone={Bot} titulo="Servidor MCP · usar o ERP pelo Claude" descricao="Conecte o Claude Desktop, o Claude Code ou outro assistente compatível com MCP. Ele vê e faz só o que você pode no sistema.">
      {novo && (
        <SegredoUmaVez titulo="Seu token pessoal" valor={novo} onFechar={() => setNovo(null)}>
          <Copiavel rotulo="Claude Code (terminal)" texto={exemploMcp(urlBase(), novo)} bloco />
          <p className="text-xs text-muted-foreground">Em outros clientes MCP: endereço <code>{urlBase()}/api/mcp</code> (HTTP) com o cabeçalho <code>Authorization: Bearer</code> + token.</p>
        </SegredoUmaVez>
      )}
      {!!ativos.length && (
        <ul className="space-y-1.5 text-sm">
          {ativos.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
              <span className="min-w-0 flex-1"><span className="font-medium">{t.name}</span> <code className="text-xs text-muted-foreground">{t.prefix}…</code>
                <span className="block text-[11px] text-muted-foreground">
                  {t.user_id !== conta?.id && `${nome(t.user_id)} · `}{t.can_write ? 'leitura e ações' : 'somente leitura'} · {t.expires_at ? `vence ${dataHora(t.expires_at)}` : 'sem validade'} · {t.last_used_at ? `usado ${dataHora(t.last_used_at)}` : 'nunca usado'}
                </span>
              </span>
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => window.confirm(`Revogar o token "${t.name}"?`) && revogar.mutate(t.id)}>Revogar</Button>
            </li>
          ))}
        </ul>
      )}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (!f.nome.trim()) return toast.error('Dê um nome ao token.'); criar.mutate() }}>
        <Field label="Nome" htmlFor="tk-nome"><Input id="tk-nome" className="w-40" maxLength={80} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></Field>
        <Field label="Validade" htmlFor="tk-dias">
          <NativeSelect id="tk-dias" value={f.dias} onChange={(e) => setF({ ...f, dias: e.target.value })}>
            <option value="30">30 dias</option><option value="90">90 dias</option><option value="365">1 ano</option><option value="sem">Sem validade</option>
          </NativeSelect>
        </Field>
        {pode.editar && <label className="flex h-9 items-center gap-2 text-sm"><Checkbox checked={f.escrita} onCheckedChange={(v) => setF({ ...f, escrita: !!v })} /> Permitir ações (criar/atualizar tarefas, avisar)</label>}
        <Button type="submit" variant="outline" disabled={criar.isPending}>{criar.isPending ? <Loader2 className="animate-spin" /> : <Plus />} Criar token</Button>
      </form>
      <p className="text-xs text-muted-foreground">Requer <code>SUPABASE_JWT_SECRET</code> configurado no servidor.</p>
    </Cartao>
  )
}
