import { useEffect, useState, type FormEvent } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Building2, Loader2, MailPlus, Save, ShieldCheck, Trash2, UserRound, Users, X } from 'lucide-react'
import { toast } from 'sonner'
import { PageHeader } from '@/components/common/PageHeader'
import { Carregando, ErroCarregamento } from '@/components/common/Estados'
import { Field } from '@/components/common/Field'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, NativeSelect } from '@/components/ui/input'
import { Switch } from '@/components/ui/checkbox'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useAuth } from '@/features/auth/AuthProvider'
import { PAPEIS, nomePapel, type Papel } from '@/features/auth/papeis'
import { emailValido, validarNovaSenha } from '@/features/auth/senha'
import { centavosParaTexto, data, iniciais, paraCentavos } from '@/lib/format'
import { mensagemErro, supabase } from '@/lib/supabase'
import { ConfigPortal } from '@/features/cliente360/ConfigPortal'
import { ConfigIA } from '@/features/assistente/ConfigIA'
import { IntegracoesConfig } from '@/features/integracoes/IntegracoesConfig'
import { Auditoria, Departamentos, MatrizPermissoes } from './Administracao'
import {
  atualizarMembro, cancelarConvite, carregarAgencia, chaves, convidar, listarConvites, listarEquipe, removerMembro, salvarAgencia,
  salvarPerfil, type Agencia,
} from './api'

export function ConfiguracoesPage() {
  const { pode } = useAuth()
  const [params, setParams] = useSearchParams()
  const aba = params.get('aba') ?? (pode.administrar ? 'equipe' : 'perfil')
  return (
    <div>
      <PageHeader titulo="Configurações" descricao="Agência, equipe, permissões e seu perfil." />
      <Tabs value={aba} onValueChange={(v) => setParams({ aba: v }, { replace: true })}>
        <TabsList>
          <TabsTrigger value="equipe"><Users className="mr-1.5 size-4" /> Equipe</TabsTrigger>
          <TabsTrigger value="agencia"><Building2 className="mr-1.5 size-4" /> Agência</TabsTrigger>
          <TabsTrigger value="perfil"><UserRound className="mr-1.5 size-4" /> Meu perfil</TabsTrigger>
          {pode.interno && <TabsTrigger value="portal">Portal do cliente</TabsTrigger>}
          {pode.interno && <TabsTrigger value="ia">Assistente de IA</TabsTrigger>}
          {pode.interno && <TabsTrigger value="integracoes">Integrações</TabsTrigger>}
          {pode.interno && <TabsTrigger value="departamentos">Departamentos</TabsTrigger>}
          {pode.interno && <TabsTrigger value="permissoes">Permissões</TabsTrigger>}
          {pode.administrar && <TabsTrigger value="auditoria">Movimentações</TabsTrigger>}
        </TabsList>
        <TabsContent value="equipe" className="mt-4"><AbaEquipe /></TabsContent>
        <TabsContent value="agencia" className="mt-4"><AbaAgencia /></TabsContent>
        <TabsContent value="perfil" className="mt-4"><AbaPerfil /></TabsContent>
        <TabsContent value="portal" className="mt-4"><ConfigPortal /></TabsContent>
        <TabsContent value="ia" className="mt-4"><ConfigIA /></TabsContent>
        <TabsContent value="integracoes" className="mt-4"><IntegracoesConfig /></TabsContent>
        <TabsContent value="departamentos" className="mt-4"><Departamentos /></TabsContent>
        <TabsContent value="permissoes" className="mt-4"><MatrizPermissoes /></TabsContent>
        <TabsContent value="auditoria" className="mt-4"><Auditoria /></TabsContent>
      </Tabs>
    </div>
  )
}

/* ------------------------------------------------------------------ Equipe */

