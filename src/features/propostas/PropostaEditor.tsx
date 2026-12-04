import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, ExternalLink, FileText, History, Link2, Loader2, Mail, MessageCircle, Plus, RotateCcw, Trash2, X, XCircle } from 'lucide-react'
import { toast } from 'sonner'
import { CampoDinheiro } from '@/components/common/CampoDinheiro'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { useEquipe } from '@/features/configuracoes/useEquipe'
import { chavesCrm, listarClientes, listarNegocios } from '@/features/crm/api'
import { chavesOp, listarModelos } from '@/features/operacao/api'
import { brl, data, dataHora, hoje } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import {
  chavesProp, enviarProposta, excluirProposta, historicoProposta, listarItens, mudarSituacao, salvarProposta, type DadosProposta, type ItemProposta, type Proposta,
} from './api'
import { numeroProposta, SITUACOES_PROPOSTA, situacaoExibida, totais, urlProposta, valorPrimeiroAno } from './regras'

const TERMOS_PADRAO = `• Valores mensais cobrados todo mês a partir do 1º vencimento, por prazo indeterminado; cancelamento com aviso de 30 dias.
• Serviços pontuais cobrados conforme o vencimento combinado.
• Investimento em mídia (anúncios) não incluso, pago diretamente às plataformas.
• Prazos contam a partir do recebimento do briefing e dos acessos necessários.`

