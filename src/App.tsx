import { BrowserRouter, Routes, Route, Navigate, useNavigate } from 'react-router-dom';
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
import { DashboardSettings } from '@/pages/dashboard/DashboardSettings';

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

function App() {
  return (
    <BrowserRouter basename="/neudi">
      <ThemeProvider>
        <AuthProvider>
          <RouteRedirector />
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

          {/* Dashboard routes */}
          <Route path="/dashboard" element={
            <ProtectedDashboard>
              <Navigate to="agenda" replace />
            </ProtectedDashboard>
          } />
          <Route path="/dashboard/agenda" element={
            <ProtectedDashboard>
              <AgendaPage />
            </ProtectedDashboard>
          } />
          {/* Legacy route kept as a redirect for bookmarks */}
          <Route path="/dashboard/agenda-prueba" element={
            <ProtectedDashboard>
              <Navigate to="/dashboard/agenda" replace />
            </ProtectedDashboard>
          } />
          <Route path="/dashboard/services" element={
            <ProtectedDashboard>
              <DashboardServices />
            </ProtectedDashboard>
          } />
          <Route path="/dashboard/clients" element={
            <ProtectedDashboard>
              <DashboardClients />
            </ProtectedDashboard>
          } />
          <Route path="/dashboard/hours" element={
            <ProtectedDashboard>
              <DashboardHours />
            </ProtectedDashboard>
          } />
          <Route path="/dashboard/team" element={
            <ProtectedDashboard>
              <DashboardTeam />
            </ProtectedDashboard>
          } />
          <Route path="/dashboard/economy" element={
            <ProtectedDashboard>
              <DashboardEconomy />
            </ProtectedDashboard>
          } />
          <Route path="/dashboard/settings" element={
            <ProtectedDashboard>
              <DashboardSettings />
            </ProtectedDashboard>
          } />
          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  );
}

export default App;