function AbaEquipe() {
  const { org, pode, conta } = useAuth()
  const qc = useQueryClient()
  const equipe = useQuery({ queryKey: chaves.equipe(org), queryFn: () => listarEquipe(org) })
  const convites = useQuery({ queryKey: chaves.convites(org), queryFn: () => listarConvites(org), enabled: pode.administrar })
  const [email, setEmail] = useState('')
  const [papel, setPapel] = useState<Papel>('editor')

  const atualizar = () => {
    void qc.invalidateQueries({ queryKey: chaves.equipe(org) })
    void qc.invalidateQueries({ queryKey: chaves.convites(org) })
  }
  const aoErrar = (e: unknown) => toast.error(mensagemErro(e))

  const convite = useMutation({
    mutationFn: () => convidar(org, email, papel),
    onSuccess: (r) => {
      toast.success(r === 'adicionado' ? 'Pessoa adicionada à equipe.' : 'Convite registrado. Peça para a pessoa criar a conta com este e-mail.')
      setEmail('')
      atualizar()
    },
    onError: aoErrar,
  })
  const alterar = useMutation({
    mutationFn: (v: { usuario: string; papel: Papel; ativo: boolean }) => atualizarMembro(org, v.usuario, v.papel, v.ativo),
    onSuccess: () => {
      toast.success('Equipe atualizada.')
      atualizar()
    },
    onError: aoErrar,
  })
  const remover = useMutation({
    mutationFn: (usuario: string) => removerMembro(org, usuario),
    onSuccess: () => {
      toast.success('Pessoa removida da equipe.')
      atualizar()
    },
    onError: aoErrar,
  })
  const cancelar = useMutation({ mutationFn: cancelarConvite, onSuccess: atualizar, onError: aoErrar })

  function enviar(e: FormEvent) {
    e.preventDefault()
    if (!emailValido(email)) return toast.error('Informe um e-mail válido.')
    convite.mutate()
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_360px]">
      <Card>
        <CardHeader>
          <CardTitle>Equipe</CardTitle>
          <CardDescription>Quem acessa o sistema e o que cada um pode fazer.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {equipe.isLoading ? (
            <Carregando />
          ) : equipe.error ? (
            <ErroCarregamento mensagem={mensagemErro(equipe.error)} />
          ) : (
            <ul className="divide-y">
              {equipe.data!.map((m) => {
                const eu = m.user_id === conta?.id
                return (
                  <li key={m.user_id} className="flex flex-wrap items-center gap-3 px-5 py-3">
                    <span className={`grid size-9 place-items-center rounded-full text-xs font-semibold text-white ${m.active ? 'bg-tile-1' : 'bg-muted-foreground'}`}>
                      {iniciais(m.display_name || m.email || '')}
                    </span>
                    <div className="min-w-40 flex-1">
                      <p className="text-sm font-medium">
                        {m.display_name || m.email} {eu && <span className="text-xs text-muted-foreground">(você)</span>}
                      </p>
                      <p className="text-xs text-muted-foreground">{[m.job_title, m.email].filter(Boolean).join(' · ') || '—'}</p>
                    </div>
                    {pode.administrar ? (
                      <div className="flex items-center gap-3">
                        <NativeSelect
                          aria-label="Papel"
                          className="h-9 w-36"
                          value={m.role}
                          disabled={alterar.isPending}
                          onChange={(e) => alterar.mutate({ usuario: m.user_id, papel: e.target.value as Papel, ativo: m.active })}
                        >
                          {PAPEIS.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                        </NativeSelect>
                        <label className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Switch checked={m.active} disabled={alterar.isPending} onCheckedChange={(v) => alterar.mutate({ usuario: m.user_id, papel: m.role, ativo: v })} />
                          {m.active ? 'Ativo' : 'Inativo'}
                        </label>
                        {!eu && (
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label="Remover da equipe"
                            onClick={() => window.confirm(`Remover ${m.display_name || m.email} da equipe?`) && remover.mutate(m.user_id)}
                          >
                            <Trash2 className="text-destructive" />
                          </Button>
                        )}
                      </div>
                    ) : (
                      <Badge variant={m.active ? 'default' : 'neutral'}>{nomePapel(m.role)}</Badge>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="space-y-4">
        {pode.administrar && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><MailPlus className="size-4 text-primary" /> Convidar pessoa</CardTitle>
              <CardDescription>Se a pessoa já tem conta, entra na hora; senão, o convite é aceito quando ela criar a conta com este e-mail.</CardDescription>
            </CardHeader>
            <CardContent>
              <form className="space-y-3" onSubmit={enviar}>
                <Field label="E-mail" htmlFor="conv-email">
                  <Input id="conv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
                </Field>
                <Field label="Papel" htmlFor="conv-papel" ajuda={PAPEIS.find((p) => p.id === papel)?.descricao}>
                  <NativeSelect id="conv-papel" value={papel} onChange={(e) => setPapel(e.target.value as Papel)}>
                    {PAPEIS.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                  </NativeSelect>
                </Field>
                <Button type="submit" className="w-full" disabled={convite.isPending}>
                  {convite.isPending ? <Loader2 className="animate-spin" /> : <MailPlus />} Convidar
                </Button>
              </form>
            </CardContent>
          </Card>
        )}
        {pode.administrar && (
          <Card>
            <CardHeader>
              <CardTitle>Convites pendentes</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {convites.data?.length ? (
                <ul className="divide-y">
                  {convites.data.map((c) => (
                    <li key={c.id} className="flex items-center gap-2 px-5 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <p className="truncate">{c.email}</p>
                        <p className="text-xs text-muted-foreground">{nomePapel(c.role)} · desde {data(c.created_at)}</p>
                      </div>
                      <Button variant="ghost" size="icon" aria-label="Cancelar convite" onClick={() => cancelar.mutate(c.id)}>
                        <X />
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="px-5 pb-5 text-sm text-muted-foreground">Nenhum convite pendente.</p>
              )}
            </CardContent>
          </Card>
        )}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2"><ShieldCheck className="size-4 text-primary" /> Papéis</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {PAPEIS.map((p) => (
              <p key={p.id}>
                <b>{p.nome}:</b> <span className="text-muted-foreground">{p.descricao}</span>
              </p>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ Agência */

function AbaAgencia() {
  const { org, pode, recarregarConta } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: chaves.agencia(org), queryFn: () => carregarAgencia(org) })
  const [form, setForm] = useState<Agencia | null>(null)
  const [meta, setMeta] = useState('')
  useEffect(() => {
    if (q.data) {
      setForm(q.data)
      setMeta(centavosParaTexto(q.data.monthly_revenue_goal))
    }
  }, [q.data])

  const salvar = useMutation({
    mutationFn: (a: Agencia) => salvarAgencia(a),
    onSuccess: () => {
      toast.success('Dados da agência salvos.')
      void qc.invalidateQueries({ queryKey: chaves.agencia(org) })
      void recarregarConta()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })

  if (q.isLoading || !form) return <Carregando />
  if (q.error) return <ErroCarregamento mensagem={mensagemErro(q.error)} />
  const bloqueado = !pode.administrar
  const campo = (k: keyof Agencia) => ({
    value: String(form[k]),
    disabled: bloqueado,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value }),
  })

  function enviar(e: FormEvent) {
    e.preventDefault()
    const centavos = meta.trim() ? paraCentavos(meta) : 0
    if (centavos === null) return toast.error('Meta de receita inválida.')
    if (!form!.name.trim()) return toast.error('Informe o nome da agência.')
    salvar.mutate({ ...form!, monthly_revenue_goal: centavos })
  }

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>Dados da agência</CardTitle>
        <CardDescription>{bloqueado ? 'Somente administradores alteram estes dados.' : 'Aparecem nos documentos e na página de aprovação do cliente.'}</CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={enviar}>
          <Field label="Nome" htmlFor="ag-nome" className="sm:col-span-2" obrigatorio>
            <Input id="ag-nome" maxLength={150} {...campo('name')} />
          </Field>
          <Field label="CNPJ" htmlFor="ag-doc">
            <Input id="ag-doc" maxLength={30} {...campo('document')} />
          </Field>
          <Field label="Telefone" htmlFor="ag-tel">
            <Input id="ag-tel" maxLength={40} {...campo('phone')} />
          </Field>
          <Field label="E-mail" htmlFor="ag-email">
            <Input id="ag-email" type="email" maxLength={200} {...campo('email')} />
          </Field>
          <Field label="Meta de receita mensal (R$)" htmlFor="ag-meta" ajuda="Usada no Dashboard.">
            <Input id="ag-meta" inputMode="decimal" value={meta} disabled={bloqueado} onChange={(e) => setMeta(e.target.value)} placeholder="0,00" />
          </Field>
          {!bloqueado && (
            <div className="sm:col-span-2">
              <Button type="submit" disabled={salvar.isPending}>
                {salvar.isPending ? <Loader2 className="animate-spin" /> : <Save />} Salvar
              </Button>
            </div>
          )}
        </form>
      </CardContent>
    </Card>
  )
}

/* ------------------------------------------------------------------ Perfil */

function AbaPerfil() {
  const { conta, recarregarConta } = useAuth()
  const [nome, setNome] = useState(conta?.nome ?? '')
  const [cargo, setCargo] = useState(conta?.cargo ?? '')
  const [senha, setSenha] = useState('')
  const [confirmacao, setConfirmacao] = useState('')
  const perfil = useMutation({
    mutationFn: () => salvarPerfil(conta!.id, nome, cargo),
    onSuccess: () => {
      toast.success('Perfil atualizado.')
      void recarregarConta()
    },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const trocarSenha = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.auth.updateUser({ password: senha })
      if (error) throw error
    },
    onSuccess: () => {
      toast.success('Senha alterada.')
      setSenha('')
      setConfirmacao('')
    },
    onError: (e) => toast.error(/different from the old/i.test(String((e as Error).message)) ? 'A nova senha deve ser diferente da atual.' : mensagemErro(e)),
  })

  return (
    <div className="grid max-w-4xl gap-4 md:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Meu perfil</CardTitle>
          <CardDescription>{conta?.email}</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (!nome.trim()) return toast.error('Informe seu nome.')
              perfil.mutate()
            }}
          >
            <Field label="Nome de exibição" htmlFor="pf-nome">
              <Input id="pf-nome" maxLength={150} value={nome} onChange={(e) => setNome(e.target.value)} />
            </Field>
            <Field label="Cargo" htmlFor="pf-cargo">
              <Input id="pf-cargo" maxLength={100} value={cargo} onChange={(e) => setCargo(e.target.value)} placeholder="Ex.: Gestor de tráfego" />
            </Field>
            <Button type="submit" disabled={perfil.isPending}>
              {perfil.isPending ? <Loader2 className="animate-spin" /> : <Save />} Salvar perfil
            </Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Alterar senha</CardTitle>
          <CardDescription>Mínimo de 10 caracteres, com letras e números.</CardDescription>
        </CardHeader>
        <CardContent>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault()
              const problema = validarNovaSenha(senha, confirmacao)
              if (problema) return toast.error(problema)
              trocarSenha.mutate()
            }}
          >
            <Field label="Nova senha" htmlFor="pf-senha">
              <Input id="pf-senha" type="password" autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
            </Field>
            <Field label="Confirmar senha" htmlFor="pf-conf">
              <Input id="pf-conf" type="password" autoComplete="new-password" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} />
            </Field>
            <Button type="submit" variant="outline" disabled={trocarSenha.isPending}>
              {trocarSenha.isPending && <Loader2 className="animate-spin" />} Alterar senha
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
