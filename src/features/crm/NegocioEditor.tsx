import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Bell, CalendarCheck, CheckCircle2, CheckSquare, Circle, History, Loader2, MessageSquare, Phone, Plus, Send, Trash2, X,
} from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { MotivoDialog } from '@/components/common/MotivoDialog'
import { Carregando } from '@/components/common/Estados'
import { Button } from '@/components/ui/button'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { dataHora, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  adicionarAtividade, adicionarPasso, aplicarModelo, atualizarNegocio, chavesCrm, comentar, criarNegocio, detalheNegocio, editarPasso,
  excluirAtividade, excluirComentario, listarClientes, marcarAtividade, marcarPasso, removerPasso, type DadosNegocio, type Negocio,
} from './api'
import {
  CANAIS, ETAPAS, MODELOS_CADENCIA, ORIGENS, TIPOS_ATIVIDADE, situacaoPasso, somarDias, type Canal, type Etapa, type PassoModelo, type TipoAtividade,
} from './regras'

import { PropostaEditor } from '@/features/propostas/PropostaEditor'
import { PropostasDoNegocio, Qualificacao } from '@/features/propostas/Qualificacao'

const ICONE_ATIVIDADE: Record<TipoAtividade, typeof Phone> = {
  Tarefa: CheckSquare, Reunião: CalendarCheck, Ligação: Phone, 'Contato realizado': MessageSquare, Lembrete: Bell,
}
export const MOTIVOS_PERDA = ['Preço acima do orçamento', 'Fechou com concorrente', 'Sem resposta', 'Adiou o projeto', 'Sem fit com o serviço']

const vazio = (owner: string | null): DadosNegocio => ({
  title: '', company: '', contact_name: '', phone: '', email: '', service: '', source: '', value: 0, billing: 'mensal', stage: 'prospeccao',
  probability: 20, expected_close: null, owner_id: owner, client_id: null, description: '', notes: '', lost_reason: '',
})

const deNegocio = (n: Negocio): DadosNegocio => ({
  title: n.title, company: n.company, contact_name: n.contact_name, phone: n.phone, email: n.email, service: n.service, source: n.source,
  value: n.value, billing: n.billing, stage: n.stage, probability: n.probability, expected_close: n.expected_close, owner_id: n.owner_id,
  client_id: n.client_id, description: n.description, notes: n.notes, lost_reason: n.lost_reason,
})

type Erros = Partial<Record<keyof DadosNegocio, string>>

function validar(f: DadosNegocio, valorInvalido: boolean): Erros {
  const e: Erros = {}
  if (!f.title.trim()) e.title = 'Campo obrigatório'
  if (!f.company.trim()) e.company = 'Campo obrigatório'
  if (valorInvalido) e.value = 'Valor inválido'
  if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email)) e.email = 'E-mail inválido'
  return e
}

