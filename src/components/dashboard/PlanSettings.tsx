import * as React from 'react';
import {
  getProductAccesses,
  createSubscriptionPayment,
  daysUntil,
  type ProductAccess,
} from '@/services/subscriptionService';

interface Props {
  businessId: string;
  role: 'OWNER' | 'ADMIN' | 'STAFF' | undefined;
}

type AccessKind = 'trial' | 'active' | 'grace' | 'expired';

/** Estado efectivo del acceso (mismo criterio que has_product_access). */
function accessState(a: ProductAccess, now = Date.now()): AccessKind {
  const GRACE_MS = 3 * 86_400_000; // grace de 3 días tras valid_until
  // El plan pago pisa al trial: si valid_until sigue vigente, el estado es
  // activo aunque trial_until también esté en el futuro (p. ej. backfill).
  if (a.validUntil) {
    const valid = new Date(a.validUntil).getTime();
    if (valid > now) return 'active';
    if (valid + GRACE_MS > now) return 'grace';
  }
  if (a.trialUntil && new Date(a.trialUntil).getTime() > now) return 'trial';
  return 'expired';
}

function formatDate(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Intl.DateTimeFormat('es-AR', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
      timeZone: 'America/Argentina/Buenos_Aires',
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/**
 * Sección "Plan / Suscripción" de Configuración (Fase A3 — plan-pagos.md v5
 * §4.6): estado del acceso por producto (prueba / activo / grace / vencido),
 * precio y botón de activación. Solo el OWNER puede pagar la suscripción
 * (el servidor lo valida de nuevo en mp-create-subscription).
 * Responsive ≥460px y 100% vía tokens de tema (clases ed-*).
 */
export function PlanSettings({ businessId, role: userRole }: Props) {
  const [accesses, setAccesses] = React.useState<ProductAccess[] | null>(null);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [payingCode, setPayingCode] = React.useState<string | null>(null);
  const [payError, setPayError] = React.useState<string | null>(null);

  const canPay = userRole === 'OWNER';

  const load = React.useCallback(async () => {
    const { accesses: list, error } = await getProductAccesses(businessId);
    setAccesses(list);
    setLoadError(error ?? null);
  }, [businessId]);

  React.useEffect(() => {
    load();
  }, [load]);

  const handlePay = async (a: ProductAccess) => {
    if (payingCode) return;
    setPayingCode(a.productCode);
    setPayError(null);
    const result = await createSubscriptionPayment(businessId, a.productCode);
    if (result.success && result.initPoint) {
      window.location.href = result.initPoint;
      return; // sale hacia el checkout de MP
    }
    setPayError(result.error ?? 'No pudimos iniciar el pago. Intentá de nuevo.');
    setPayingCode(null);
  };

  if (!accesses && !loadError) {
    // Mientras carga, no mostramos nada (la sección es chico).
    return null;
  }

  return (
    <div className="mb-10 max-w-2xl">
      <h2 className="ed-section-label mb-4">Plan / Suscripción</h2>

      <div className="ed-card p-6 space-y-5">
        {loadError && (
          <p className="text-xs" style={{ color: 'var(--color-error-ink, #b91c1c)' }}>
            {loadError}
          </p>
        )}

        {(accesses ?? []).map((a) => {
          const kind = accessState(a);
          const priceLabel =
            a.priceArs != null ? `$ ${a.priceArs.toLocaleString('es-AR')}` : null;

          const badge =
            kind === 'trial' ? (
              <span
                className="shrink-0 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full"
                style={{
                  color: 'var(--color-warning-ink, #92400e)',
                  background: 'color-mix(in srgb, var(--color-warning-fill, #f59e0b) 12%, transparent)',
                  border: '1px solid color-mix(in srgb, var(--color-warning-fill, #f59e0b) 30%, transparent)',
                }}
              >
                Prueba
              </span>
            ) : kind === 'active' ? (
              <span
                className="shrink-0 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full"
                style={{
                  color: 'var(--color-accent-ink, var(--color-accent-700))',
                  background: 'var(--ed-accent-tint)',
                  border: '1px solid color-mix(in srgb, var(--color-accent-fill) 28%, transparent)',
                }}
              >
                Activo ✓
              </span>
            ) : kind === 'grace' ? (
              <span
                className="shrink-0 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full"
                style={{
                  color: 'var(--color-warning-ink, #92400e)',
                  background: 'color-mix(in srgb, var(--color-warning-fill, #f59e0b) 12%, transparent)',
                  border: '1px solid color-mix(in srgb, var(--color-warning-fill, #f59e0b) 30%, transparent)',
                }}
              >
                Grace
              </span>
            ) : (
              <span
                className="shrink-0 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full"
                style={{
                  color: 'var(--ed-muted)',
                  background: 'var(--ed-paper-deep, rgba(0,0,0,0.04))',
                  border: '1px solid var(--ed-hairline, rgba(0,0,0,0.08))',
                }}
              >
                Vencido
              </span>
            );

          const detail =
            kind === 'trial'
              ? `Prueba gratis — te quedan ${daysUntil(a.trialUntil)} días.`
              : kind === 'active'
                ? `Plan pago activo hasta el ${formatDate(a.validUntil)}.`
                : kind === 'grace'
                  ? `Venció el ${formatDate(a.validUntil)} — tenés acceso hasta el ${formatDate(
                      a.validUntil
                        ? new Date(new Date(a.validUntil).getTime() + 3 * 86_400_000).toISOString()
                        : null
                    )} (grace de 3 días).`
                  : 'El acceso venció. Activá tu plan para seguir usando el producto.';

          return (
            <div key={a.productCode} className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
                  {a.productName ?? a.productCode}
                  {priceLabel && (
                    <span className="font-normal" style={{ color: 'var(--ed-muted)' }}>
                      {' '}— {priceLabel}/mes
                    </span>
                  )}
                </p>
                {badge}
              </div>

              <p className="text-xs leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
                {detail}
              </p>

              {canPay && kind !== 'active' && kind !== 'grace' && (
                <button
                  type="button"
                  onClick={() => handlePay(a)}
                  disabled={payingCode !== null}
                  className="ed-btn"
                >
                  {payingCode === a.productCode
                    ? 'Conectando con Mercado Pago…'
                    : `Activar por ${priceLabel ?? '—'}/mes`}
                </button>
              )}
            </div>
          );
        })}

        {!loadError && (accesses ?? []).length === 0 && (
          <p className="text-xs leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
            Este negocio todavía no tiene productos Neudi asignados.
          </p>
        )}

        {payError && (
          <p className="text-xs" role="alert" style={{ color: 'var(--color-error-ink, #b91c1c)' }}>
            {payError}
          </p>
        )}

        <p className="text-xs leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
          La suscripción se paga con la cuenta de Mercado Pago de Neudi y se renueva cada 30 días.
          Solo el dueño puede activarla.
        </p>
      </div>
    </div>
  );
}