import { useEffect, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ClipboardList, Copy, Eye, EyeOff, KeyRound, Loader2, Lock, Pencil, Plus, Send, Trash2, UserPlus } from 'lucide-react'
import { chavesBr, listarFormularios } from '@/features/briefings/api'
import { CamposFormulario } from '@/features/briefings/CamposFormulario'
import { validar, type Respostas } from '@/features/briefings/regras'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { dataHora } from '@/lib/format'
import { mensagemErro } from '@/lib/supabase'
import { cn } from '@/lib/utils'
import {
  alternarAcessoPortal, cancelarConvitePortal, chaves360, convidarPortal, enviarMensagemPortal, excluirCredencial, listarAcessosPortal, listarCredenciais,
  enviarFormularioPortal, formularioPortal, listarMensagensPortal, marcarLidoPortal, revelarCredencial, salvarCredencial, useMensagensTempoReal, type Credencial,
} from './api'

/** Conversa do portal: a mesma tela serve à equipe (lado "equipe") e ao cliente (lado "cliente"). */
export function ConversaPortal({ org, cliente, lado }: { org: string; cliente: string; lado: 'equipe' | 'cliente' }) {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chaves360.mensagens(cliente), queryFn: () => listarMensagensPortal(cliente), refetchInterval: 60_000 })
  useMensagensTempoReal(cliente)
  const [texto, setTexto] = useState('')
  const [formAberto, setFormAberto] = useState<string | null>(null)
  const forms = useQuery({ queryKey: chavesBr.formularios(org), queryFn: () => listarFormularios(org), enabled: lado === 'equipe' && Boolean(org) })
  const fim = useRef<HTMLDivElement>(null)
  const ultima = q.data?.at(-1)?.id
  useEffect(() => { fim.current?.scrollIntoView({ block: 'end' }); void marcarLidoPortal(cliente).catch(() => undefined) }, [ultima, cliente])
  const enviarForm = useMutation({
    mutationFn: (f: { id: string; name: string }) => enviarMensagemPortal(org, cliente, `Por favor, preencha o formulário "${f.name}".`, f.id),
    onSuccess: () => { toast.success('Formulário enviado na conversa.'); void qc.invalidateQueries({ queryKey: chaves360.mensagens(cliente) }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const enviar = useMutation({
    mutationFn: () => enviarMensagemPortal(org, cliente, texto.trim()),
    onSuccess: () => { setTexto(''); void qc.invalidateQueries({ queryKey: chaves360.mensagens(cliente) }); void qc.invalidateQueries({ queryKey: ['portal-caixa'] }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <div className="flex h-[480px] flex-col rounded-lg border bg-card">
      <div className="flex-1 space-y-2 overflow-y-auto p-3">
        {!q.data?.length && <p className="py-10 text-center text-sm text-muted-foreground">{lado === 'cliente' ? 'Mande sua mensagem para a agência.' : 'Nenhuma mensagem com este cliente ainda.'}</p>}
        {q.data?.map((m) => {
          const meu = m.author_kind === lado
          return (
            <div key={m.id} className={cn('flex', meu ? 'justify-end' : 'justify-start')}>
              <div className={cn('max-w-[80%] rounded-lg px-3 py-2 text-sm', meu ? 'bg-primary text-primary-foreground' : 'bg-muted')}>
                <p className={cn('text-[11px]', meu ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{m.author_name} · {dataHora(m.created_at)}</p>
                <p className="whitespace-pre-wrap break-words">{m.body}</p>
                {m.form_id && (lado === 'cliente'
                  ? <Button size="sm" variant="secondary" className="mt-2" onClick={() => setFormAberto(m.form_id)}><ClipboardList /> Preencher formulário</Button>
                  : <p className="mt-1 flex items-center gap-1 text-[11px] opacity-80"><ClipboardList className="size-3" /> formulário anexado</p>)}
              </div>
            </div>
          )
        })}
        <div ref={fim} />
      </div>
      {lado === 'equipe' && !!forms.data?.filter((f) => f.active).length && (
        <div className="flex items-center gap-2 border-t px-2 pt-2">
          <select className="h-8 rounded-md border bg-card px-2 text-xs" value="" aria-label="Enviar formulário" onChange={(e) => { const f = forms.data?.find((x) => x.id === e.target.value); if (f) enviarForm.mutate({ id: f.id, name: f.name }) }}>
            <option value="">📋 Enviar um formulário ao cliente…</option>
            {forms.data.filter((f) => f.active).map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </div>
      )}
      <form className="flex gap-2 border-t p-2" onSubmit={(e) => { e.preventDefault(); if (texto.trim()) enviar.mutate() }}>
        <Textarea rows={1} className="min-h-10 resize-none" maxLength={4000} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escreva uma mensagem…"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (texto.trim()) enviar.mutate() } }} />
        <Button type="submit" size="icon" aria-label="Enviar" disabled={!texto.trim() || enviar.isPending}>{enviar.isPending ? <Loader2 className="animate-spin" /> : <Send />}</Button>
      </form>
      {formAberto && <FormularioNaConversa cliente={cliente} form={formAberto} onFechar={() => setFormAberto(null)} />}
    </div>
  )
}

function FormularioNaConversa({ cliente, form, onFechar }: { cliente: string; form: string; onFechar: () => void }) {
  const q = useQuery({ queryKey: ['portal-form', cliente, form], queryFn: () => formularioPortal(cliente, form) })
  const [r, setR] = useState<Respostas>({})
  const [erros, setErros] = useState<Record<string, string>>({})
  const enviar = useMutation({
    mutationFn: () => enviarFormularioPortal(cliente, form, r),
    onSuccess: (m) => { toast.success(m); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-h-[92vh] max-w-xl overflow-y-auto">
        <DialogHeader><DialogTitle>{q.data?.nome ?? 'Formulário'}</DialogTitle>{q.data?.descricao && <DialogDescription>{q.data.descricao}</DialogDescription>}</DialogHeader>
        {q.isLoading ? <Loader2 className="mx-auto animate-spin" /> : !q.data ? <p className="text-sm text-muted-foreground">Formulário indisponível.</p> : (
          <form id="form-conversa" className="space-y-4" onSubmit={(e) => { e.preventDefault(); const er = validar(q.data!.campos, r); setErros(er); if (!Object.keys(er).length) enviar.mutate() }}>
            <CamposFormulario campos={q.data.campos} valores={r} onChange={setR} erros={erros} />
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-conversa" disabled={!q.data || enviar.isPending}>{enviar.isPending && <Loader2 className="animate-spin" />} Enviar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Cofre de senhas do cliente (editor e admin; restritas só admin). */
export function CofreSenhas({ cliente }: { cliente: string }) {
  const { org, pode } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chaves360.credenciais(cliente), queryFn: () => listarCredenciais(cliente), enabled: pode.editar })
  const [edit, setEdit] = useState<Credencial | 'nova' | null>(null)
  const [visiveis, setVisiveis] = useState<Record<string, string>>({})
  const revelar = useMutation({
    mutationFn: (id: string) => revelarCredencial(id),
    onSuccess: (s, id) => { setVisiveis((v) => ({ ...v, [id]: s })); setTimeout(() => setVisiveis((v) => { const n = { ...v }; delete n[id]; return n }), 30_000) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({ mutationFn: excluirCredencial, onSuccess: () => void qc.invalidateQueries({ queryKey: chaves360.credenciais(cliente) }), onError: (e) => toast.error(mensagemErro(e)) })
  if (!pode.editar) return <p className="text-sm text-muted-foreground">O cofre de senhas é acessível a administradores e editores.</p>
  return (
    <div className="space-y-3">
      <p className="flex items-center gap-2 text-xs text-muted-foreground"><Lock className="size-3.5" /> As senhas ficam criptografadas no cofre do servidor. Ao revelar, ela aparece por 30 segundos e o acesso fica registrado.</p>
      <Button size="sm" onClick={() => setEdit('nova')}><Plus /> Nova senha</Button>
      <ul className="space-y-2">
        {(q.data ?? []).map((c) => (
          <li key={c.id} className="flex flex-wrap items-center gap-2 rounded-md border bg-card p-3 text-sm">
            <KeyRound className="size-4 text-primary" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">{c.service} {c.restricted && <Badge variant="danger" className="ml-1 text-[10px]">Restrita</Badge>}</p>
              <p className="truncate text-xs text-muted-foreground">{c.username || 'sem usuário'}{c.url && ` · ${c.url}`}</p>
              {c.notes && <p className="text-xs text-muted-foreground">{c.notes}</p>}
            </div>
            {visiveis[c.id] !== undefined ? (
              <span className="flex items-center gap-1">
                <code className="rounded bg-muted px-2 py-1 text-xs">{visiveis[c.id] || '(vazia)'}</code>
                <Button size="icon" variant="ghost" aria-label="Copiar senha" onClick={() => void navigator.clipboard.writeText(visiveis[c.id]).then(() => toast.success('Senha copiada.'))}><Copy /></Button>
                <Button size="icon" variant="ghost" aria-label="Ocultar" onClick={() => setVisiveis((v) => { const n = { ...v }; delete n[c.id]; return n })}><EyeOff /></Button>
              </span>
            ) : (
              <Button size="sm" variant="outline" disabled={(c.restricted && !pode.administrar) || revelar.isPending} onClick={() => revelar.mutate(c.id)}><Eye /> Revelar</Button>
            )}
            {(!c.restricted || pode.administrar) && (
              <>
                <Button size="icon" variant="ghost" aria-label="Editar" onClick={() => setEdit(c)}><Pencil /></Button>
                <Button size="icon" variant="ghost" aria-label="Excluir" className="hover:text-destructive" onClick={() => window.confirm(`Excluir a senha de ${c.service}?`) && excluir.mutate(c.id)}><Trash2 /></Button>
              </>
            )}
            <p className="w-full text-[11px] text-muted-foreground">Atualizada {dataHora(c.updated_at)}{c.last_revealed_at && ` · vista por último ${dataHora(c.last_revealed_at)}`}</p>
          </li>
        ))}
        {!q.data?.length && <p className="text-sm text-muted-foreground">Nenhuma senha guardada para este cliente.</p>}
      </ul>
      {edit && <CredencialDialog org={org} cliente={cliente} c={edit === 'nova' ? undefined : edit} onFechar={() => setEdit(null)} />}
    </div>
  )
}

function CredencialDialog({ org, cliente, c, onFechar }: { org: string; cliente: string; c?: Credencial; onFechar: () => void }) {
  const { pode } = useAuth()
  const qc = useQueryClient()
  const [f, setF] = useState({ service: c?.service ?? '', url: c?.url ?? '', username: c?.username ?? '', notes: c?.notes ?? '', restricted: c?.restricted ?? false })
  const [segredo, setSegredo] = useState('')
  const [mostrar, setMostrar] = useState(false)
  const salvar = useMutation({
    mutationFn: () => salvarCredencial(org, cliente, f, c && !segredo ? null : segredo, c?.id),
    onSuccess: () => { toast.success('Senha guardada no cofre.'); void qc.invalidateQueries({ queryKey: chaves360.credenciais(cliente) }); onFechar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onFechar()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{c ? 'Editar senha' : 'Nova senha'}</DialogTitle><DialogDescription>{c ? 'Deixe a senha em branco para manter a atual.' : 'Guarde aqui em vez de planilhas ou mensagens.'}</DialogDescription></DialogHeader>
        <form id="form-cred" className="grid gap-3" autoComplete="off" onSubmit={(e) => {
          e.preventDefault()
          if (!f.service.trim()) return toast.error('Informe o serviço.')
          if (f.url && !/^https?:\/\/\S+$/.test(f.url.trim())) return toast.error('O endereço precisa começar com https://')
          salvar.mutate()
        }}>
          <Field label="Serviço" htmlFor="cr-s" obrigatorio><Input id="cr-s" maxLength={100} value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} placeholder="Ex.: Instagram, Meta Business, Hospedagem" /></Field>
          <Field label="Endereço de acesso" htmlFor="cr-u"><Input id="cr-u" type="url" maxLength={500} value={f.url} onChange={(e) => setF({ ...f, url: e.target.value })} placeholder="https://" /></Field>
          <Field label="Usuário / e-mail" htmlFor="cr-l"><Input id="cr-l" maxLength={200} autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
          <Field label="Senha" htmlFor="cr-p">
            <div className="flex gap-2">
              <Input id="cr-p" type={mostrar ? 'text' : 'password'} maxLength={2000} autoComplete="new-password" value={segredo} onChange={(e) => setSegredo(e.target.value)} placeholder={c ? '•••••• (mantém a atual)' : ''} />
              <Button type="button" size="icon" variant="outline" aria-label={mostrar ? 'Ocultar' : 'Mostrar'} onClick={() => setMostrar(!mostrar)}>{mostrar ? <EyeOff /> : <Eye />}</Button>
            </div>
          </Field>
          <Field label="Observações" htmlFor="cr-n"><Input id="cr-n" maxLength={2000} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} placeholder="Ex.: autenticação em dois fatores no celular do cliente" /></Field>
          {pode.administrar && <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.restricted} onCheckedChange={(x) => setF({ ...f, restricted: !!x })} /> Restrita (só administradores veem)</label>}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onFechar}>Cancelar</Button>
          <Button type="submit" form="form-cred" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Guardar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Quem do cliente acessa o portal. */
export function AcessosPortal({ cliente }: { cliente: string }) {
  const { pode } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chaves360.portalUsuarios(cliente), queryFn: () => listarAcessosPortal(cliente) })
  const [n, setN] = useState({ email: '', nome: '' })
  const inval = () => void qc.invalidateQueries({ queryKey: chaves360.portalUsuarios(cliente) })
  const convidar = useMutation({
    mutationFn: () => convidarPortal(cliente, n.email.trim(), n.nome.trim()),
    onSuccess: (r) => { toast.success(r === 'adicionado' ? 'Acesso liberado: a pessoa já tinha conta.' : 'Convite registrado: ao criar a conta com este e-mail, a pessoa já entra no portal.'); setN({ email: '', nome: '' }); inval() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const alternar = useMutation({ mutationFn: (v: { u: string; a: boolean }) => alternarAcessoPortal(cliente, v.u, v.a), onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  const cancelar = useMutation({ mutationFn: cancelarConvitePortal, onSuccess: inval, onError: (e) => toast.error(mensagemErro(e)) })
  const link = `${window.location.origin}/portal`
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">O cliente acompanha projetos, aprova peças, aceita propostas, faz solicitações e conversa com a agência em <b>{link}</b>. Ele não vê nada interno.</p>
      {pode.editar && (
        <form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(e) => { e.preventDefault(); if (n.email.trim()) convidar.mutate() }}>
          <Input type="email" placeholder="E-mail do contato" value={n.email} onChange={(e) => setN({ ...n, email: e.target.value })} />
          <Input placeholder="Nome" maxLength={150} value={n.nome} onChange={(e) => setN({ ...n, nome: e.target.value })} />
          <Button type="submit" disabled={convidar.isPending}><UserPlus /> Dar acesso</Button>
        </form>
      )}
      <Button size="sm" variant="outline" onClick={() => void navigator.clipboard.writeText(link).then(() => toast.success('Link do portal copiado.'))}><Copy /> Copiar link do portal</Button>
      <ul className="space-y-1.5">
        {q.data?.usuarios.map((u) => (
          <li key={u.user_id} className={cn('flex items-center gap-2 rounded-md border p-2 text-sm', !u.active && 'opacity-60')}>
            <span className="min-w-0 flex-1 truncate">{u.name || u.email} <span className="text-xs text-muted-foreground">{u.email}</span></span>
            {pode.editar && <Button size="sm" variant="ghost" onClick={() => alternar.mutate({ u: u.user_id, a: !u.active })}>{u.active ? 'Bloquear' : 'Liberar'}</Button>}
          </li>
        ))}
        {q.data?.convites.map((c) => (
          <li key={c.id} className="flex items-center gap-2 rounded-md border border-dashed p-2 text-sm">
            <span className="min-w-0 flex-1 truncate">{c.name || c.email} <span className="text-xs text-muted-foreground">{c.email} · aguardando criar a conta</span></span>
            {pode.editar && <Button size="sm" variant="ghost" onClick={() => cancelar.mutate(c.id)}>Cancelar</Button>}
          </li>
        ))}
        {!q.data?.usuarios.length && !q.data?.convites.length && <p className="text-sm text-muted-foreground">Ninguém deste cliente tem acesso ao portal ainda.</p>}
      </ul>
    </div>
  )
}
