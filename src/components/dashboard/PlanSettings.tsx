import * as React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  getProductAccesses,
  createSubscriptionPayment,
  daysUntil,
  type ProductAccess,
} from '@/services/subscriptionService';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';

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
  // Link de checkout generado: se ofrece QR (pagar desde el celular) o
  // redirección directa (pagar desde esta PC). Mismo link, mismos precios.
  const [payLink, setPayLink] = React.useState<{
    initPoint: string;
    amount: number;
    productName: string;
  } | null>(null);

  const canPay = userRole === 'OWNER';

  useModalBackGesture(payLink !== null, () => setPayLink(null));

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
      setPayingCode(null);
      setPayLink({
        initPoint: result.initPoint,
        amount: result.amount ?? 0,
        productName: a.productName ?? a.productCode,
      });
      return;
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

      {payLink && (
        <>
          <div
            className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
            onClick={() => setPayLink(null)}
          />
          <div className="fixed inset-x-4 bottom-8 z-[60] sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:w-full sm:max-w-sm">
            <div className="rounded-3xl border border-[var(--ed-hairline)] bg-[var(--ed-surface)] shadow-2xl overflow-hidden">
              <div className="p-6 text-center">
                <h3 className="text-base font-semibold text-[var(--ed-ink)] mb-1">
                  Pagar suscripción
                </h3>
                <p className="text-sm text-[var(--ed-muted)] mb-4">
                  {payLink.productName} — $ {payLink.amount.toLocaleString('es-AR')}/mes
                </p>

                <div
                  className="inline-block bg-white p-3 rounded-2xl mb-3"
                  style={{ boxShadow: 'var(--ed-shadow-sm, 0 1px 3px rgba(0,0,0,0.1))' }}
                >
                  <QRCodeSVG
                    value={payLink.initPoint}
                    size={168}
                    level="M"
                    bgColor="#FFFFFF"
                    fgColor="#111827"
                  />
                </div>
                <p className="text-xs text-[var(--ed-muted)] mb-5">
                  Escaneá el QR con la cámara del celular para pagar con Mercado Pago.
                </p>

                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setPayLink(null)}
                    className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-semibold text-[var(--ed-ink-soft)] bg-[var(--ed-surface-hover)] border-2 border-[var(--ed-hairline)] hover:bg-[var(--ed-paper-deep)] transition-colors active:scale-[0.97]"
                  >
                    Cerrar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      window.location.href = payLink.initPoint;
                    }}
                    className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors active:scale-[0.97]"
                  >
                    Pagar en esta PC
                  </button>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}