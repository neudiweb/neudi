import * as React from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { LoadingSpinner } from '@/components/common/States';
import { roleLabel } from '@/services/teamService';
import { createSubscriptionPayment, daysUntil } from '@/services/subscriptionService';

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { user, isLoading, onboardingRequired } = useAuth();
  const navigate = useNavigate();

  React.useEffect(() => {
    if (!isLoading) {
      if (!user && !onboardingRequired) {
        navigate('/login', { replace: true });
      } else if (onboardingRequired) {
        navigate('/onboarding', { replace: true });
      }
    }
  }, [user, isLoading, onboardingRequired, navigate]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!user && !onboardingRequired) return null;
  if (onboardingRequired) return null;

  return <>{children}</>;
}

export function PlanGuard({ children }: { children: React.ReactNode }) {
  const { hasProAccess, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!hasProAccess) {
    return <FreeAccessScreen />;
  }

  return <>{children}</>;
}

/**
 * Pantalla de acceso bloqueado (Fase A3): el negocio no tiene acceso al
 * producto (trial vencido o plan no paga). Muestra el estado (prueba en
 * curso con countdown / prueba terminada / plan vencido), el botón de
 * activación con el precio del producto (SOLO el dueño puede pagar) y el
 * retorno de Mercado Pago (?status=success|pending|failure en la URL).
 */
