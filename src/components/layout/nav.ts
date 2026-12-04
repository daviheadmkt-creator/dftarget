import {
  BarChart3, CalendarDays, MessageCircle, CheckSquare, FileSignature, FileText, Inbox, FolderKanban, LayoutDashboard, Megaphone, MessagesSquare,
  Palette, Settings, Target, Timer, Users, Wallet, Workflow, type LucideIcon,
} from 'lucide-react'
import type { Permissoes } from '@/features/auth/papeis'

export interface ItemNav {
  titulo: string
  url: string
  icone: LucideIcon
  descricao: string
  /** etapa do plano de entrega em que o módulo fica pronto */
  etapa: number
  permissao?: keyof Permissoes
}

/** Etapa concluída mais recente — módulos com etapa maior aparecem como "em construção". */
export const ETAPA_ATUAL = 17

export const NAV: ItemNav[] = [
  { titulo: 'Dashboard', url: '/', icone: LayoutDashboard, descricao: 'Visão geral da agência com dados reais.', etapa: 6, permissao: 'interno' },
  { titulo: 'CRM', url: '/crm', icone: Target, descricao: 'Funil de vendas com cadências de prospecção.', etapa: 2, permissao: 'interno' },
  { titulo: 'Clientes', url: '/clientes', icone: Users, descricao: 'Clientes conquistados a partir de vendas ganhas.', etapa: 2, permissao: 'interno' },
  { titulo: 'Propostas', url: '/propostas', icone: FileText, descricao: 'Propostas comerciais com aceite por link.', etapa: 9, permissao: 'interno' },
  { titulo: 'Projetos', url: '/projetos', icone: FolderKanban, descricao: 'Projetos de sites, campanhas e entregas.', etapa: 3 },
  { titulo: 'Tarefas', url: '/tarefas', icone: CheckSquare, descricao: 'Quadro e lista de tarefas da equipe.', etapa: 3 },
  { titulo: 'Timesheet', url: '/timesheet', icone: Timer, descricao: 'Registro de horas, capacidade, gargalos e lucratividade.', etapa: 8 },
  { titulo: 'Briefings', url: '/briefings', icone: Inbox, descricao: 'Formulários de briefing e caixa de demandas dos clientes.', etapa: 10, permissao: 'interno' },
  { titulo: 'Tráfego Pago', url: '/trafego', icone: Megaphone, descricao: 'Rascunhos de campanhas Meta Ads e Google Ads.', etapa: 6, permissao: 'interno' },
  { titulo: 'Criativos', url: '/criativos', icone: Palette, descricao: 'Peças, versões e aprovação do cliente por link.', etapa: 5, permissao: 'interno' },
  { titulo: 'Financeiro', url: '/financeiro', icone: Wallet, descricao: 'Contas a pagar e receber, fluxo de caixa.', etapa: 4, permissao: 'financeiro' },
  { titulo: 'Contratos', url: '/contratos', icone: FileSignature, descricao: 'Contratos pontuais e mensais com cobrança automática.', etapa: 4, permissao: 'financeiro' },
  { titulo: 'WhatsApp', url: '/whatsapp', icone: MessageCircle, descricao: 'Caixa compartilhada do WhatsApp oficial e histórico por cliente.', etapa: 16, permissao: 'interno' },
  { titulo: 'Comunicação', url: '/comunicacao', icone: MessagesSquare, descricao: 'Chat interno da equipe.', etapa: 6, permissao: 'interno' },
  { titulo: 'Agenda', url: '/agenda', icone: CalendarDays, descricao: 'Reuniões, prazos e eventos.', etapa: 3, permissao: 'interno' },
  { titulo: 'Automações', url: '/automacoes', icone: Workflow, descricao: 'Regras automáticas e modelos de processo.', etapa: 13, permissao: 'interno' },
  { titulo: 'Relatórios', url: '/relatorios', icone: BarChart3, descricao: 'Relatórios de desempenho e resultados.', etapa: 6, permissao: 'interno' },
  { titulo: 'Configurações', url: '/configuracoes', icone: Settings, descricao: 'Agência, equipe, permissões e perfil.', etapa: 1 },
]
