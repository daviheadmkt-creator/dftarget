import { useState, type FormEvent } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { ArrowLeft, Eye, EyeOff, Loader2, LogIn, UserPlus, Mail } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/common/Field'
import { modoVisualizacao, supabase, supabaseConfigurado } from '@/lib/supabase'
import { useAuth } from './AuthProvider'
import { AuthLayout } from './AuthLayout'
import { emailValido, validarNovaSenha } from './senha'

type Modo = 'entrar' | 'criar' | 'recuperar'

const TEXTOS: Record<Modo, [string, string]> = {
  entrar: ['Acesso da equipe', 'Bem-vindo de volta.'],
  criar: ['Criar conta', 'Use o e-mail em que você recebeu o convite da agência.'],
  recuperar: ['Recuperar acesso', 'Receba um link seguro para definir uma nova senha.'],
}

export function LoginPage() {
  const { session, iniciando, entrarVisualizacao } = useAuth()
  const location = useLocation()
  const [modo, setModo] = useState<Modo>('entrar')
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [confirmacao, setConfirmacao] = useState('')
  const [mostrar, setMostrar] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  if (!iniciando && session) {
    const destino = (location.state as { de?: string } | null)?.de ?? '/'
    return <Navigate to={destino} replace />
  }

  if (!supabaseConfigurado && !modoVisualizacao)
    return (
      <AuthLayout titulo="Configuração pendente" subtitulo="O sistema ainda não está conectado ao banco de dados.">
        <div className="rounded-lg border bg-card p-5 text-sm leading-relaxed text-muted-foreground">
          Crie o arquivo <code className="text-primary">.env.local</code> a partir de <code className="text-primary">.env.example</code>, informe a
          URL e a chave <em>anon</em> do projeto Supabase e reinicie o servidor.
        </div>
      </AuthLayout>
    )

  const trocar = (m: Modo) => {
    setModo(m)
    setErro('')
    setAviso('')
  }

  async function enviar(e: FormEvent) {
    e.preventDefault()
    setErro('')
    setAviso('')
    if (!emailValido(email)) return setErro('Informe um e-mail válido.')
    if (modoVisualizacao) return entrarVisualizacao(email.trim())
    setOcupado(true)
    try {
      if (modo === 'entrar') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password: senha })
        if (error) {
          setErro(
            /invalid login/i.test(error.message)
              ? 'E-mail ou senha incorretos.'
              : /not confirmed/i.test(error.message)
                ? 'Confirme seu e-mail pelo link que enviamos antes de entrar.'
                : /rate limit|too many/i.test(error.message)
                  ? 'Muitas tentativas. Aguarde alguns minutos.'
                  : 'Não foi possível entrar. Tente novamente.',
          )
        }
      } else if (modo === 'criar') {
        if (nome.trim().length < 2) return setErro('Informe seu nome.')
        const problema = validarNovaSenha(senha, confirmacao)
        if (problema) return setErro(problema)
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password: senha,
          options: { data: { display_name: nome.trim() }, emailRedirectTo: `${window.location.origin}/` },
        })
        if (error) return setErro(/already/i.test(error.message) ? 'Já existe uma conta com este e-mail. Use "Entrar".' : error.message)
        if (!data.session) {
          setAviso('Conta criada! Enviamos um link de confirmação para o seu e-mail. Confirme e depois entre.')
          setModo('entrar')
        } else toast.success('Conta criada.')
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${window.location.origin}/redefinir-senha` })
        if (error && !/rate limit/i.test(error.message)) return setErro('Não foi possível enviar agora. Tente em instantes.')
        // mensagem neutra: não revela se o e-mail existe
        setAviso('Se houver uma conta com esse e-mail, você receberá o link. Confira também o spam.')
      }
    } finally {
      setOcupado(false)
    }
  }

  const [titulo, subtitulo] = TEXTOS[modo]
  return (
    <AuthLayout titulo={titulo} subtitulo={subtitulo}>
      <form className="space-y-4" onSubmit={enviar} noValidate>
        {modo === 'criar' && (
          <Field label="Seu nome" htmlFor="nome">
            <Input id="nome" autoComplete="name" value={nome} onChange={(e) => setNome(e.target.value)} />
          </Field>
        )}
        <Field label="E-mail" htmlFor="email">
          <Input id="email" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        {modo !== 'recuperar' && (
          <Field label="Senha" htmlFor="senha" ajuda={modo === 'criar' ? 'Mínimo de 10 caracteres, com letras e números.' : undefined}>
            <div className="relative">
              <Input
                id="senha"
                type={mostrar ? 'text' : 'password'}
                autoComplete={modo === 'criar' ? 'new-password' : 'current-password'}
                className="pr-11"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
              />
              <Button type="button" size="icon" variant="ghost" className="absolute right-0 top-0" aria-label={mostrar ? 'Ocultar senha' : 'Mostrar senha'} onClick={() => setMostrar((v) => !v)}>
                {mostrar ? <EyeOff /> : <Eye />}
              </Button>
            </div>
          </Field>
        )}
        {modo === 'criar' && (
          <Field label="Confirmar senha" htmlFor="confirmacao">
            <Input id="confirmacao" type="password" autoComplete="new-password" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} />
          </Field>
        )}
        {modoVisualizacao && (
          <p className="rounded-lg border border-primary/30 bg-primary/10 px-4 py-3 text-xs leading-relaxed text-muted-foreground">
            <b className="text-primary">Modo visualização:</b> banco de dados ainda não conectado. Use qualquer e-mail e senha para navegar pelas
            telas. Nada será salvo.
          </p>
        )}
        {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        {aviso && <p role="status" className="text-sm text-success">{aviso}</p>}
        <Button type="submit" disabled={ocupado} className="w-full">
          {ocupado ? <Loader2 className="animate-spin" /> : modo === 'entrar' ? <LogIn /> : modo === 'criar' ? <UserPlus /> : <Mail />}
          {modo === 'entrar' ? 'Entrar' : modo === 'criar' ? 'Criar conta' : 'Enviar link'}
        </Button>
      </form>
      <div className="mt-5 flex flex-col items-start gap-2 text-sm">
        {modo === 'entrar' ? (
          <>
            <button type="button" className="font-medium text-primary hover:underline" onClick={() => trocar('recuperar')}>
              Esqueci minha senha
            </button>
            <p className="text-muted-foreground">
              Recebeu um convite?{' '}
              <button type="button" className="font-medium text-primary hover:underline" onClick={() => trocar('criar')}>
                Criar conta
              </button>
            </p>
          </>
        ) : (
          <button type="button" className="flex items-center gap-1 font-medium text-primary hover:underline" onClick={() => trocar('entrar')}>
            <ArrowLeft className="size-4" /> Voltar para entrar
          </button>
        )}
      </div>
    </AuthLayout>
  )
}