export function NegocioEditor({ negocio, onFechar }: { negocio?: Negocio; onFechar: () => void }) {
  const { org, conta, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const [f, setF] = useState<DadosNegocio>(negocio ? deNegocio(negocio) : vazio(conta?.id ?? null))
  const [valorInvalido, setValorInvalido] = useState(false)
  const [erros, setErros] = useState<Erros>({})
  const [modelo, setModelo] = useState('padrao')
  const [perdendo, setPerdendo] = useState(false)
  const [abaMobile, setAbaMobile] = useState<'dados' | 'atividade'>('dados')
  const somenteLeitura = !pode.editar

  const atualizar = () => void qc.invalidateQueries({ queryKey: chavesCrm.negocios(org) })

  const salvar = useMutation({
    mutationFn: async (dados: DadosNegocio) => {
      const limpo = { ...dados, title: dados.title.trim(), company: dados.company.trim(), email: dados.email.trim() }
      if (negocio) await atualizarNegocio(negocio.id, limpo)
      else await criarNegocio(org, limpo, MODELOS_CADENCIA.find((m) => m.id === modelo)?.passos ?? [])
    },
    onSuccess: () => {
      toast.success(negocio ? 'Negócio atualizado.' : 'Negócio criado e adicionado ao funil.')
      atualizar()
      void qc.invalidateQueries({ queryKey: chavesCrm.clientes(org) })
      if (negocio) void qc.invalidateQueries({ queryKey: chavesCrm.detalhe(negocio.id) })
      onFechar()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  const upd = <K extends keyof DadosNegocio>(k: K, v: DadosNegocio[K]) => {
    setF((p) => ({ ...p, [k]: v }))
    if (erros[k]) setErros((e) => ({ ...e, [k]: undefined }))
  }

  function escolherEtapa(e: Etapa) {
    if (e === 'perdido') return setPerdendo(true)
    upd('stage', e)
  }

  function enviar() {
    const e = validar(f, valorInvalido)
    setErros(e)
    if (Object.keys(e).length) {
      setAbaMobile('dados')
      return toast.error('Corrija os campos destacados.')
    }
    salvar.mutate(f)
  }

  function vincularCliente(id: string) {
    const c = clientes.data?.find((x) => x.id === id)
    setF((p) => ({ ...p, client_id: id || null, company: c?.company ?? p.company, contact_name: c?.contact_name || p.contact_name, email: c?.email || p.email, phone: c?.phone || p.phone }))
  }

  const idxEtapa = ETAPAS.findIndex((s) => s.id === f.stage)
  const campo = (k: 'title' | 'company' | 'contact_name' | 'phone' | 'email' | 'service', rotulo: string, obrigatorio = false, tipo = 'text') => (
    <Field label={rotulo} htmlFor={`ng-${k}`} erro={erros[k]} obrigatorio={obrigatorio}>
      <Input id={`ng-${k}`} type={tipo} value={f[k]} disabled={somenteLeitura} aria-invalid={!!erros[k]} onChange={(e) => upd(k, e.target.value)} />
    </Field>
  )

  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-background">
      <header className="border-b bg-card px-4 py-3 md:px-6">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-xl font-bold">{negocio ? negocio.title : 'Novo negócio'}</h2>
            <p className="text-xs text-muted-foreground">
              Funil de vendas · {negocio ? `criado em ${dataHora(negocio.created_at)}` : 'preencha os dados e escolha a cadência'}
            </p>
          </div>
          <button onClick={onFechar} aria-label="Fechar" className="rounded-md p-2 hover:bg-muted">
            <X className="size-5" />
          </button>
        </div>
        <div className="mt-3 flex gap-1 overflow-x-auto pb-1">
          {ETAPAS.map((s, i) => {
            const atual = s.id === f.stage
            const passou = i < idxEtapa && f.stage !== 'perdido'
            return (
              <button
                key={s.id}
                type="button"
                disabled={somenteLeitura}
                onClick={() => escolherEtapa(s.id)}
                className={cn(
                  'min-w-28 flex-1 whitespace-nowrap px-3 py-1.5 text-xs font-medium first:rounded-l-md last:rounded-r-md',
                  atual ? (s.id === 'ganho' ? 'bg-success text-white' : s.id === 'perdido' ? 'bg-destructive text-white' : 'bg-primary text-white') : passou ? 'bg-tile-2 text-white' : 'bg-muted text-muted-foreground hover:bg-accent',
                )}
              >
                {s.nome}
              </button>
            )
          })}
        </div>
        {f.stage === 'perdido' && f.lost_reason && <p className="mt-2 text-xs text-destructive">Motivo da perda: {f.lost_reason}</p>}
        {f.stage === 'ganho' && <p className="mt-2 text-xs text-success">Ao salvar, a empresa passa a constar em Clientes.</p>}
        {negocio && (
          <div className="mt-3 flex gap-2 md:hidden">
            {(['dados', 'atividade'] as const).map((t) => (
              <button key={t} onClick={() => setAbaMobile(t)} className={cn('flex-1 rounded-md border px-3 py-1.5 text-xs', abaMobile === t ? 'border-primary bg-primary text-white' : 'bg-card')}>
                {t === 'dados' ? 'Dados do negócio' : 'Atividades'}
              </button>
            ))}
          </div>
        )}
      </header>

      <div className="flex min-h-0 flex-1">
        <section className={cn('w-full overflow-y-auto border-r p-4 md:block md:w-[42%] md:p-6', abaMobile === 'dados' ? 'block' : 'hidden')}>
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Informações principais</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">{campo('title', 'Nome do negócio', true)}</div>
            <Field label="Cliente existente" htmlFor="ng-cliente" ajuda="Para vendas adicionais a quem já é cliente.">
              <NativeSelect id="ng-cliente" disabled={somenteLeitura} value={f.client_id ?? ''} onChange={(e) => vincularCliente(e.target.value)}>
                <option value="">Nenhum (novo cliente)</option>
                {clientes.data?.filter((c) => c.active || c.id === f.client_id).map((c) => <option key={c.id} value={c.id}>{c.company}</option>)}
              </NativeSelect>
            </Field>
            {campo('company', 'Empresa', true)}
            {campo('contact_name', 'Contato')}
            {campo('phone', 'Telefone / WhatsApp', false, 'tel')}
            <div className="sm:col-span-2">{campo('email', 'E-mail', false, 'email')}</div>
            <Field label="Valor" htmlFor="ng-valor" erro={erros.value}>
              <CampoDinheiro id="ng-valor" disabled={somenteLeitura} valor={f.value} invalido={!!erros.value} onChange={(c) => { setValorInvalido(c === null); if (c !== null) upd('value', c) }} />
            </Field>
            <Field label="Cobrança" htmlFor="ng-cobranca">
              <NativeSelect id="ng-cobranca" disabled={somenteLeitura} value={f.billing} onChange={(e) => upd('billing', e.target.value as DadosNegocio['billing'])}>
                <option value="mensal">Mensal (recorrente)</option>
                <option value="pontual">Pontual (projeto)</option>
              </NativeSelect>
            </Field>
            <Field label="Responsável comercial" htmlFor="ng-resp">
              <NativeSelect id="ng-resp" disabled={somenteLeitura} value={f.owner_id ?? ''} onChange={(e) => upd('owner_id', e.target.value || null)}>
                <option value="">Ninguém</option>
                {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
              </NativeSelect>
            </Field>
            <Field label="Previsão de fechamento" htmlFor="ng-prev">
              <Input id="ng-prev" type="date" disabled={somenteLeitura} value={f.expected_close ?? ''} onChange={(e) => upd('expected_close', e.target.value || null)} />
            </Field>
            <Field label="Origem do lead" htmlFor="ng-origem">
              <Input id="ng-origem" list="origens" disabled={somenteLeitura} value={f.source} onChange={(e) => upd('source', e.target.value)} />
              <datalist id="origens">{ORIGENS.map((o) => <option key={o} value={o} />)}</datalist>
            </Field>
            {campo('service', 'Serviço de interesse')}
          </div>
          <h3 className="mb-3 mt-6 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Informações adicionais</h3>
          <div className="grid gap-3">
            <Field label={`Probabilidade de fechamento: ${f.probability}%`} htmlFor="ng-prob">
              <input id="ng-prob" type="range" min={0} max={100} step={5} disabled={somenteLeitura} value={f.probability} onChange={(e) => upd('probability', Number(e.target.value))} className="w-full accent-primary" />
            </Field>
            <Field label="Descrição do negócio" htmlFor="ng-desc">
              <Textarea id="ng-desc" maxLength={5000} disabled={somenteLeitura} value={f.description} onChange={(e) => upd('description', e.target.value)} />
            </Field>
            <Field label="Observações internas" htmlFor="ng-obs">
              <Textarea id="ng-obs" maxLength={5000} disabled={somenteLeitura} value={f.notes} onChange={(e) => upd('notes', e.target.value)} />
            </Field>
          </div>
        </section>

        <section className={cn('min-w-0 flex-1 flex-col overflow-y-auto bg-muted/40 p-4 md:flex md:p-6', abaMobile === 'atividade' ? 'flex' : 'hidden')}>
          {negocio ? (
            <PainelAtividades negocio={negocio} somenteLeitura={somenteLeitura} />
          ) : (
            <EscolherCadencia modelo={modelo} onModelo={setModelo} />
          )}
        </section>
      </div>

      <footer className="flex justify-center gap-2 border-t bg-card px-4 py-3">
        {!somenteLeitura && (
          <Button onClick={enviar} disabled={salvar.isPending} className="min-w-32">
            {salvar.isPending && <Loader2 className="animate-spin" />} Salvar
          </Button>
        )}
        <Button variant="outline" onClick={onFechar} disabled={salvar.isPending} className="min-w-32">
          {somenteLeitura ? 'Fechar' : 'Cancelar'}
        </Button>
      </footer>

      <MotivoDialog
        aberto={perdendo}
        titulo="Marcar como perdido"
        descricao="Registrar o motivo ajuda a entender onde o funil perde vendas."
        sugestoes={MOTIVOS_PERDA}
        confirmar="Marcar como perdido"
        onFechar={() => setPerdendo(false)}
        onConfirmar={(m) => setF((p) => ({ ...p, stage: 'perdido', lost_reason: m }))}
      />
    </div>
  )
}

function EscolherCadencia({ modelo, onModelo }: { modelo: string; onModelo: (m: string) => void }) {
  const m = MODELOS_CADENCIA.find((x) => x.id === modelo)
  const inicio = hoje()
  return (
    <div className="space-y-3">
      <h3 className="font-medium">Cadência de prospecção</h3>
      <p className="text-sm text-muted-foreground">Os passos começam a contar a partir de hoje. Depois de salvar, você poderá editar, remover e adicionar passos, além de registrar atividades e comentários.</p>
      <NativeSelect value={modelo} onChange={(e) => onModelo(e.target.value)} aria-label="Modelo de cadência" className="max-w-xs">
        {MODELOS_CADENCIA.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
      </NativeSelect>
      <ol className="space-y-1.5">
        {m?.passos.map((p) => (
          <li key={p.day + p.title} className="flex items-center gap-3 rounded-md border bg-card p-2.5 text-sm">
            <span className="w-10 text-xs font-semibold text-muted-foreground">D+{p.day}</span>
            <span className="w-20 text-xs text-primary">{p.channel}</span>
            <span className="flex-1">{p.title}</span>
            <span className="text-xs text-muted-foreground">{somarDias(inicio, p.day).split('-').reverse().join('/')}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}

const ABAS = ['Atividades', 'Cadência', 'Qualificação', 'Propostas', 'Comentários', 'Histórico'] as const

function PainelAtividades({ negocio, somenteLeitura }: { negocio: Negocio; somenteLeitura: boolean }) {
  const { org, conta, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos, nome } = useEquipe()
  const [aba, setAba] = useState<(typeof ABAS)[number]>('Atividades')
  const [novaProposta, setNovaProposta] = useState(false)
  const det = useQuery({ queryKey: chavesCrm.detalhe(negocio.id), queryFn: () => detalheNegocio(negocio.id) })
  const [nova, setNova] = useState({ type: 'Tarefa' as TipoAtividade, description: '', owner_id: conta?.id ?? '', due: '' })
  const [comentario, setComentario] = useState('')
  const [novoPasso, setNovoPasso] = useState({ day: '0', channel: 'E-mail' as Canal, title: '' })
  const dia = hoje()
  // a lista do funil traz os passos; atualiza ambos
  const passos = negocio.steps

  const recarregar = () => {
    void qc.invalidateQueries({ queryKey: chavesCrm.detalhe(negocio.id) })
    void qc.invalidateQueries({ queryKey: chavesCrm.negocios(org) })
  }
  const acao = useMutation({
    mutationFn: (fn: () => Promise<unknown>) => fn(),
    onSuccess: recarregar,
    onError: (e) => toast.error(mensagemErro(e)),
  })

  const atividades = useMemo(
    () => [...(det.data?.atividades ?? [])].sort((a, b) => Number(!!a.done_at) - Number(!!b.done_at) || (a.due_at ?? '9').localeCompare(b.due_at ?? '9')),
    [det.data],
  )

  return (
    <>
      <div className="flex gap-1 overflow-x-auto border-b">
        {ABAS.map((t) => (
          <button key={t} onClick={() => setAba(t)} className={cn('whitespace-nowrap border-b-2 px-3 py-2 text-sm', aba === t ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground')}>
            {t}
            {t === 'Comentários' && det.data?.comentarios.length ? ` (${det.data.comentarios.length})` : ''}
          </button>
        ))}
      </div>
      {det.isLoading && <Carregando />}

      {aba === 'Atividades' && det.data && (
        <div className="mt-4 space-y-4">
          {!somenteLeitura && (
            <form
              className="rounded-lg border bg-card p-3 shadow-card"
              onSubmit={(e) => {
                e.preventDefault()
                if (!nova.description.trim()) return toast.error('Descreva a atividade.')
                acao.mutate(() =>
                  adicionarAtividade(org, negocio.id, {
                    type: nova.type, description: nova.description.trim(), owner_id: nova.owner_id || null, due_at: nova.due ? new Date(nova.due).toISOString() : null,
                  }).then(() => setNova((n) => ({ ...n, description: '', due: '' }))),
                )
              }}
            >
              <div className="flex flex-wrap gap-1.5">
                {TIPOS_ATIVIDADE.map((t) => {
                  const I = ICONE_ATIVIDADE[t]
                  return (
                    <button key={t} type="button" onClick={() => setNova({ ...nova, type: t })} className={cn('flex items-center gap-1 rounded-md border px-2 py-1 text-xs', nova.type === t && 'border-primary bg-accent text-accent-foreground')}>
                      <I className="size-3.5" />
                      {t}
                    </button>
                  )
                })}
              </div>
              <Textarea placeholder="Descrição da atividade" maxLength={2000} value={nova.description} onChange={(e) => setNova({ ...nova, description: e.target.value })} className="mt-2 min-h-16" />
              <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <Input type="datetime-local" value={nova.due} onChange={(e) => setNova({ ...nova, due: e.target.value })} aria-label="Prazo" />
                <NativeSelect value={nova.owner_id} onChange={(e) => setNova({ ...nova, owner_id: e.target.value })} aria-label="Responsável">
                  <option value="">Sem responsável</option>
                  {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
                </NativeSelect>
                <Button type="submit" disabled={acao.isPending}>
                  <Plus /> Adicionar
                </Button>
              </div>
            </form>
          )}
          {atividades.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Nenhuma atividade ainda.</p>
          ) : (
            <ol className="relative ml-3 space-y-3 border-l pl-5">
              {atividades.map((t) => {
                const I = ICONE_ATIVIDADE[t.type]
                const atrasada = !t.done_at && t.due_at && t.due_at < new Date().toISOString()
                return (
                  <li key={t.id} className="relative">
                    <span className="absolute -left-[31px] top-2 grid size-5 place-items-center rounded-full bg-primary text-white">
                      <I className="size-3" />
                    </span>
                    <div className="rounded-lg border bg-card p-3 shadow-card">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-primary">{t.type}</div>
                          <div className={cn('text-sm', t.done_at && 'text-muted-foreground line-through')}>{t.description}</div>
                          <div className={cn('mt-1 text-[11px]', atrasada ? 'font-medium text-destructive' : 'text-muted-foreground')}>
                            {nome(t.owner_id)} · {t.due_at ? dataHora(t.due_at) : 'sem prazo'} {atrasada && '· atrasada'}
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <button
                            disabled={somenteLeitura}
                            onClick={() => acao.mutate(() => marcarAtividade(t.id, !t.done_at))}
                            className={cn('flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px]', t.done_at ? 'bg-success text-white' : 'bg-muted text-muted-foreground')}
                          >
                            {t.done_at ? <CheckCircle2 className="size-3" /> : <Circle className="size-3" />}
                            {t.done_at ? 'Concluída' : 'Pendente'}
                          </button>
                          {!somenteLeitura && (
                            <button aria-label="Excluir atividade" className="p-1 text-muted-foreground hover:text-destructive" onClick={() => window.confirm('Excluir esta atividade?') && acao.mutate(() => excluirAtividade(t.id))}>
                              <Trash2 className="size-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </li>
                )
              })}
            </ol>
          )}
        </div>
      )}

      {aba === 'Cadência' && (
        <div className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Início em {negocio.cadence_start.split('-').reverse().join('/')}.</span>
            {!somenteLeitura && (
              <NativeSelect
                aria-label="Trocar modelo"
                className="h-9 w-auto"
                value=""
                onChange={(e) => {
                  const m = MODELOS_CADENCIA.find((x) => x.id === e.target.value)
                  if (m && window.confirm(`Trocar os passos pendentes pelo modelo "${m.nome}" e recomeçar a contagem hoje?`))
                    acao.mutate(() => aplicarModelo(org, negocio.id, m.passos, dia))
                }}
              >
                <option value="">Trocar pelo modelo…</option>
                {MODELOS_CADENCIA.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
              </NativeSelect>
            )}
          </div>
          {passos.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Nenhum passo de cadência.</p>}
          <ol className="space-y-1.5">
            {passos.map((p) => {
              const s = situacaoPasso(negocio.cadence_start, p, dia)
              return (
                <li key={p.id} className="flex items-center gap-2 rounded-md border bg-card p-2 text-sm">
                  <button disabled={somenteLeitura} onClick={() => acao.mutate(() => marcarPasso(p.id, !p.done_at))} aria-label={p.done_at ? 'Reabrir passo' : 'Concluir passo'}>
                    {p.done_at ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4 text-muted-foreground" />}
                  </button>
                  <span className="w-10 text-xs font-semibold text-muted-foreground">D+{p.day}</span>
                  <span className="w-16 text-xs text-primary">{p.channel}</span>
                  <Input
                    defaultValue={p.title}
                    disabled={somenteLeitura}
                    maxLength={200}
                    onBlur={(e) => e.target.value.trim() && e.target.value !== p.title && acao.mutate(() => editarPasso(p.id, e.target.value.trim()))}
                    className={cn('h-8 flex-1', p.done_at && 'text-muted-foreground line-through')}
                  />
                  <span className={cn('w-20 text-right text-[11px]', s === 'atrasado' ? 'font-medium text-destructive' : s === 'hoje' ? 'font-medium text-warning' : 'text-muted-foreground')}>
                    {s === 'feito' ? 'feito' : s === 'hoje' ? 'hoje' : somarDias(negocio.cadence_start, p.day).split('-').reverse().slice(0, 2).join('/')}
                  </span>
                  {!somenteLeitura && (
                    <button onClick={() => acao.mutate(() => removerPasso(p.id))} aria-label="Remover passo" className="p-1 text-muted-foreground hover:text-destructive">
                      <X className="size-4" />
                    </button>
                  )}
                </li>
              )
            })}
          </ol>
          {!somenteLeitura && (
            <form
              className="grid gap-2 rounded-md border bg-card p-2 sm:grid-cols-[80px_130px_1fr_auto]"
              onSubmit={(e) => {
                e.preventDefault()
                const day = Number(novoPasso.day)
                if (!novoPasso.title.trim() || !Number.isInteger(day) || day < 0 || day > 365) return toast.error('Informe o dia (0 a 365) e a descrição do passo.')
                acao.mutate(() => adicionarPasso(org, negocio.id, { day, channel: novoPasso.channel, title: novoPasso.title.trim() } satisfies PassoModelo).then(() => setNovoPasso((n) => ({ ...n, title: '' }))))
              }}
            >
              <Input type="number" min={0} max={365} value={novoPasso.day} onChange={(e) => setNovoPasso({ ...novoPasso, day: e.target.value })} aria-label="Dia (D+)" />
              <NativeSelect value={novoPasso.channel} onChange={(e) => setNovoPasso({ ...novoPasso, channel: e.target.value as Canal })} aria-label="Canal">
                {CANAIS.map((c) => <option key={c}>{c}</option>)}
              </NativeSelect>
              <Input placeholder="Novo passo" maxLength={200} value={novoPasso.title} onChange={(e) => setNovoPasso({ ...novoPasso, title: e.target.value })} />
              <Button type="submit" disabled={acao.isPending}>
                <Plus /> Passo
              </Button>
            </form>
          )}
        </div>
      )}

      {aba === 'Comentários' && det.data && (
        <div className="mt-4 space-y-3">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              if (!comentario.trim()) return
              acao.mutate(() => comentar(org, negocio.id, conta!.id, comentario.trim()).then(() => setComentario('')))
            }}
          >
            <Textarea placeholder="Comentário interno para a equipe" maxLength={5000} value={comentario} onChange={(e) => setComentario(e.target.value)} className="min-h-16" />
            <Button type="submit" size="icon" aria-label="Enviar comentário" disabled={acao.isPending}>
              <Send />
            </Button>
          </form>
          {det.data.comentarios.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Nenhum comentário.</p>}
          {det.data.comentarios.map((c) => (
            <div key={c.id} className="rounded-lg border bg-card p-3 text-sm shadow-card">
              <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                <span>{nome(c.author_id)} · {dataHora(c.created_at)}</span>
                {(c.author_id === conta?.id || pode.administrar) && (
                  <button aria-label="Apagar comentário" className="hover:text-destructive" onClick={() => window.confirm('Apagar este comentário?') && acao.mutate(() => excluirComentario(c.id))}>
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </div>
              <p className="mt-1 whitespace-pre-wrap">{c.body}</p>
            </div>
          ))}
        </div>
      )}

      {aba === 'Qualificação' && <Qualificacao key={negocio.id} negocio={negocio} somenteLeitura={somenteLeitura} />}
      {aba === 'Propostas' && <PropostasDoNegocio negocio={negocio} onNova={() => setNovaProposta(true)} />}
      {novaProposta && <PropostaEditor dealInicial={negocio.id} onFechar={() => setNovaProposta(false)} />}
      {aba === 'Histórico' && det.data && (
        <ol className="mt-4 space-y-2">
          {det.data.historico.map((h) => (
            <li key={h.id} className="flex items-start gap-2 text-sm">
              <History className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <div>
                {h.text}
                <div className="text-[11px] text-muted-foreground">{h.actor_name} · {dataHora(h.created_at)}</div>
              </div>
            </li>
          ))}
        </ol>
      )}
    </>
  )
}
