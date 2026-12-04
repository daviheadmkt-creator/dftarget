import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { mensagemErro, modoVisualizacao, supabase, supabaseConfigurado, verificar } from '@/lib/supabase'
import { permissoes, type Papel, type Permissoes } from './papeis'

/** Encerra a sessão após este período sem interação. */
const INATIVIDADE_MS = 60 * 60 * 1000

export interface Conta {
  id: string
  email: string
  nome: string
  cargo: string
  sistemaAdmin: boolean
  /** agência atual (null = conta sem vínculo) */
  org: { id: string; nome: string; metaReceita: number } | null
  papel: Papel | null
  podeCriarAgencia: boolean
  /** acesso ao Portal do Cliente (contato de cliente, sem ser da equipe) */
  portal: boolean
}

interface AuthContexto {
  iniciando: boolean
  session: Session | null
  conta: Conta | null
  carregandoConta: boolean
  erroConta: string | null
  pode: Permissoes
  /** id da agência atual (atalho; vazio se não houver) */
  org: string
  sair: () => Promise<void>
  recarregarConta: () => Promise<unknown>
  /** somente no modo visualização (dev sem banco) */
  entrarVisualizacao: (email: string) => void
}

const CHAVE_VISUALIZACAO = 'dftarget.visualizacao'
const lerVisualizacao = () => {
  try {
    return sessionStorage.getItem(CHAVE_VISUALIZACAO)
  } catch {
    return null
  }
}

const Ctx = createContext<AuthContexto | null>(null)

async function carregarConta(session: Session): Promise<Conta> {
  const uid = session.user.id
  // aceita convites feitos depois que a conta já existia
  await supabase.rpc('accept_pending_invites')
  await supabase.rpc('accept_portal_invites')
  const [perfil, membros, admin, criar, portal] = await Promise.all([
    supabase.from('profiles').select('display_name,job_title').eq('id', uid).maybeSingle(),
    supabase.from('organization_members').select('organization_id,role,active,organizations(id,name,monthly_revenue_goal)').eq('user_id', uid).eq('active', true),
    supabase.rpc('is_system_admin'),
    supabase.rpc('can_create_workspace'),
    supabase.from('client_portal_users').select('client_id').eq('user_id', uid).eq('active', true),
  ])
  const p = verificar(perfil)
  const m = verificar(membros) as unknown as { role: Papel; organizations: { id: string; name: string; monthly_revenue_goal: number } }[]
  const principal = m[0]
  return {
    id: uid,
    email: session.user.email ?? '',
    nome: p?.display_name || session.user.email?.split('@')[0] || 'Usuário',
    cargo: p?.job_title ?? '',
    sistemaAdmin: Boolean(verificar(admin)),
    org: principal
      ? { id: principal.organizations.id, nome: principal.organizations.name, metaReceita: Number(principal.organizations.monthly_revenue_goal) }
      : null,
    papel: principal ? (verificar(admin) ? 'admin' : principal.role) : null,
    podeCriarAgencia: Boolean(verificar(criar)),
    portal: !principal && ((portal.data ?? []) as unknown[]).length > 0,
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [iniciando, setIniciando] = useState(supabaseConfigurado)
  const qc = useQueryClient()
  const ultimoUsuario = useRef<string | null>(null)

  useEffect(() => {
    if (!supabaseConfigurado) return
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setIniciando(false)
    })
    // não chamar outras APIs do Supabase dentro deste callback (evita travamento do cliente)
    const { data: sub } = supabase.auth.onAuthStateChange((_evento, s) => {
      setSession(s)
      if (!s || s.user.id !== ultimoUsuario.current) qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'conta' })
      ultimoUsuario.current = s?.user.id ?? null
    })
    return () => sub.subscription.unsubscribe()
  }, [qc])

  const contaQ = useQuery({
    queryKey: ['conta', session?.user.id],
    queryFn: () => carregarConta(session!),
    enabled: Boolean(session),
    staleTime: 5 * 60 * 1000,
  })

  const sair = useCallback(async () => {
    await qc.cancelQueries()
    await supabase.auth.signOut()
    qc.clear()
  }, [qc])

  // logout por inatividade
  const userId = session?.user.id
  useEffect(() => {
    if (!userId) return
    let timer = window.setTimeout(expirar, INATIVIDADE_MS)
    function expirar() {
      toast.info('Sessão encerrada por inatividade.')
      void sair()
    }
    const reiniciar = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(expirar, INATIVIDADE_MS)
    }
    const eventos = ['mousedown', 'keydown', 'touchstart', 'scroll'] as const
    eventos.forEach((e) => window.addEventListener(e, reiniciar, { passive: true }))
    return () => {
      window.clearTimeout(timer)
      eventos.forEach((e) => window.removeEventListener(e, reiniciar))
    }
  }, [userId, sair])

  // ---------------- modo visualização (dev sem banco) ----------------
  const [visualEmail, setVisualEmail] = useState<string | null>(() => (modoVisualizacao ? lerVisualizacao() : null))
  if (modoVisualizacao) {
    const contaVisual: Conta | null = visualEmail
      ? {
          id: 'visualizacao', email: visualEmail, nome: 'Modo visualização', cargo: '', sistemaAdmin: false,
          org: { id: 'visualizacao', nome: 'DFTARGET (visualização)', metaReceita: 0 }, papel: 'admin', podeCriarAgencia: false, portal: false,
        }
      : null
    const valorVisual: AuthContexto = {
      iniciando: false,
      session: contaVisual ? ({ user: { id: 'visualizacao', email: visualEmail } } as unknown as Session) : null,
      conta: contaVisual,
      carregandoConta: false,
      erroConta: null,
      pode: permissoes(contaVisual ? 'admin' : null),
      org: contaVisual ? 'visualizacao' : '',
      sair: async () => {
        try { sessionStorage.removeItem(CHAVE_VISUALIZACAO) } catch { /* ignorar */ }
        qc.clear()
        setVisualEmail(null)
      },
      recarregarConta: async () => undefined,
      entrarVisualizacao: (email) => {
        try { sessionStorage.setItem(CHAVE_VISUALIZACAO, email) } catch { /* ignorar */ }
        setVisualEmail(email)
      },
    }
    return <Ctx.Provider value={valorVisual}>{children}</Ctx.Provider>
  }

  const conta = contaQ.data ?? null
  const valor: AuthContexto = {
    iniciando,
    session,
    conta,
    carregandoConta: Boolean(session) && contaQ.isLoading,
    erroConta: contaQ.error ? mensagemErro(contaQ.error) : null,
    pode: permissoes(conta?.papel ?? null),
    org: conta?.org?.id ?? '',
    sair,
    recarregarConta: () => contaQ.refetch(),
    entrarVisualizacao: () => undefined,
  }
  return <Ctx.Provider value={valor}>{children}</Ctx.Provider>
}

export function useAuth() {
  const ctx = useContext(Ctx)
  if (!ctx) throw new Error('useAuth deve ser usado dentro de AuthProvider')
  return ctx
}
