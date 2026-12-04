import { useState, type FormEvent } from 'react'
import { Building2, Loader2, LogOut, MailCheck } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Field } from '@/components/common/Field'
import { mensagemErro, supabase } from '@/lib/supabase'
import { useAuth } from './AuthProvider'
import { AuthLayout } from './AuthLayout'

/** Primeiro acesso: cria a agência (instalação nova) ou orienta a pedir convite. */
export function OnboardingPage() {
  const { conta, sair, recarregarConta } = useAuth()
  const [nome, setNome] = useState('DFTARGET')
  const [ocupado, setOcupado] = useState(false)

  async function criar(e: FormEvent) {
    e.preventDefault()
    setOcupado(true)
    const { error } = await supabase.rpc('create_workspace', { _name: nome })
    setOcupado(false)
    if (error) return toast.error(mensagemErro(error))
    toast.success('Agência criada. Você é o administrador.')
    await recarregarConta()
  }

  if (conta?.podeCriarAgencia)
    return (
      <AuthLayout titulo="Configure sua agência" subtitulo="Primeiro acesso: você será o administrador e poderá convidar a equipe.">
        <form className="space-y-4" onSubmit={criar}>
          <Field label="Nome da agência" htmlFor="agencia">
            <Input id="agencia" value={nome} maxLength={150} onChange={(e) => setNome(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" disabled={ocupado || !nome.trim()}>
            {ocupado ? <Loader2 className="animate-spin" /> : <Building2 />} Criar agência
          </Button>
          <Button type="button" variant="ghost" className="w-full" onClick={() => void sair()}>
            <LogOut /> Sair
          </Button>
        </form>
      </AuthLayout>
    )

  return (
    <AuthLayout titulo="Aguardando convite" subtitulo={`Sua conta (${conta?.email}) ainda não está vinculada a uma equipe.`}>
      <div className="space-y-4">
        <div className="flex gap-3 rounded-lg border bg-card p-4 text-sm text-muted-foreground">
          <MailCheck className="size-5 shrink-0 text-primary" />
          Peça ao administrador da agência para convidar este e-mail em <b className="text-foreground">Configurações › Equipe</b>. Depois clique em
          “Verificar novamente”.
        </div>
        <Button className="w-full" onClick={() => void recarregarConta()}>
          Verificar novamente
        </Button>
        <Button variant="ghost" className="w-full" onClick={() => void sair()}>
          <LogOut /> Sair
        </Button>
      </div>
    </AuthLayout>
  )
}
