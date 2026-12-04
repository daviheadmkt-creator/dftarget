import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { CheckCircle2, Loader2, ShieldAlert } from 'lucide-react'
import { toast } from 'sonner'
import { Field } from '@/components/common/Field'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Marca } from '@/features/auth/AuthLayout'
import { tokenDaUrl } from '@/features/criativos/regras'
import { mensagemErro, modoVisualizacao } from '@/lib/supabase'
import { abrirFormulario, enviarFormulario, type FormularioPublico } from './api'
import { CamposFormulario } from './CamposFormulario'
import { camposDoModelo, MODELOS, validar, type Respostas } from './regras'

const DEMO: FormularioPublico = { nome: MODELOS[0].nome + ' (exemplo)', tipo: 'briefing', descricao: MODELOS[0].descricao, campos: camposDoModelo(MODELOS[0]), agencia: 'DFTARGET', cliente: 'Padaria Sol' }

export function FormularioPublicoPage() {
  const [token, setToken] = useState(() => tokenDaUrl(window.location.hash))
  useEffect(() => {
    const f = () => setToken(tokenDaUrl(window.location.hash))
    window.addEventListener('hashchange', f)
    return () => window.removeEventListener('hashchange', f)
  }, [])
  const q = useQuery({ queryKey: ['form-publico', token], queryFn: () => (modoVisualizacao ? Promise.resolve(DEMO) : abrirFormulario(token!)), enabled: modoVisualizacao || !!token, retry: false, refetchOnWindowFocus: false })
  useEffect(() => { if (q.data) document.title = q.data.nome }, [q.data])
  const [r, setR] = useState<Respostas>({})
  const [nome, setNome] = useState('')
  const [email, setEmail] = useState('')
  const [erros, setErros] = useState<Record<string, string>>({})
  const [fim, setFim] = useState<string | null>(null)
  const enviar = useMutation({
    mutationFn: () => (modoVisualizacao ? Promise.resolve('Modo visualização: nada foi gravado.') : enviarFormulario(token!, r, nome.trim(), email.trim())),
    onSuccess: (m) => { setFim(m); window.scrollTo({ top: 0 }) },
    onError: (e) => toast.error(mensagemErro(e)),
  })
  const f = q.data
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b bg-card"><div className="mx-auto flex max-w-2xl items-center px-4 py-3"><Marca /></div></header>
      <main className="mx-auto max-w-2xl px-4 py-8">
        {!modoVisualizacao && !token ? <Aviso t="Link incompleto" d="Abra o endereço completo que a agência enviou." /> : q.isLoading ? (
          <div className="flex justify-center py-20 text-muted-foreground"><Loader2 className="animate-spin" /></div>
        ) : q.error ? <Aviso t="Não foi possível abrir" d={mensagemErro(q.error)} /> : !f ? <Aviso t="Formulário indisponível" d="Este link expirou ou foi desativado. Peça um novo à agência." /> : fim ? (
          <div className="flex flex-col items-center gap-3 py-16 text-center"><CheckCircle2 className="size-12 text-success" /><h1 className="font-display text-2xl font-bold">Enviado!</h1><p className="text-muted-foreground">{fim}</p></div>
        ) : (
          <form className="space-y-6 rounded-xl bg-card p-6 shadow-card" onSubmit={(e) => {
            e.preventDefault()
            const er = validar(f.campos, r)
            setErros(er)
            if (Object.keys(er).length) return toast.error('Confira as respostas destacadas.')
            if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email.trim())) return toast.error('E-mail inválido.')
            enviar.mutate()
          }}>
            <div>
              <p className="text-sm text-muted-foreground">{f.agencia}{f.cliente ? ` · ${f.cliente}` : ''}</p>
              <h1 className="font-display text-2xl font-bold">{f.nome}</h1>
              {f.descricao && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{f.descricao}</p>}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Seu nome" htmlFor="fp-n"><Input id="fp-n" maxLength={150} value={nome} onChange={(e) => setNome(e.target.value)} autoComplete="name" /></Field>
              <Field label="Seu e-mail" htmlFor="fp-e"><Input id="fp-e" type="email" maxLength={200} value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" /></Field>
            </div>
            <CamposFormulario campos={f.campos} valores={r} onChange={(v) => { setR(v); if (Object.keys(erros).length) setErros(validar(f.campos, v)) }} erros={erros} />
            <Button type="submit" className="w-full" disabled={enviar.isPending}>{enviar.isPending && <Loader2 className="animate-spin" />} Enviar respostas</Button>
            {modoVisualizacao && <p className="text-center text-xs text-muted-foreground">Modo visualização: exemplo, nada é gravado.</p>}
          </form>
        )}
      </main>
    </div>
  )
}

function Aviso({ t, d }: { t: string; d: string }) {
  return (
    <div className="mx-auto mt-16 flex max-w-md flex-col items-center gap-3 text-center">
      <div className="rounded-full bg-muted p-4 text-muted-foreground"><ShieldAlert className="size-8" /></div>
      <h1 className="text-xl font-semibold">{t}</h1>
      <p className="text-sm text-muted-foreground">{d}</p>
    </div>
  )
}
