/** Papéis por agência — espelham as funções de autorização do banco (can_edit, can_finance, is_org_admin). */
export type Papel = 'admin' | 'editor' | 'financeiro' | 'revisor' | 'convidado'

export const PAPEIS: { id: Papel; nome: string; descricao: string }[] = [
  { id: 'admin', nome: 'Administrador', descricao: 'Acesso total, inclusive equipe e configurações.' },
  { id: 'editor', nome: 'Editor', descricao: 'Cadastra e edita CRM, projetos, tarefas, tráfego e criativos.' },
  { id: 'financeiro', nome: 'Financeiro', descricao: 'Lança e baixa contas, gerencia contratos.' },
  { id: 'revisor', nome: 'Revisor', descricao: 'Consulta tudo (menos o financeiro) e faz a aprovação interna de criativos.' },
  { id: 'convidado', nome: 'Convidado', descricao: 'Freelancer/parceiro: vê só as tarefas atribuídas a ele e os projetos liberados, e registra as próprias horas.' },
]

export const nomePapel = (p: string) => PAPEIS.find((x) => x.id === p)?.nome ?? p

export function permissoes(papel: Papel | null) {
  return {
    ler: papel !== null,
    editar: papel === 'admin' || papel === 'editor',
    financeiro: papel === 'admin' || papel === 'financeiro',
    revisar: papel === 'admin' || papel === 'revisor',
    /** membro da equipe (não convidado) */
    interno: papel !== null && papel !== 'convidado',
    administrar: papel === 'admin',
  }
}
export type Permissoes = ReturnType<typeof permissoes>
