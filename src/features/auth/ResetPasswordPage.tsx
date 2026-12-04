import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/common/Field'
import { supabase } from '@/lib/supabase'
import { useAuth } from './AuthProvider'
import { AuthLayout } from './AuthLayout'
import { validarNovaSenha } from './senha'

export function ResetPasswordPage() {
  const { session, iniciando } = useAuth()
  const navigate = useNavigate()
  const [senha, setSenha] = useState('')
  const [confirmacao, setConfirmacao] = useState('')
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    const problema = validarNovaSenha(senha, confirmacao)
    if (problema) return setErro(problema)
    setOcupado(true)
    const { error } = await supabase.auth.updateUser({ password: senha })
    setOcupado(false)
    if (error) return setErro(/different from the old/i.test(error.message) ? 'A nova senha deve ser diferente da anterior.' : error.message)
    toast.success('Senha redefinida com sucesso.')
    navigate('/', { replace: true })
  }

  if (iniciando)
    return (
      <AuthLayout titulo="Redefinir senha" subtitulo="Verificando o link…">
        <Loader2 className="size-6 animate-spin text-muted-foreground" />
      </AuthLayout>
    )

  if (!session)
    return (
      <AuthLayout titulo="Link inválido ou expirado" subtitulo="Solicite um novo link de recuperação na tela de acesso.">
        <Button className="w-full" onClick={() => navigate('/login')}>
          Ir para o acesso
        </Button>
      </AuthLayout>
    )

  return (
    <AuthLayout titulo="Defina sua nova senha" subtitulo="Mínimo de 10 caracteres, com letras e números.">
      <form className="space-y-4" onSubmit={salvar} noValidate>
        <Field label="Nova senha" htmlFor="senha">
          <Input id="senha" type="password" autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
        </Field>
        <Field label="Confirmar senha" htmlFor="confirmacao">
          <Input id="confirmacao" type="password" autoComplete="new-password" value={confirmacao} onChange={(e) => setConfirmacao(e.target.value)} />
        </Field>
        {erro && <p role="alert" className="text-sm text-destructive">{erro}</p>}
        <Button type="submit" className="w-full" disabled={ocupado}>
          {ocupado && <Loader2 className="animate-spin" />} Salvar nova senha
        </Button>
      </form>
    </AuthLayout>
  )
}
