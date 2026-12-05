import * as React from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { LoadingSpinner } from '@/components/common/States';

export function OnboardingPage() {
  const [businessName, setBusinessName] = React.useState('');
  const [error, setError] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const { createBusiness, reloadAuth, user, pendingEmail } = useAuth();
  const navigate = useNavigate();

  // Estado "esperando invitación" (usuario logueado sin negocio)
  const [isRefreshing, setIsRefreshing] = React.useState(false);
  const [notYetMessage, setNotYetMessage] = React.useState(false);

  // Sin negocio: puede esperar que lo agreguen o crear el suyo.
  const isWaiting = !user;

  const slugPreview = businessName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessName.trim()) {
      setError('Ingresá el nombre del negocio.');
      return;
    }
    setIsSubmitting(true);
    setError('');
    const result = await createBusiness(businessName.trim());
    setIsSubmitting(false);
    if (result.error) {
      setError(result.error);
      return;
    }
    navigate('/dashboard');
  };

  const handleRefreshMembership = async () => {
    setIsRefreshing(true);
    setNotYetMessage(false);
    const result = await reloadAuth();
    setIsRefreshing(false);
    if (result.user) {
      navigate('/dashboard');
    } else {
      setNotYetMessage(true);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[var(--color-bg-primary)] via-[var(--color-bg-surface)] to-accent-50/30 px-4 py-8">
      <div className="w-full max-w-md space-y-4">
        {/* Logo */}
        <div className="text-center mb-2">
          <Link to="/" className="inline-block">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--color-text-primary)]">Neudi</h1>
          </Link>
          <p className="text-sm text-[var(--color-text-secondary)] mt-1">
            {isWaiting ? 'Tu cuenta está lista' : 'Crear un negocio nuevo'}
          </p>
        </div>

        {/* Waiting card — solo para cuentas sin negocio */}
        {isWaiting && (
          <div className="bg-[var(--color-bg-surface)] border border-[var(--color-border-primary)] rounded-xl shadow-sm p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-full bg-accent-500/10 flex items-center justify-center shrink-0">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="text-accent-500">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </div>
              <div>
                <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">
                  ¿Te agregaron a un negocio?
                </h2>
                <p className="text-xs text-[var(--color-text-secondary)] mt-1 leading-relaxed">
                  Cuando el dueño te agregue con tu email, vas a poder entrar con tu cuenta y ver la agenda.
                </p>
                {pendingEmail && (
                  <p className="text-xs text-[var(--color-text-secondary)] mt-2">
                    Tu email:{' '}
                    <span className="font-medium text-[var(--color-text-primary)]">{pendingEmail}</span>
                  </p>
                )}
              </div>
            </div>

            <Button
              type="button"
              variant="secondary"
              className="w-full"
              disabled={isRefreshing}
              onClick={() => void handleRefreshMembership()}
            >
              {isRefreshing ? <LoadingSpinner size="sm" /> : 'Ya me agregaron — Entrar'}
            </Button>

            {notYetMessage && (
              <p className="text-xs text-[var(--color-text-secondary)] bg-[var(--color-bg-surface-hover)] border border-[var(--color-border-primary)] rounded-lg px-3 py-2.5 leading-relaxed">
                Todavía no aparecés en ningún negocio. Pedile al dueño que te agregue con este email y volvé a intentar.
              </p>
            )}
          </div>
        )}

        {/* Business creation card */}
        <div className="bg-[var(--color-bg-surface)] border border-[var(--color-border-primary)] rounded-xl shadow-sm p-6 sm:p-8 space-y-5">
          <div>
            <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">
              {isWaiting ? '¿O preferís crear tu propio negocio?' : 'Nombre del negocio'}
            </h2>
            <p className="text-xs text-[var(--color-text-secondary)] mt-1 leading-relaxed">
              {isWaiting
                ? 'Creá tu negocio y administrá tus turnos vos mismo.'
                : 'Podés administrar varios negocios y alternar entre ellos desde el panel.'}
            </p>
          </div>

          {error && (
            <div className="flex items-center gap-2 text-sm text-red-500 bg-[var(--color-danger-50)] border border-[var(--color-danger-100)] rounded-lg px-4 py-3">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 mt-0.5">
                <circle cx="12" cy="12" r="10" />
                <path d="M12 8v4" strokeLinecap="round" />
                <path d="M12 16h.01" strokeLinecap="round" />
              </svg>
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <Input
              id="businessName"
              type="text"
              label="Nombre del negocio"
              placeholder="Peluquería Juan"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              autoComplete="organization"
            />

            {/* Slug preview */}
            <div>
              <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-1.5">
                Identificador público
              </label>
              <div className="w-full px-3 py-2 bg-[var(--color-bg-surface-hover)] border border-[var(--color-border-primary)] rounded-lg text-sm text-[var(--color-text-secondary)]">
                neudi.app/{slugPreview || 'nombre-negocio'}
              </div>
              <p className="text-xs text-[var(--color-text-secondary)] mt-1.5">
                Se genera automáticamente a partir del nombre
              </p>
            </div>

            {/* Default settings */}
            <div className="space-y-2 bg-[var(--color-bg-surface-hover)] border border-[var(--color-border-primary)] rounded-lg p-3">
              <p className="text-xs font-medium text-[var(--color-text-secondary)] uppercase tracking-wider mb-2">
                Configuración por defecto
              </p>
              <div className="flex items-center justify-between text-sm">
                <span className="text-[var(--color-text-secondary)]">Zona horaria</span>
                <span className="text-[var(--color-text-primary)] font-medium">America/Argentina/Buenos_Aires</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-[var(--color-text-secondary)]">Moneda</span>
                <span className="text-[var(--color-text-primary)] font-medium">ARS ($)</span>
              </div>
            </div>

            <Button type="submit" className="w-full btn-lg" disabled={isSubmitting}>
              {isSubmitting ? <LoadingSpinner size="sm" /> : 'Crear negocio'}
            </Button>
          </form>

          {/* Back link */}
          <div className="text-center mt-4">
            {user ? (
              <Link to="/dashboard" className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] inline-flex items-center gap-1.5">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M19 12H5" strokeLinecap="round" />
                  <path d="M12 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Volver al panel
              </Link>
            ) : (
              <Link to="/" className="text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] inline-flex items-center gap-1.5">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M19 12H5" strokeLinecap="round" />
                  <path d="M12 19l-7-7 7-7" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Volver al inicio
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}