import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, MessageCircle, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input, Textarea } from '@/components/ui/input'
import { useAuth } from '@/features/auth/AuthProvider'
import { Copiavel, SegredoUmaVez } from '@/features/integracoes/Copiavel'
import { mensagemErro } from '@/lib/supabase'
import { chavesWa, configurarWa, desconectarWa, excluirModelo, listarModelos, salvarModelo, useStatusWa } from './api'
import { parametrosDoModelo } from './regras'

/** Configurações → Integrações → WhatsApp (somente administradores). */
export function ConfigWhatsApp() {
  const { org } = useAuth()
  const qc = useQueryClient()
  const st = useStatusWa()
  const s = st.data
  const [f, setF] = useState({ phone_number_id: '', waba_id: '', numero: '', versao: 'v24.0', token: '', app_secret: '' })
  const [verify, setVerify] = useState<string | null>(null)
  useEffect(() => {
    if (s?.conectado) setF((x) => ({ ...x, phone_number_id: s.phone_number_id, waba_id: s.waba_id, numero: s.numero, versao: s.versao }))
  }, [s?.conectado, s?.phone_number_id, s?.waba_id, s?.numero, s?.versao])
  const atualizar = () => void qc.invalidateQueries({ queryKey: chavesWa.status(org) })
  const salvar = useMutation({
    mutationFn: (novoVerify: boolean) => configurarWa(org, { ...f, novo_verify: novoVerify }),
    onSuccess: (v) => { toast.success('WhatsApp salvo.'); if (v) setVerify(v); setF((x) => ({ ...x, token: '', app_secret: '' })); atualizar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const desconectar = useMutation({ mutationFn: () => desconectarWa(org), onSuccess: () => { toast.success('WhatsApp desconectado.'); atualizar() }, onError: (e) => toast.error(mensagemErro(e)) })

  return (
    <section className="space-y-3 rounded-lg bg-card p-5 shadow-card xl:col-span-2">
      <div className="flex items-start gap-3">
        <div className="rounded-md bg-success/15 p-2 text-success"><MessageCircle className="size-5" /></div>
        <div className="flex-1">
          <h2 className="font-semibold">WhatsApp oficial (Meta Cloud API)</h2>
          <p className="text-sm text-muted-foreground">Caixa compartilhada no menu WhatsApp. Use um número dedicado na WhatsApp Business Platform (developers.facebook.com → seu app → WhatsApp).</p>
        </div>
        {s?.conectado ? <Badge variant="success">Conectado {s.numero}</Badge> : <Badge variant="neutral">Não conectado</Badge>}
      </div>
      <form className="grid gap-3 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); salvar.mutate(false) }}>
        <Field label="ID do número de telefone" htmlFor="wa-pid" obrigatorio ajuda="WhatsApp → Configuração da API → Phone number ID">
          <Input id="wa-pid" inputMode="numeric" value={f.phone_number_id} onChange={(e) => setF({ ...f, phone_number_id: e.target.value.replace(/\D/g, '') })} />
        </Field>
        <Field label="ID da conta do WhatsApp Business" htmlFor="wa-waba"><Input id="wa-waba" inputMode="numeric" value={f.waba_id} onChange={(e) => setF({ ...f, waba_id: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label="Número (exibição)" htmlFor="wa-num"><Input id="wa-num" maxLength={30} value={f.numero} onChange={(e) => setF({ ...f, numero: e.target.value })} placeholder="+55 11 4000-0000" /></Field>
        <Field label={s?.conectado ? 'Novo token de acesso (opcional)' : 'Token de acesso permanente'} htmlFor="wa-tok" obrigatorio={!s?.conectado} ajuda="Token de usuário do sistema com whatsapp_business_messaging.">
          <Input id="wa-tok" type="password" autoComplete="off" value={f.token} onChange={(e) => setF({ ...f, token: e.target.value })} />
        </Field>
        <Field label={s?.conectado ? 'Novo App Secret (opcional)' : 'App Secret'} htmlFor="wa-sec" obrigatorio={!s?.conectado} ajuda="Configurações do app → Básico. Valida que os avisos vêm da Meta.">
          <Input id="wa-sec" type="password" autoComplete="off" value={f.app_secret} onChange={(e) => setF({ ...f, app_secret: e.target.value.trim() })} />
        </Field>
        <Field label="Versão da Graph API" htmlFor="wa-ver" ajuda="Veja a atual no changelog da Meta."><Input id="wa-ver" value={f.versao} onChange={(e) => setF({ ...f, versao: e.target.value.trim() })} /></Field>
        <div className="flex flex-wrap gap-2 md:col-span-3">
          <Button type="submit" disabled={salvar.isPending}>{salvar.isPending && <Loader2 className="animate-spin" />} Salvar</Button>
          {s?.conectado && <Button type="button" variant="outline" onClick={() => window.confirm('Gerar novo token de verificação? Será preciso atualizar no painel da Meta.') && salvar.mutate(true)}>Novo token de verificação</Button>}
          {s?.conectado && <Button type="button" variant="ghost" className="text-destructive" onClick={() => window.confirm('Desconectar o WhatsApp? O histórico fica guardado.') && desconectar.mutate()}>Desconectar</Button>}
        </div>
      </form>
      {s?.conectado && <Copiavel rotulo="URL de retorno do webhook (Meta → WhatsApp → Configuração → Webhook; assine o campo “messages”)" texto={`${window.location.origin}/api/whatsapp-webhook?org=${org}`} />}
      {verify && <SegredoUmaVez titulo="Token de verificação do webhook (campo “Verificar token” na Meta)" valor={verify} onFechar={() => setVerify(null)} />}
      {s?.conectado && <Modelos />}
    </section>
  )
}

function Modelos() {
  const { org } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chavesWa.modelos(org), queryFn: () => listarModelos(org) })
  const [f, setF] = useState({ name: '', language: 'pt_BR', body: '' })
  const [aberto, setAberto] = useState(false)
  const atualizar = () => void qc.invalidateQueries({ queryKey: chavesWa.modelos(org) })
  const salvar = useMutation({
    mutationFn: () => salvarModelo(org, { name: f.name.trim(), language: f.language.trim(), body: f.body.trim() }),
    onSuccess: () => { setF({ name: '', language: 'pt_BR', body: '' }); setAberto(false); atualizar() },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const excluir = useMutation({ mutationFn: excluirModelo, onSuccess: atualizar, onError: (e) => toast.error(mensagemErro(e)) })
  return (
    <div className="space-y-2 border-t pt-3">
      <p className="text-sm font-medium">Modelos aprovados</p>
      <p className="text-xs text-muted-foreground">Crie e aprove os modelos no Gerenciador do WhatsApp da Meta; cadastre aqui com o mesmo nome, idioma e texto (parâmetros como {'{{1}}'}). São usados para falar com quem não escreveu nas últimas 24h.</p>
      <ul className="space-y-1.5">
        {q.data?.map((m) => (
          <li key={m.id} className="flex items-start gap-2 rounded-md border p-2 text-sm">
            <span className="min-w-0 flex-1"><b>{m.name}</b> <span className="text-xs text-muted-foreground">({m.language} · {parametrosDoModelo(m.body)} parâmetro(s))</span><span className="block whitespace-pre-wrap text-xs text-muted-foreground">{m.body}</span></span>
            <Button size="icon" variant="ghost" className="text-destructive" aria-label={`Excluir ${m.name}`} onClick={() => window.confirm(`Excluir o modelo ${m.name}?`) && excluir.mutate(m.id)}><Trash2 /></Button>
          </li>
        ))}
      </ul>
      {aberto ? (
        <form className="grid gap-2 rounded-lg border p-3 md:grid-cols-[1fr_120px]" onSubmit={(e) => {
          e.preventDefault()
          if (!/^[a-z0-9_]{1,200}$/.test(f.name.trim())) return toast.error('Nome: letras minúsculas, números e _ (igual ao da Meta).')
          if (!f.body.trim()) return toast.error('Cole o texto do modelo.')
          salvar.mutate()
        }}>
          <Field label="Nome na Meta" htmlFor="md-nome"><Input id="md-nome" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="retomar_contato" /></Field>
          <Field label="Idioma" htmlFor="md-lang"><Input id="md-lang" value={f.language} onChange={(e) => setF({ ...f, language: e.target.value })} /></Field>
          <Field label="Texto (corpo)" htmlFor="md-corpo" className="md:col-span-2"><Textarea id="md-corpo" rows={3} maxLength={1024} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} placeholder="Olá {{1}}, aqui é da DFTARGET. Podemos continuar a conversa?" /></Field>
          <div className="flex gap-2 md:col-span-2"><Button type="button" variant="outline" onClick={() => setAberto(false)}>Cancelar</Button><Button type="submit" disabled={salvar.isPending}>Salvar modelo</Button></div>
        </form>
      ) : <Button size="sm" variant="outline" onClick={() => setAberto(true)}><Plus /> Cadastrar modelo</Button>}
    </div>
  )
}
