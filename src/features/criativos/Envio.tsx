import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Copy, Link2, Loader2, Mail, MessageCircle, Plus, Send, UserPlus } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, NativeSelect } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { dataHora } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { chavesCri, criarLink, listarAprovadores, salvarAprovador, type Aprovador, type Criativo, type DadosAprovador } from './api'
import { mensagemCliente, urlAprovacao } from './regras'

export function EnviarClienteDialog({ clienteId, nomeCliente, criativos, preSelecionado, onFechar }: {
  clienteId: string
  nomeCliente: string
  criativos: Criativo[]
  preSelecionado?: string
  onFechar: () => void
}) {
  const { org, conta } = useAuth()
  const qc = useQueryClient()
  const aprovadoresQ = useQuery({ queryKey: chavesCri.aprovadores(org), queryFn: () => listarAprovadores(org) })
  const aprovadores = (aprovadoresQ.data ?? []).filter((a) => a.client_id === clienteId && a.active)
  const prontos = criativos.filter((c) => c.client_id === clienteId && c.status === 'aguardando_cliente')
  const [aprovador, setAprovador] = useState('')
  const [sel, setSel] = useState<string[]>(preSelecionado ? [preSelecionado] : prontos.map((c) => c.id))
  const [dias, setDias] = useState(7)
  const [novoAprovador, setNovoAprovador] = useState(false)
  const [gerado, setGerado] = useState<{ url: string; expira: string; ap: Aprovador } | null>(null)
  const ap = aprovadores.find((a) => a.id === (aprovador || aprovadores[0]?.id))

  const gerar = useMutation({
    mutationFn: () => criarLink(ap!.id, sel, dias),
    onSuccess: (r) => {
      setGerado({ url: urlAprovacao(window.location.origin, r.token), expira: r.expires_at, ap: ap! })
      void qc.invalidateQueries({ queryKey: chavesCri.links(org) })
      void qc.invalidateQueries({ queryKey: chavesCri.lista(org) })
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  if (gerado) return <LinkGerado {...gerado} agencia={conta?.org?.nome ?? 'agência'} quantidade={sel.length} onFechar={onFechar} />

  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[92vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Send className="size-5 text-primary" /> Enviar para aprovação</DialogTitle>
          <DialogDescription>{nomeCliente}: o cliente abre o link sem precisar de login e aprova, pede ajustes ou comenta direto na peça.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Field label="Quem aprova" htmlFor="e-ap">
            {aprovadores.length ? (
              <div className="flex gap-2">
                <NativeSelect id="e-ap" value={ap?.id ?? ''} onChange={(e) => setAprovador(e.target.value)}>
                  {aprovadores.map((a) => <option key={a.id} value={a.id}>{a.name}{a.role_title ? ` · ${a.role_title}` : ''}</option>)}
                </NativeSelect>
                <Button type="button" size="icon" variant="outline" aria-label="Novo aprovador" onClick={() => setNovoAprovador(true)}><UserPlus /></Button>
              </div>
            ) : (
              <Button type="button" variant="outline" className="w-full" onClick={() => setNovoAprovador(true)}><UserPlus /> Cadastrar quem aprova pelo cliente</Button>
            )}
          </Field>
          <div>
            <p className="mb-1.5 text-sm font-medium">Materiais ({sel.length})</p>
            {!prontos.length ? (
              <p className="rounded-md bg-muted/40 p-3 text-sm text-muted-foreground">Nenhum material deste cliente aprovado internamente e aguardando o cliente.</p>
            ) : (
              <ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border p-2">
                {prontos.map((c) => (
                  <li key={c.id}>
                    <label className="flex items-center gap-2 rounded p-1 text-sm hover:bg-muted/50">
                      <Checkbox checked={sel.includes(c.id)} onCheckedChange={(x) => setSel(x ? [...sel, c.id] : sel.filter((i) => i !== c.id))} />
                      <span className="min-w-0 flex-1 truncate">{c.name}</span>
                      <span className="text-xs text-muted-foreground">v{c.current_version}</span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Field label="Validade do link" htmlFor="e-dias">
            <NativeSelect id="e-dias" value={dias} onChange={(e) => setDias(Number(e.target.value))}>
              {[3, 7, 15, 30, 60].map((d) => <option key={d} value={d}>{d} dias</option>)}
            </NativeSelect>
          </Field>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button disabled={!ap || !sel.length || gerar.isPending} onClick={() => gerar.mutate()}>{gerar.isPending ? <Loader2 className="animate-spin" /> : <Link2 />} Gerar link</Button>
        </DialogFooter>
        {novoAprovador && <AprovadorDialog clienteId={clienteId} onFechar={() => setNovoAprovador(false)} />}
      </DialogContent>
    </Dialog>
  )
}

function LinkGerado({ url, expira, ap, agencia, quantidade, onFechar }: { url: string; expira: string; ap: Aprovador; agencia: string; quantidade: number; onFechar: () => void }) {
  const [copiado, setCopiado] = useState(false)
  const validade = dataHora(expira)
  const msg = mensagemCliente({ aprovador: ap.name, agencia, quantidade, url, validade })
  const fone = ap.phone.replace(/\D/g, '')
  const copiar = async () => {
    await navigator.clipboard.writeText(url)
    setCopiado(true)
    toast.success('Link copiado.')
  }
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Check className="size-5 text-success" /> Link gerado para {ap.name}</DialogTitle>
          <DialogDescription>Válido até {validade}. Por segurança ele aparece só agora: copie ou envie antes de fechar. Se perder, gere outro.</DialogDescription>
        </DialogHeader>
        <div className="flex gap-2">
          <Input readOnly value={url} onFocus={(e) => e.target.select()} className="font-mono text-xs" />
          <Button variant="outline" onClick={() => void copiar()}>{copiado ? <Check /> : <Copy />} Copiar</Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href={`https://wa.me/${fone.length >= 10 ? (fone.length <= 11 ? '55' + fone : fone) : ''}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer"><MessageCircle /> WhatsApp</a>
          </Button>
          {ap.email && (
            <Button asChild variant="outline">
              <a href={`mailto:${ap.email}?subject=${encodeURIComponent(`Aprovação de materiais — ${agencia}`)}&body=${encodeURIComponent(msg)}`}><Mail /> E-mail</a>
            </Button>
          )}
        </div>
        <DialogFooter><Button onClick={onFechar}>Concluir</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function AprovadorDialog({ clienteId, aprovador, onFechar }: { clienteId: string; aprovador?: Aprovador; onFechar: () => void }) {
  const { org } = useAuth()
  const qc = useQueryClient()
  const [f, setF] = useState<DadosAprovador>(aprovador ? { name: aprovador.name, email: aprovador.email, phone: aprovador.phone, role_title: aprovador.role_title, active: aprovador.active } : { name: '', email: '', phone: '', role_title: '', active: true })
  const salvar = useMutation({
    mutationFn: () => salvarAprovador(org, clienteId, f, aprovador?.id),
    onSuccess: () => { toast.success('Aprovador salvo.'); void qc.invalidateQueries({ queryKey: chavesCri.aprovadores(org) }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle className="flex items-center gap-2"><Plus className="size-5" /> {aprovador ? 'Editar aprovador' : 'Novo aprovador'}</DialogTitle></DialogHeader>
        <form id="form-aprov" className="grid gap-3" onSubmit={(e) => {
          e.preventDefault()
          if (!f.name.trim()) return toast.error('Informe o nome.')
          if (f.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) return toast.error('E-mail inválido.')
          salvar.mutate()
        }}>
          <Field label="Nome" htmlFor="a-nome" obrigatorio><Input id="a-nome" maxLength={150} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Cargo" htmlFor="a-cargo"><Input id="a-cargo" maxLength={100} value={f.role_title} onChange={(e) => setF({ ...f, role_title: e.target.value })} placeholder="Ex.: Gerente de marketing" /></Field>
          <Field label="WhatsApp" htmlFor="a-fone"><Input id="a-fone" maxLength={40} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="(11) 99999-9999" /></Field>
          <Field label="E-mail" htmlFor="a-email"><Input id="a-email" type="email" maxLength={200} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          {aprovador && <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.active} onCheckedChange={(x) => setF({ ...f, active: !!x })} /> Ativo (desativado: os links dele param de abrir)</label>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-aprov" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
