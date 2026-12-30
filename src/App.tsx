import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import * as React from 'react';
import { AuthProvider, useAuth } from '@/contexts/AuthContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { AuthGuard, PublicGuard, OnboardingGuard, PlanGuard } from '@/components/common/AuthGuard';
import { HomePage } from '@/pages/HomePage';
import { LoginPage } from '@/pages/auth/LoginPage';
import { RegisterPage } from '@/pages/auth/RegisterPage';
import { OnboardingPage } from '@/pages/OnboardingPage';
import { BusinessPage } from '@/pages/BusinessPage';
import { BusinessNotFoundPage } from '@/pages/BusinessNotFoundPage';
import { ResetPasswordPage } from '@/pages/auth/ResetPasswordPage';
import { PrivacidadPage } from '@/pages/PrivacidadPage';
import { AgendaPage } from '@/pages/dashboard/agenda/AgendaPage';
import { DashboardServices } from '@/pages/dashboard/DashboardServices';
import { DashboardClients } from '@/pages/dashboard/DashboardClients';
import { DashboardHours } from '@/pages/dashboard/DashboardHours';
import { DashboardTeam } from '@/pages/dashboard/DashboardTeam';
import { TodosPage } from '@/pages/TodosPage';
import { DashboardEconomy } from '@/pages/dashboard/DashboardEconomy';
import { SubscriptionsPage } from '@/pages/dashboard/SubscriptionsPage';
import { DashboardSettings } from '@/pages/dashboard/DashboardSettings';
import { PosPage } from '@/pages/almacenes/PosPage';

// Wrapper: every dashboard page sits behind AuthGuard + PlanGuard
function ProtectedDashboard({ children }: { children: React.ReactNode }) {
  return (
    <AuthGuard>
      <PlanGuard>
        {children}
      </PlanGuard>
    </AuthGuard>
  );
}

// Component that redirects from ?_route= query param to the actual path
function RouteRedirector() {
  const navigate = useNavigate();
  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const route = params.get('_route');
    if (route) {
      // Defer navigation to next microtask to avoid React 310 error
      // (Cannot update a component while rendering a different component)
      setTimeout(() => {
        navigate(route, { replace: true });
      }, 10);
    }
  }, [navigate]);
  return null;
}

// Legacy /dashboard/* → rutas planas (el prefijo vivía en el mismo nivel
// que /:slug; ahora las secciones son rutas top-level). /dashboard solo →
// /agenda. Query string se conserva (?appointment=... desde Economía).
function LegacyDashboardRedirect() {
  const location = useLocation();
  const rest = location.pathname.replace(/^\/dashboard\/?/, '');
  return <Navigate to={`${rest ? `/${rest}` : '/agenda'}${location.search}`} replace />;
}

// El tipo del negocio activo elige la interfaz: almacenes → /almacenes;
// el resto → /agenda. En cualquier host (un negocio de almacenes nunca debe
// verse dentro de la interfaz de agenda y viceversa).
function TypeHostRedirect() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  React.useEffect(() => {
    if (!user) return;
    const biz = user.businesses?.find((b) => b.businessId === user.businessId);
    if (!biz) return;
    const isAlm = biz.productCode === 'almacenes';
    if (isAlm && location.pathname === '/agenda') {
      navigate('/almacenes', { replace: true });
    } else if (isAlm && location.pathname === '/tareas') {
      // Tareas vive dentro del POS de almacenes (pestaña), no suelta.
      navigate('/almacenes?tareas=1', { replace: true });
    } else if (!isAlm && location.pathname === '/almacenes') {
      navigate('/agenda', { replace: true });
    }
  }, [user, location.pathname, navigate]);
  return null;
}

function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <RouteRedirector />
          <TypeHostRedirect />
          <Routes>
          {/* Public routes */}
          <Route path="/" element={<HomePage />} />
          <Route path="/login" element={
            <PublicGuard>
              <LoginPage />
            </PublicGuard>
          } />
          <Route path="/register" element={
            <PublicGuard>
              <RegisterPage />
            </PublicGuard>
          } />
          <Route path="/onboarding" element={
            <OnboardingGuard>
              <OnboardingPage />
            </OnboardingGuard>
          } />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/privacidad" element={<PrivacidadPage />} />
          <Route path="/:slug/not-found" element={<BusinessNotFoundPage />} />
          <Route path="/:slug" element={<BusinessPage />} />

          {/* Panel — rutas planas (antes vivían bajo /dashboard/) */}
          <Route path="/agenda" element={
            <ProtectedDashboard>
              <AgendaPage />
            </ProtectedDashboard>
          } />
          <Route path="/services" element={
            <ProtectedDashboard>
              <DashboardServices />
            </ProtectedDashboard>
          } />
          <Route path="/clients" element={
            <ProtectedDashboard>
              <DashboardClients />
            </ProtectedDashboard>
          } />
          <Route path="/hours" element={
            <ProtectedDashboard>
              <DashboardHours />
            </ProtectedDashboard>
          } />
          <Route path="/team" element={
            <ProtectedDashboard>
              <DashboardTeam />
            </ProtectedDashboard>
          } />
          <Route path="/tareas" element={
            <ProtectedDashboard>
              <TodosPage />
            </ProtectedDashboard>
          } />
          <Route path="/subscriptions" element={
            <ProtectedDashboard>
              <SubscriptionsPage />
            </ProtectedDashboard>
          } />
          <Route path="/economy" element={
            <ProtectedDashboard>
              <DashboardEconomy />
            </ProtectedDashboard>
          } />
          <Route path="/settings" element={
            <ProtectedDashboard>
              <DashboardSettings />
            </ProtectedDashboard>
          } />
          {/* Neudi Almacenes (subdominio almacen.neudiweb.com y ruta /almacenes) */}
          <Route path="/almacenes" element={
            <ProtectedDashboard>
              <PosPage />
            </ProtectedDashboard>
          } />
          {/* Legacy: bookmarks y links viejos /dashboard/* → ruta nueva */}
          <Route path="/dashboard/*" element={<LegacyDashboardRedirect />} />
          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

export default App;
