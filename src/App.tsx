import { BrowserRouter, Routes, Route, Navigate, useNavigate, useLocation } from 'react-router-dom';
import * as React from 'react';
import { AuthProvider } from '@/contexts/AuthContext';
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
import { DashboardEconomy } from '@/pages/dashboard/DashboardEconomy';
import { SubscriptionsPage } from '@/pages/dashboard/SubscriptionsPage';
import { DashboardSettings } from '@/pages/dashboard/DashboardSettings';
import { AlmacenesPage } from '@/pages/almacenes/AlmacenesPage';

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

// En el subdominio almacenes.neudiweb.com, la entrada es el módulo
// Almacenes (mismo build que agenda; agenda.neudiweb.com no se ve afectado).
function AlmacenesHostRedirect() {
  const location = useLocation();
  if (
    window.location.hostname === 'almacenes.neudiweb.com' &&
    !location.pathname.startsWith('/almacenes')
  ) {
    return <Navigate to="/almacenes" replace />;
  }
  return null;
}

function App() {
  return (
    <BrowserRouter>
      <ThemeProvider>
        <AuthProvider>
          <RouteRedirector />
          <AlmacenesHostRedirect />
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
          {/* Neudi Almacenes (entrada del subdominio almacenes.neudiweb.com) */}
          <Route path="/almacenes" element={
            <AuthGuard>
              <AlmacenesPage />
            </AuthGuard>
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
