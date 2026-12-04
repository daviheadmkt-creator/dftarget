import { lazy, Suspense } from 'react'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Carregando } from '@/components/common/Estados'
import { AppLayout } from '@/components/layout/AppLayout'
import { NAV } from '@/components/layout/nav'
import { RequireAuth, RequirePermission } from '@/features/auth/Guards'
import { LoginPage } from '@/features/auth/LoginPage'
import { EmConstrucaoPage, NaoEncontradoPage } from '@/pages/EmConstrucaoPage'

// cada tela é carregada sob demanda: o login abre sem baixar o sistema inteiro
const ResetPasswordPage = lazy(() => import('@/features/auth/ResetPasswordPage').then((m) => ({ default: m.ResetPasswordPage })))
const CrmPage = lazy(() => import('@/features/crm/CrmPage').then((m) => ({ default: m.CrmPage })))
const ClientesPage = lazy(() => import('@/features/crm/ClientesPage').then((m) => ({ default: m.ClientesPage })))
const ProjetosPage = lazy(() => import('@/features/operacao/ProjetosPage').then((m) => ({ default: m.ProjetosPage })))
const TarefasPage = lazy(() => import('@/features/operacao/TarefasPage').then((m) => ({ default: m.TarefasPage })))
const AgendaPage = lazy(() => import('@/features/operacao/AgendaPage').then((m) => ({ default: m.AgendaPage })))
const FinanceiroPage = lazy(() => import('@/features/financeiro/FinanceiroPage').then((m) => ({ default: m.FinanceiroPage })))
const ContratosPage = lazy(() => import('@/features/financeiro/ContratosPage').then((m) => ({ default: m.ContratosPage })))
const CriativosPage = lazy(() => import('@/features/criativos/CriativosPage').then((m) => ({ default: m.CriativosPage })))
const AprovacaoPublicaPage = lazy(() => import('@/features/criativos/AprovacaoPublicaPage').then((m) => ({ default: m.AprovacaoPublicaPage })))
const DashboardPage = lazy(() => import('@/features/dashboard/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const TrafegoPage = lazy(() => import('@/features/trafego/TrafegoPage').then((m) => ({ default: m.TrafegoPage })))
const ComunicacaoPage = lazy(() => import('@/features/comunicacao/ComunicacaoPage').then((m) => ({ default: m.ComunicacaoPage })))
const RelatoriosPage = lazy(() => import('@/features/relatorios/RelatoriosPage').then((m) => ({ default: m.RelatoriosPage })))
const TimesheetPage = lazy(() => import('@/features/timesheet/TimesheetPage').then((m) => ({ default: m.TimesheetPage })))
const PropostasPage = lazy(() => import('@/features/propostas/PropostasPage').then((m) => ({ default: m.PropostasPage })))
const AssinaturaPublicaPage = lazy(() => import('@/features/integracoes/AssinaturaPublicaPage').then((m) => ({ default: m.AssinaturaPublicaPage })))
const PropostaPublicaPage = lazy(() => import('@/features/propostas/PropostaPublicaPage').then((m) => ({ default: m.PropostaPublicaPage })))
const BriefingsPage = lazy(() => import('@/features/briefings/BriefingsPage').then((m) => ({ default: m.BriefingsPage })))
const FormularioPublicoPage = lazy(() => import('@/features/briefings/FormularioPublicoPage').then((m) => ({ default: m.FormularioPublicoPage })))
const ClienteDetalhePage = lazy(() => import('@/features/cliente360/ClienteDetalhePage').then((m) => ({ default: m.ClienteDetalhePage })))
const PortalPage = lazy(() => import('@/features/cliente360/PortalPage').then((m) => ({ default: m.PortalPage })))
const AutomacoesPage = lazy(() => import('@/features/automacao/AutomacoesPage').then((m) => ({ default: m.AutomacoesPage })))
const WhatsAppPage = lazy(() => import('@/features/whatsapp/WhatsAppPage').then((m) => ({ default: m.WhatsAppPage })))
const ConfiguracoesPage = lazy(() => import('@/features/configuracoes/ConfiguracoesPage').then((m) => ({ default: m.ConfiguracoesPage })))

/** Telas já entregues (as demais mostram a etapa em que entram). */
const TELAS: Record<string, React.ReactNode> = {
  '/': <DashboardPage />,
  '/crm': <CrmPage />,
  '/clientes': <ClientesPage />,
  '/propostas': <PropostasPage />,
  '/projetos': <ProjetosPage />,
  '/tarefas': <TarefasPage />,
  '/agenda': <AgendaPage />,
  '/timesheet': <TimesheetPage />,
  '/briefings': <BriefingsPage />,
  '/trafego': <TrafegoPage />,
  '/criativos': <CriativosPage />,
  '/financeiro': <FinanceiroPage />,
  '/contratos': <ContratosPage />,
  '/comunicacao': <ComunicacaoPage />,
  '/automacoes': <AutomacoesPage />,
  '/whatsapp': <WhatsAppPage />,
  '/relatorios': <RelatoriosPage />,
  '/configuracoes': <ConfiguracoesPage />,
}

export function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Carregando />}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/redefinir-senha" element={<ResetPasswordPage />} />
          {/* link do cliente: público, protegido pelo token no fragmento (#) */}
          <Route path="/aprovacao" element={<AprovacaoPublicaPage />} />
          <Route path="/proposta" element={<PropostaPublicaPage />} />
          <Route path="/assinatura" element={<AssinaturaPublicaPage />} />
          <Route path="/formulario" element={<FormularioPublicoPage />} />
          {/* Portal do Cliente: login próprio dos contatos do cliente, fora do sistema interno */}
          <Route path="/portal" element={<PortalPage />} />
          <Route element={<RequireAuth />}>
            <Route element={<AppLayout />}>
              {NAV.map((item) => (
                <Route key={item.url} path={item.url} element={
                    item.permissao && TELAS[item.url] ? <RequirePermission permissao={item.permissao}>{TELAS[item.url]}</RequirePermission> : TELAS[item.url] ?? <EmConstrucaoPage />
                  } />
              ))}
              <Route path="/clientes/:id" element={<ClienteDetalhePage />} />
              <Route path="*" element={<NaoEncontradoPage />} />
            </Route>
          </Route>
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
