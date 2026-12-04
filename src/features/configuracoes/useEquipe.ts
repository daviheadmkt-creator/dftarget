import { useQuery } from '@tanstack/react-query'
import { useAuth } from '@/features/auth/AuthProvider'
import { chaves, listarEquipe } from './api'

/** Equipe da agência (para escolher responsáveis e mostrar nomes). */
export function useEquipe() {
  const { org } = useAuth()
  const q = useQuery({ queryKey: chaves.equipe(org), queryFn: () => listarEquipe(org), enabled: Boolean(org), staleTime: 5 * 60_000 })
  const membros = q.data ?? []
  const nome = (id: string | null | undefined) => {
    if (!id) return '—'
    const m = membros.find((x) => x.user_id === id)
    return m ? m.display_name || m.email || 'Membro' : 'Ex-membro'
  }
  return { membros, ativos: membros.filter((m) => m.active), nome, carregando: q.isLoading }
}