function FreeAccessScreen() {
  const { logout, user, switchBusiness, isLoading, reloadAuth } = useAuth();
  const [searchParams] = useSearchParams();
  const [switchingTo, setSwitchingTo] = React.useState<string | null>(null);
  const [paying, setPaying] = React.useState(false);
  const [payError, setPayError] = React.useState<string | null>(null);
  const [confirming, setConfirming] = React.useState(false);

  const businesses = user?.businesses ?? [];
  const canSwitch = businesses.length > 1;

  const activeBiz = user
    ? businesses.find((b) => b.businessId === user.businessId)
    : undefined;
  const productName = activeBiz?.productName ?? 'Neudi Agenda';
  const productCode = activeBiz?.productCode ?? 'agenda';
  const priceArs = activeBiz?.priceArs ?? null;
  const priceLabel = priceArs != null ? `$ ${priceArs.toLocaleString('es-AR')}` : null;
  const isOwner = activeBiz?.role === 'OWNER';

  // Estado del acceso: prueba en curso / prueba terminada / plan vencido.
  const now = Date.now();
  const inTrial =
    !!activeBiz?.trialUntil && new Date(activeBiz.trialUntil).getTime() > now;
  const trialDaysLeft = inTrial ? daysUntil(activeBiz!.trialUntil!, now) : 0;
  const hadTrial = !!activeBiz?.trialUntil;

  const paymentStatus = searchParams.get('status');

  // Volvimos de MP con status=success: el webhook puede tardar unos
  // segundos en extender el acceso. Reconsultamos la sesión cada 3s
  // (hasta ~30s); en cuanto hasProAccess cambie, PlanGuard desmonta esto.
  React.useEffect(() => {
    if (paymentStatus !== 'success' || !user || user.hasProAccess) return;
    let stopped = false;
    let tries = 0;
    setConfirming(true);
    (async () => {
      while (!stopped && tries < 10) {
        tries++;
        await new Promise((r) => setTimeout(r, 3000));
        if (stopped) return;
        const loaded = await reloadAuth();
        if (loaded.user?.hasProAccess) return; // PlanGuard toma el control
      }
      if (!stopped) setConfirming(false);
    })();
    return () => {
      stopped = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentStatus]);

  const handleActivate = async () => {
    if (!user || paying) return;
    setPaying(true);
    setPayError(null);
    const result = await createSubscriptionPayment(user.businessId, productCode);
    if (result.success && result.initPoint) {
      // Redirección al checkout de Mercado Pago (sale de la SPA).
      window.location.href = result.initPoint;
      return;
    }
    setPayError(result.error ?? 'No pudimos iniciar el pago. Intentá de nuevo.');
    setPaying(false);
  };

  const handleSwitch = async (businessId: string) => {
    setSwitchingTo(businessId);
    await switchBusiness(businessId);
    // switchBusiness guarda la preferencia y recarga la página;
    // si el negocio destino tiene acceso, el usuario entra directo.
    setSwitchingTo(null);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-[var(--color-bg-primary)] via-[var(--color-bg-surface)] to-accent-50/30 px-4 py-8">
      <div className="w-full max-w-md">
        <div className="text-center mb-8">
          <Link to="/" className="inline-block">
            <h1 className="text-2xl font-bold tracking-tight text-[var(--color-text-primary)]">Neudi</h1>
          </Link>
        </div>

        <div className="bg-[var(--color-bg-surface)] border border-[var(--color-border-primary)] rounded-xl shadow-sm p-6 sm:p-8 space-y-6">
          <div className="text-center space-y-4">
            <div className="w-16 h-16 mx-auto rounded-full bg-accent-500/10 flex items-center justify-center">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="var(--color-accent-500)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>

            <div>
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)]">
                {paymentStatus === 'success' && confirming
                  ? 'Confirmando tu pago…'
                  : inTrial
                    ? `Prueba de ${productName} en curso`
                    : hadTrial
                      ? `Tu prueba de ${productName} terminó`
                      : 'Tu plan de Neudi está vencido'}
              </h2>

              {paymentStatus === 'success' && confirming ? (
                <p className="text-sm text-[var(--color-text-secondary)] mt-2 leading-relaxed">
                  Estamos confirmando el pago con Mercado Pago. En un momento tu acceso se activa solo.
                </p>
              ) : paymentStatus === 'success' ? (
                <p className="text-sm text-[var(--color-text-secondary)] mt-2 leading-relaxed">
                  Si el pago se acreditó, tu acceso se activa en unos minutos. Probá recargando la página.
                </p>
              ) : paymentStatus === 'pending' ? (
                <p className="text-sm text-[var(--color-text-secondary)] mt-2 leading-relaxed">
                  Tu pago quedó pendiente de acreditación (puede tardar hasta 24hs).
                  Te avisamos con una notificación cuando se confirme.
                </p>
              ) : paymentStatus === 'failure' ? (
                <p className="text-sm text-[var(--color-text-secondary)] mt-2 leading-relaxed">
                  No pudimos completar el pago. Podés intentar de nuevo cuando quieras.
                </p>
              ) : inTrial ? (
                <p className="text-sm text-[var(--color-text-secondary)] mt-2 leading-relaxed">
                  Te quedan{' '}
                  <strong className="text-[var(--color-text-primary)]">
                    {trialDaysLeft} {trialDaysLeft === 1 ? 'día' : 'días'}
                  </strong>{' '}
                  de prueba gratis de {productName}. Cuando termine, activá tu plan para seguir usándolo sin cortes.
                </p>
              ) : (
                <p className="text-sm text-[var(--color-text-secondary)] mt-2 leading-relaxed">
                  Activá tu plan para seguir usando {productName} con todas sus funciones.
                </p>
              )}
            </div>
          </div>

          {/* Acción de activación (solo el dueño puede pagar la suscripción) */}
          {isOwner ? (
            <div className="space-y-3">
              <button
                type="button"
                onClick={handleActivate}
                disabled={paying || confirming}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-accent-500 hover:bg-accent-600 disabled:opacity-60 disabled:cursor-default text-white text-sm font-semibold px-4 py-3 transition-colors"
              >
                {paying ? (
                  <>
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="animate-spin">
                      <path d="M21 12a9 9 0 11-6.219-8.56" strokeLinecap="round" />
                    </svg>
                    Conectando con Mercado Pago…
                  </>
                ) : (
                  <>
                    Activar {productName}
                    {priceLabel && <span className="opacity-90">— {priceLabel}/mes</span>}
                  </>
                )}
              </button>
              <p className="text-xs text-center text-[var(--color-text-secondary)]">
                Pago seguro con Mercado Pago · tarjeta, dinero en cuenta y más.
                Se renueva cada 30 días; podés cancelarlo cuando quieras.
              </p>
              {payError && (
                <p className="text-xs text-center text-[var(--color-error-ink, #b91c1c)]" role="alert">
                  {payError}
                </p>
              )}
            </div>
          ) : (
            <p className="text-sm text-center text-[var(--color-text-secondary)]">
              Solo el dueño del negocio puede activar la suscripción.
              Pedile que entre con su cuenta para activar {productName}.
            </p>
          )}

          {canSwitch && (
            <div className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
                  Cambiar de negocio
                </h3>
                <p className="text-xs text-[var(--color-text-secondary)] mt-0.5">
                  Tenés más de un negocio. Si otro ya tiene acceso activo, cambiá a él para seguir usando Neudi.
                </p>
              </div>

              <ul className="space-y-2" role="list">
                {businesses.map((biz) => {
                  const isCurrent = biz.businessId === user?.businessId;
                  const isSwitchingHere = switchingTo === biz.businessId;
                  const initial = (biz.name?.[0] ?? '?').toUpperCase();
                  return (
                    <li key={biz.businessId}>
                      <button
                        type="button"
                        onClick={() => handleSwitch(biz.businessId)}
                        disabled={isCurrent || isSwitchingHere || isLoading}
                        aria-current={isCurrent ? 'true' : undefined}
                        className={`w-full flex items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors disabled:cursor-default ${
                          isCurrent
                            ? 'border-[var(--color-border-primary)] bg-accent-500/10'
                            : 'border-[var(--color-border-primary)] hover:border-[var(--color-accent-500)] hover:bg-accent-500/5 disabled:opacity-50'
                        }`}
                      >
                        <span className="w-9 h-9 shrink-0 rounded-full bg-accent-500/10 text-[var(--color-accent-600)] flex items-center justify-center text-sm font-semibold">
                          {initial}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-medium text-[var(--color-text-primary)] truncate">
                            {biz.name}
                          </span>
                          <span className="block text-xs text-[var(--color-text-secondary)]">
                            {roleLabel(biz.role)} · {biz.hasAccess ? 'Acceso activo' : 'Sin acceso'}
                          </span>
                        </span>
                        {isCurrent ? (
                          <span className="shrink-0 text-[10px] font-bold uppercase tracking-widest text-[var(--color-accent-600)]">
                            Actual
                          </span>
                        ) : isSwitchingHere ? (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 animate-spin text-[var(--color-text-secondary)]">
                            <path d="M21 12a9 9 0 11-6.219-8.56" strokeLinecap="round" />
                          </svg>
                        ) : (
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0 text-[var(--color-text-secondary)]">
                            <polyline points="9 18 15 12 9 6" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          <div className="pt-2">
            <button
              type="button"
              onClick={() => {
                logout();
              }}
              className="w-full text-sm text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] inline-flex items-center justify-center gap-1.5 py-2 transition-colors"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" strokeLinecap="round" strokeLinejoin="round" />
                <polyline points="16 17 21 12 16 7" strokeLinecap="round" strokeLinejoin="round" />
                <line x1="21" y1="12" x2="9" y2="12" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Cerrar sesión
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PublicGuard({ children }: { children: React.ReactNode }) {
  const { user, isLoading, onboardingRequired } = useAuth();
  const navigate = useNavigate();

  React.useEffect(() => {
    if (!isLoading) {
      // After a successful sign-up, allow the user to reach OnboardingPage
      // so they can create their business. The sessionStorage flag is set
      // by RegisterPage and cleared by OnboardingPage after showing the popup.
      const justRegistered =
        typeof window !== 'undefined' &&
        sessionStorage.getItem('register_success');
      if (justRegistered) return;
      if (user) {
        navigate('/dashboard', { replace: true });
      } else if (onboardingRequired) {
        navigate('/onboarding', { replace: true });
      }
    }
  }, [user, isLoading, onboardingRequired, navigate]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  // Allow users who just registered to reach RegisterPage so the success
  // flow can complete. The flag is set by RegisterPage before calling register()
  // and cleared by OnboardingPage after showing the popup.
  const justRegistered =
    typeof window !== 'undefined' &&
    sessionStorage.getItem('register_success');
  if (justRegistered) return <>{children}</>;

  if (user || onboardingRequired) return null;

  return <>{children}</>;
}

export function OnboardingGuard({ children }: { children: React.ReactNode }) {
  const { user, isLoading, onboardingRequired } = useAuth();
  const navigate = useNavigate();

  React.useEffect(() => {
    if (!isLoading) {
      // Solo redirige si no hay sesión Y no se está esperando onboarding.
      // Un usuario logueado (con o sin negocio) puede estar acá:
      // - Sin negocio: crea el suyo o espera que lo agreguen a uno.
      // - Con negocio (llega desde "Crear mi negocio"): crea un segundo negocio.
      if (!user && !onboardingRequired) {
        navigate('/login', { replace: true });
      }
    }
  }, [user, isLoading, onboardingRequired, navigate]);

  if (isLoading) {
    return (
      <div className="flex items-center justify-center min-h-screen">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (!user && !onboardingRequired) return null;

  return <>{children}</>;
}