export function PropostaEditor({ proposta, dealInicial, onFechar }: { proposta?: Proposta; dealInicial?: string; onFechar: () => void }) {
  const { org, conta, pode } = useAuth()
  const qc = useQueryClient()
  const { ativos } = useEquipe()
  const clientes = useQuery({ queryKey: chavesCrm.clientes(org), queryFn: () => listarClientes(org) })
  const negocios = useQuery({ queryKey: chavesCrm.negocios(org), queryFn: () => listarNegocios(org) })
  const modelos = useQuery({ queryKey: chavesOp.modelos(org), queryFn: () => listarModelos(org) })
  const itensQ = useQuery({ queryKey: chavesProp.itens(proposta?.id ?? ''), queryFn: () => listarItens(proposta!.id), enabled: Boolean(proposta) })
  const hist = useQuery({ queryKey: chavesProp.historico(proposta?.id ?? ''), queryFn: () => historicoProposta(proposta!.id), enabled: Boolean(proposta) })
  const lead = negocios.data?.find((n) => n.id === dealInicial)
  const [f, setF] = useState<DadosProposta>(
    proposta
      ? { title: proposta.title, client_id: proposta.client_id, deal_id: proposta.deal_id, intro: proposta.intro, terms: proposta.terms, discount_pct: proposta.discount_pct, valid_until: proposta.valid_until, first_due_date: proposta.first_due_date, create_project: proposta.create_project, owner_id: proposta.owner_id }
      : { title: '', client_id: null, deal_id: dealInicial ?? null, intro: '', terms: TERMOS_PADRAO, discount_pct: 0, valid_until: null, first_due_date: null, create_project: true, owner_id: conta?.id ?? null },
  )
  const [itens, setItens] = useState<ItemProposta[] | null>(proposta ? null : [{ position: 0, description: lead?.service || '', details: '', quantity: 1, unit_price: lead?.value ?? 0, billing: lead?.billing ?? 'mensal', template_id: null }])
  const lista = itens ?? itensQ.data ?? []
  const editavel = pode.editar && (!proposta || proposta.status === 'rascunho')
  const [link, setLink] = useState<string | null>(null)
  const [dias, setDias] = useState(15)
  const t = totais(lista, f.discount_pct)
  const inval = () => { void qc.invalidateQueries({ queryKey: chavesProp.lista(org) }); if (proposta) { void qc.invalidateQueries({ queryKey: chavesProp.itens(proposta.id) }); void qc.invalidateQueries({ queryKey: chavesProp.historico(proposta.id) }) } }

  const salvar = useMutation({
    mutationFn: () => salvarProposta(org, { ...f, title: f.title.trim() }, lista.map((i) => ({ ...i, description: i.description.trim() })), proposta?.id),
    onSuccess: () => { toast.success('Proposta salva.'); inval(); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const enviar = useMutation({
    mutationFn: async () => {
      let id = proposta?.id
      if (editavel) id = await salvarProposta(org, { ...f, title: f.title.trim() }, lista, proposta?.id)
      return enviarProposta(id!, dias)
    },
    onSuccess: (token) => { setLink(urlProposta(window.location.origin, token)); inval() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const situacao = useMutation({
    mutationFn: (s: 'rascunho' | 'cancelada') => mudarSituacao(proposta!.id, s),
    onSuccess: (_, s) => { toast.success(s === 'rascunho' ? 'De volta a rascunho: o link enviado deixou de valer.' : 'Proposta cancelada.'); inval(); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({ mutationFn: () => excluirProposta(proposta!.id), onSuccess: () => { toast.success('Proposta excluída.'); inval(); onFechar() }, onError: (e) => toast.error(mensagemErro(e)) })

  const setItem = (i: number, d: Partial<ItemProposta>) => setItens(lista.map((x, j) => (j === i ? { ...x, ...d } : x)))
  const validar = () => {
    if (!f.title.trim()) return toast.error('Dê um título à proposta.'), false
    if (!f.client_id && !f.deal_id) return toast.error('Escolha o cliente ou o lead.'), false
    if (!lista.length || lista.some((i) => !i.description.trim())) return toast.error('Inclua os itens com descrição.'), false
    return true
  }
  const s = proposta ? SITUACOES_PROPOSTA[situacaoExibida(proposta, hoje())] : null
  const nomeDestino = clientes.data?.find((c) => c.id === f.client_id)?.company ?? negocios.data?.find((n) => n.id === f.deal_id)?.company ?? ''
  const contato = negocios.data?.find((n) => n.id === f.deal_id)

  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[94vh] max-w-4xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2"><FileText className="size-5 text-primary" /> {proposta ? `Proposta ${numeroProposta(proposta.number)}` : 'Nova proposta'} {s && <Badge variant={s.variante}>{s.nome}</Badge>}</DialogTitle>
          {proposta && !editavel && <DialogDescription>Proposta enviada: o conteúdo fica congelado. Para alterar, volte a rascunho (o link atual deixa de valer).</DialogDescription>}
        </DialogHeader>

        {proposta?.status === 'aceita' && (
          <div className="rounded-md border border-success/40 bg-success/5 p-3 text-sm">
            <p className="flex items-center gap-2 font-medium"><Check className="size-4 text-success" /> Aceita por {proposta.accepted_name}{proposta.accepted_document ? ` (${proposta.accepted_document})` : ''} em {dataHora(proposta.accepted_at)}</p>
            <p className="mt-1 break-all text-[11px] text-muted-foreground">IP {proposta.accepted_ip || '—'} · comprovante (SHA-256 do conteúdo aceito): {proposta.accepted_hash}</p>
            <p className="mt-1 text-xs">Contratos, cobranças e projeto foram criados automaticamente (veja em Contratos e Projetos).</p>
          </div>
        )}
        {proposta?.status === 'recusada' && <p className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm"><b>Recusada</b> em {dataHora(proposta.rejected_at)}: {proposta.rejected_reason}</p>}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Título" htmlFor="pp-t" className="sm:col-span-2" obrigatorio><Input id="pp-t" disabled={!editavel} maxLength={200} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Gestão de marketing digital 2027" /></Field>
          <Field label="Para (cliente ou lead do CRM)" htmlFor="pp-d" obrigatorio>
            <NativeSelect id="pp-d" disabled={!editavel} value={f.client_id ? `c:${f.client_id}` : f.deal_id ? `d:${f.deal_id}` : ''}
              onChange={(e) => { const [k, v] = e.target.value.split(':'); setF({ ...f, client_id: k === 'c' ? v : null, deal_id: k === 'd' ? v : null }) }}>
              <option value="">Escolha…</option>
              <optgroup label="Leads em negociação">{negocios.data?.filter((n) => !['ganho', 'perdido'].includes(n.stage) || n.id === f.deal_id).map((n) => <option key={n.id} value={`d:${n.id}`}>{n.company} — {n.title}</option>)}</optgroup>
              <optgroup label="Clientes">{clientes.data?.filter((c) => c.active || c.id === f.client_id).map((c) => <option key={c.id} value={`c:${c.id}`}>{c.company}</option>)}</optgroup>
            </NativeSelect>
          </Field>
          <Field label="Responsável" htmlFor="pp-r">
            <NativeSelect id="pp-r" disabled={!editavel} value={f.owner_id ?? ''} onChange={(e) => setF({ ...f, owner_id: e.target.value || null })}>
              <option value="">Ninguém</option>
              {ativos.map((m) => <option key={m.user_id} value={m.user_id}>{m.display_name || m.email}</option>)}
            </NativeSelect>
          </Field>
          <Field label="Apresentação" htmlFor="pp-i" className="sm:col-span-2"><Textarea id="pp-i" disabled={!editavel} rows={3} maxLength={10000} value={f.intro} onChange={(e) => setF({ ...f, intro: e.target.value })} placeholder="Contexto, objetivos e a solução proposta." /></Field>
        </div>

        <section className="space-y-2">
          <div className="flex items-center justify-between"><p className="text-sm font-medium">Itens</p>
            {editavel && <Button size="sm" variant="outline" onClick={() => setItens([...lista, { position: lista.length, description: '', details: '', quantity: 1, unit_price: 0, billing: 'pontual', template_id: null }])}><Plus /> Item</Button>}</div>
          {lista.map((it, i) => (
            <div key={i} className="space-y-2 rounded-md border p-3">
              <div className="grid gap-2 sm:grid-cols-[1fr_80px_150px_120px_auto]">
                <Input disabled={!editavel} aria-label="Descrição" placeholder="Serviço" maxLength={300} value={it.description} onChange={(e) => setItem(i, { description: e.target.value })} />
                <Input disabled={!editavel} aria-label="Quantidade" type="number" min={0.01} step={0.01} value={it.quantity} onChange={(e) => setItem(i, { quantity: Number(e.target.value) || 1 })} />
                <CampoDinheiro disabled={!editavel} valor={it.unit_price} onChange={(c) => c !== null && setItem(i, { unit_price: c })} />
                <NativeSelect disabled={!editavel} aria-label="Cobrança" value={it.billing} onChange={(e) => setItem(i, { billing: e.target.value as ItemProposta['billing'] })}>
                  <option value="mensal">Mensal</option><option value="pontual">Pontual</option>
                </NativeSelect>
                {editavel && <Button size="icon" variant="ghost" aria-label="Remover item" onClick={() => setItens(lista.filter((_, j) => j !== i))}><X /></Button>}
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_240px]">
                <Textarea disabled={!editavel} rows={2} aria-label="Detalhes do escopo" placeholder="Escopo detalhado (vira o escopo do projeto)" maxLength={5000} value={it.details} onChange={(e) => setItem(i, { details: e.target.value })} />
                <NativeSelect disabled={!editavel} aria-label="Modelo de escopo" value={it.template_id ?? ''} onChange={(e) => setItem(i, { template_id: e.target.value || null })}>
                  <option value="">Sem modelo de projeto</option>
                  {modelos.data?.filter((m) => m.active || m.id === it.template_id).map((m) => <option key={m.id} value={m.id}>Modelo: {m.name}</option>)}
                </NativeSelect>
              </div>
              <p className="text-right text-xs text-muted-foreground">{brl(Math.round(it.quantity * it.unit_price))}{it.billing === 'mensal' ? '/mês' : ''}</p>
            </div>
          ))}
        </section>

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Desconto (%)" htmlFor="pp-desc"><Input id="pp-desc" disabled={!editavel} type="number" min={0} max={100} step={0.5} value={f.discount_pct} onChange={(e) => setF({ ...f, discount_pct: Math.min(100, Math.max(0, Number(e.target.value) || 0)) })} /></Field>
          <Field label="1º vencimento" htmlFor="pp-v" ajuda="Das cobranças geradas no aceite (padrão: dia do aceite)."><Input id="pp-v" disabled={!editavel} type="date" value={f.first_due_date ?? ''} onChange={(e) => setF({ ...f, first_due_date: e.target.value || null })} /></Field>
          <Field label="Válida até" htmlFor="pp-val" ajuda="Em branco: conta a partir do envio."><Input id="pp-val" disabled={!editavel} type="date" value={f.valid_until ?? ''} onChange={(e) => setF({ ...f, valid_until: e.target.value || null })} /></Field>
        </div>
        <div className="rounded-md bg-muted/40 p-3 text-sm">
          <div className="flex flex-wrap justify-end gap-x-6 gap-y-1">
            {t.desconto > 0 && <span className="text-muted-foreground">Desconto: −{brl(t.desconto)}</span>}
            <span>Mensal: <b>{brl(t.mensal)}</b></span>
            <span>Pontual: <b>{brl(t.pontual)}</b></span>
            <span className="text-muted-foreground">1º ano: {brl(valorPrimeiroAno(t))}</span>
          </div>
        </div>
        <Field label="Condições e termos" htmlFor="pp-term"><Textarea id="pp-term" disabled={!editavel} rows={4} maxLength={20000} value={f.terms} onChange={(e) => setF({ ...f, terms: e.target.value })} /></Field>
        <label className="flex items-center gap-2 text-sm"><Checkbox disabled={!editavel} checked={f.create_project} onCheckedChange={(x) => setF({ ...f, create_project: !!x })} /> No aceite, criar o projeto (com o modelo de escopo dos itens, se houver)</label>

        {link && (
          <div className="space-y-2 rounded-md border border-primary/40 bg-primary/5 p-3">
            <p className="text-sm font-medium">Link da proposta (aparece só agora: copie ou envie)</p>
            <div className="flex gap-2">
              <Input readOnly value={link} className="font-mono text-xs" onFocus={(e) => e.target.select()} />
              <Button variant="outline" onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success('Link copiado.'))}><Copy /> Copiar</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline"><a href={`https://wa.me/${(contato?.phone ?? '').replace(/\D/g, '').replace(/^(?=\d{10,11}$)/, '55')}?text=${encodeURIComponent(`Olá${contato?.contact_name ? `, ${contato.contact_name.split(' ')[0]}` : ''}! Segue a proposta da ${conta?.org?.nome ?? 'agência'} para ${nomeDestino}: ${link}`)}`} target="_blank" rel="noopener noreferrer"><MessageCircle /> WhatsApp</a></Button>
              {contato?.email && <Button asChild size="sm" variant="outline"><a href={`mailto:${contato.email}?subject=${encodeURIComponent(`Proposta — ${f.title}`)}&body=${encodeURIComponent(`Olá! Segue a proposta: ${link}`)}`}><Mail /> E-mail</a></Button>}
              <Button asChild size="sm" variant="ghost"><a href={link} target="_blank" rel="noopener noreferrer"><ExternalLink /> Ver como o cliente</a></Button>
            </div>
          </div>
        )}

        {!!hist.data?.length && (
          <details className="rounded-md border p-3 text-sm">
            <summary className="flex cursor-pointer items-center gap-2 font-medium"><History className="size-4" /> Histórico {proposta?.views ? `· aberta ${proposta.views}×` : ''}</summary>
            <ul className="mt-2 space-y-1">{hist.data.map((h) => <li key={h.id} className="text-xs"><span className="text-muted-foreground">{dataHora(h.created_at)} · {h.actor_name}:</span> {h.text}</li>)}</ul>
          </details>
        )}

        <DialogFooter className="flex-wrap gap-2 sm:justify-between">
          <div className="flex gap-2">
            {proposta && pode.editar && ['rascunho', 'cancelada'].includes(proposta.status) && <Button variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={() => window.confirm('Excluir a proposta?') && excluir.mutate()}><Trash2 /> Excluir</Button>}
            {proposta && pode.editar && ['enviada', 'visualizada', 'recusada'].includes(proposta.status) && <Button variant="outline" onClick={() => situacao.mutate('rascunho')}><RotateCcw /> Voltar a rascunho</Button>}
            {proposta && pode.editar && !['aceita', 'cancelada'].includes(proposta.status) && <Button variant="ghost" className="text-destructive" onClick={() => window.confirm('Cancelar a proposta? O link deixa de valer.') && situacao.mutate('cancelada')}><XCircle /> Cancelar</Button>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" onClick={onFechar}>Fechar</Button>
            {editavel && <Button variant="outline" disabled={salvar.isPending} onClick={() => validar() && salvar.mutate()}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar rascunho</Button>}
            {pode.editar && (!proposta || ['rascunho', 'enviada', 'visualizada'].includes(proposta.status)) && (
              <>
                <NativeSelect className="w-28" value={dias} onChange={(e) => setDias(Number(e.target.value))} aria-label="Validade do link">
                  {[7, 15, 30, 60].map((d) => <option key={d} value={d}>{d} dias</option>)}
                </NativeSelect>
                <Button disabled={enviar.isPending} onClick={() => (!editavel || validar()) && enviar.mutate()}>{enviar.isPending ? <Loader2 className="animate-spin" /> : <Link2 />} {proposta && proposta.status !== 'rascunho' ? 'Gerar novo link' : 'Gerar link e enviar'}</Button>
              </>
            )}
          </div>
        </DialogFooter>
        {proposta?.valid_until && <p className="text-right text-[11px] text-muted-foreground">Válida até {data(proposta.valid_until)}</p>}
      </DialogContent>
    </Dialog>
  )
}
