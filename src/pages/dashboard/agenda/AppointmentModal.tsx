import * as React from 'react';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { formatDate } from '@/utils/dateTime';
import type { AppointmentStatusLower, SelectedAppointment } from '@/types/index';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { createDepositPaymentLink, markDepositPaidByTransfer } from '@/services/appointmentService';
import { buildGoogleCalendarUrl } from '@/utils/googleCalendar';
import { ApStatusBadge } from './shared';

interface AppointmentModalProps {
  appointment: SelectedAppointment;
  bizTimezone: string;
  /** Id del negocio (para comprobar la conexión de Mercado Pago). */
  businessId?: string | null;
  /** Nombre del negocio (para el evento de Google Calendar). */
  businessName?: string | null;
  /** Si el negocio aceptó cobros con Mercado Pago. */
  mpEnabled?: boolean;
  /** Descuento por transferencia (solo informativo: se muestra acá, nunca
   *  cambia el monto cobrado con MP ni aparece en la reserva pública). */
  transferDiscountEnabled?: boolean;
  transferDiscountPercent?: number | null;
  onClose: () => void;
  onReschedule: (appointment: SelectedAppointment) => void;
  onUpdateStatus: (id: string, status: AppointmentStatusLower) => void;
  /** Refresca la agenda después de confirmar una seña por transferencia. */
  onRefetch?: () => void;
}

const DEPOSIT_PAYMENT_LABELS: Record<string, string> = {
  none: 'Sin pagar',
  pending: 'Pago en proceso',
  paid: 'Paga',
  manual_transfer: 'Paga (transferencia)',
  refunded: 'Reintegrada',
  expired: 'Vencida',
};

function formatHoldCountdown(msLeft: number): string {
  const totalSec = Math.max(0, Math.floor(msLeft / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Appointment detail modal (Agenda) — bottom-anchored sheet on mobile
 * (drag the handle down to dismiss), centered dialog on desktop. Styled
 * exclusively with the --ap-* / --color-accent-* tokens, so it adapts to
 * every app theme (pastel/armonioso × claro/oscuro).
 */
export function AppointmentModal({
  appointment,
  bizTimezone,
  businessId,
  businessName,
  mpEnabled = false,
  transferDiscountEnabled = false,
  transferDiscountPercent = null,
  onClose,
  onReschedule,
  onUpdateStatus,
  onRefetch,
}: AppointmentModalProps) {
  // System back gesture (Android / iOS swipe) closes the modal instead of
  // leaving the app; closing from the UI keeps the history stack in sync.
  useModalBackGesture(true, onClose);

  const { role } = useAuth();
  const [confirmingTransfer, setConfirmingTransfer] = React.useState(false);
  const [transferError, setTransferError] = React.useState<string | null>(null);
  const [holdNow, setHoldNow] = React.useState(() => Date.now());

  // Link de pago MP (Checkout PRO) para la seña / el total del turno.
  const [mpLink, setMpLink] = React.useState<string | null>(null);
  const [mpLinkLoading, setMpLinkLoading] = React.useState(false);
  const [mpLinkError, setMpLinkError] = React.useState<string | null>(null);
  const [mpLinkCopied, setMpLinkCopied] = React.useState(false);
  // Qué se está cobrando con el link generado (para el texto de WhatsApp).
  const [mpLinkLabel, setMpLinkLabel] = React.useState<string | null>(null);

  // Snapshot de seña del turno (importes exactos por servicio) para mostrar
  // montos exactos, e historial de pagos MP (RPC get_appointment_payment_
  // history — el front nunca lee mp_payments directo). Los turnos viejos
  // pueden traer claves extra (charge_fee): se ignoran.
  const [depositSnapshot, setDepositSnapshot] = React.useState<
    Array<{ amount: number }> | null
  >(null);
  const [payHistory, setPayHistory] = React.useState<
    Array<{
      mp_payment_id: number | null;
      kind: string | null;
      amount: number | string | null;
      status: string | null;
      created_at: string | null;
    }>
  >([]);

  // Al abrir otro turno, el estado de links/errores empieza de cero (el
  // modal se reutiliza y sin esto el error del turno anterior seguiría ahí).
  React.useEffect(() => {
    setMpLink(null);
    setMpLinkLabel(null);
    setMpLinkLoading(false);
    setMpLinkError(null);
    setMpLinkCopied(false);
    setTransferError(null);
  }, [appointment.id]);

  // Datos de cobro del turno: snapshot de seña + historial de pagos.
  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('appointments')
        .select('deposit_percent_snapshot')
        .eq('id', appointment.id)
        .maybeSingle();
      if (cancelled) return;
      const snap = (data as { deposit_percent_snapshot?: unknown } | null)
        ?.deposit_percent_snapshot;
      setDepositSnapshot(
        Array.isArray(snap) ? (snap as Array<{ amount: number }>) : null,
      );

      const { data: hist } = await ((supabase as any).rpc('get_appointment_payment_history', {
        p_appointment_id: appointment.id,
      }));
      if (!cancelled && Array.isArray(hist)) {
        setPayHistory(
          hist as Array<{
            mp_payment_id: number | null;
            kind: string | null;
            amount: number | string | null;
            status: string | null;
            created_at: string | null;
          }>,
        );
      }
    })();
    return () => { cancelled = true; };
  }, [appointment.id]);

  // Countdown del hold de seña (se refresca cada segundo mientras el turno
  // esté esperando pago).
  const holdActive =
    appointment.status === 'requires_deposit' &&
    !!appointment.holdExpiresAt &&
    appointment.paymentStatus !== 'paid' &&
    appointment.paymentStatus !== 'manual_transfer';
  React.useEffect(() => {
    if (!holdActive) return;
    const t = window.setInterval(() => setHoldNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [holdActive]);

  const canConfirmTransfer =
    (role === 'OWNER' || role === 'ADMIN') &&
    appointment.depositAmount != null &&
    appointment.depositAmount > 0 &&
    appointment.paymentStatus !== 'paid' &&
    appointment.paymentStatus !== 'manual_transfer' &&
    ['pending', 'requires_deposit', 'deposit_expired'].includes(appointment.status);

  const handleConfirmTransfer = async () => {
    setTransferError(null);
    setConfirmingTransfer(true);
    try {
      const res = await markDepositPaidByTransfer(appointment.id);
      if (!res.success) {
        setTransferError(res.error || 'No pudimos confirmar la transferencia');
        return;
      }
      onRefetch?.();
      onClose();
    } finally {
      setConfirmingTransfer(false);
    }
  };

  const closeBtnRef = React.useRef<HTMLButtonElement>(null);
  const topRef = React.useRef<HTMLDivElement>(null);

  // Swipe-down-to-dismiss (bottom sheet on mobile): drag the handle/top
  // bar downward while the panel is scrolled to its very top; release past
  // the threshold closes, otherwise it snaps back.
  React.useEffect(() => {
    const top = topRef.current;
    const panel = top?.closest<HTMLElement>('.ap-modal-panel');
    if (!top || !panel) return;

    let startY = 0;
    let delta = 0;
    let dragging = false;

    const onTouchStart = (e: TouchEvent) => {
      // Don't fight the panel's own scroll: only arm at the very top.
      if (panel.scrollTop > 0) return;
      dragging = true;
      delta = 0;
      startY = e.touches[0].clientY;
      panel.style.transition = 'none';
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!dragging) return;
      // Block the panel's scroll while dragging the sheet itself.
      if (e.cancelable) e.preventDefault();
      delta = Math.max(0, e.touches[0].clientY - startY);
      panel.style.transform = `translateY(${delta}px)`;
    };
    const onTouchEnd = () => {
      if (!dragging) return;
      dragging = false;
      panel.style.transition = 'transform 0.22s cubic-bezier(0.21, 0.9, 0.27, 1)';
      if (delta > 96) onClose();
      else panel.style.transform = '';
    };

    top.addEventListener('touchstart', onTouchStart, { passive: true });
    top.addEventListener('touchmove', onTouchMove, { passive: false });
    top.addEventListener('touchend', onTouchEnd);
    top.addEventListener('touchcancel', onTouchEnd);
    return () => {
      top.removeEventListener('touchstart', onTouchStart);
      top.removeEventListener('touchmove', onTouchMove);
      top.removeEventListener('touchend', onTouchEnd);
      top.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [onClose]);

  // Close on ESC (only while this is the topmost dialog), lock the page
  // scroll behind the modal, and move focus in — and back out — of it.
  React.useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Another dialog is stacked on top (e.g. RescheduleModal): let it win.
      if (document.querySelectorAll('[role="dialog"]').length > 1) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus();
    };
  }, [onClose]);

  const phone = (appointment.clientPhone || '').replace(/[^0-9+]/g, '');
  const whatsappMessage = `Hola ${appointment.clientName}, recordá que el día ${formatDate(appointment.date, bizTimezone)} a las ${appointment.time} tenés turno para: ${appointment.serviceNames}. ¡Te esperamos!`;
  const whatsappHref = `https://wa.me/${phone}?text=${encodeURIComponent(whatsappMessage)}`;

  // Link plantilla de Google Calendar: abre el evento precargado y el usuario
  // aprieta "Guardar". Es una COPIA del turno (si se reagenda o cancela en
  // Neudi, el evento de Google no se modifica). Solo tiene sentido mientras
  // el turno esté previsto a darse.
  const googleCalendarUrl = buildGoogleCalendarUrl({
    title: `${appointment.clientName} — ${appointment.serviceNames}`,
    date: appointment.date,
    time: appointment.time,
    endTime: appointment.endTime,
    timeZone: bizTimezone,
    details: [
      appointment.clientPhone ? `Tel: ${appointment.clientPhone}` : null,
      businessName ? `Negocio: ${businessName}` : null,
      'Turno creado con Neudi',
    ].filter(Boolean).join(' · '),
  });
  const canAddToCalendar = ['pending', 'confirmed', 'requires_deposit'].includes(appointment.status);

  // Estado de la seña: ¿el turno TIENE seña? ¿sigue impaga? ¿el hold sigue vivo?
  const hasDeposit = appointment.depositAmount != null && appointment.depositAmount > 0;
  const depositUnpaid =
    appointment.paymentStatus !== 'paid' && appointment.paymentStatus !== 'manual_transfer';
  const holdOk =
    !appointment.holdExpiresAt || new Date(appointment.holdExpiresAt).getTime() > holdNow;

  // Cobrar la SEÑA: solo si el turno tiene seña configurada (servicios con
  // deposit_mode none → el servidor la rechazaría con no_deposit) y la espera:
  // seña obligatoria (REQUIRES_DEPOSIT, con hold) u opcional (PENDING, sin hold).
  const canChargeDeposit =
    hasDeposit &&
    (appointment.status === 'requires_deposit' || appointment.status === 'pending') &&
    depositUnpaid &&
    holdOk;

  // Cobrar el TOTAL (o el resto, si la seña ya está paga): incluye más estados
  // que la seña (DEPOSIT_EXPIRED y CONFIRMED) y el hold no aplica.
  const canChargeTotal =
    ['requires_deposit', 'pending', 'deposit_expired', 'confirmed'].includes(appointment.status) &&
    appointment.totalPrice > 0;

  // Montos a cobrar — importes exactos (modelo v6 "precio real": sin recargo
  // de comisión; el snapshot de seña trae los importes por servicio). Mismo
  // cálculo que hace mp-create-preference server-side.
  const depositBase = depositSnapshot
    ? depositSnapshot.reduce((s, i) => s + (Number(i.amount) || 0), 0)
    : (appointment.depositAmount ?? 0);
  const depositPaidAmount = depositUnpaid ? 0 : (appointment.depositAmount ?? 0);

  // "Cobrar seña": la seña exacta del snapshot.
  const amountToChargeDeposit = Math.round(depositBase * 100) / 100;
  // "Cobrar total/resto": seña impaga → seña exacta + resto del total;
  // seña paga → solo el resto.
  const amountToChargeTotal = depositUnpaid
    ? Math.round((depositBase + Math.max(0, appointment.totalPrice - depositBase)) * 100) / 100
    : Math.round(Math.max(0, appointment.totalPrice - depositPaidAmount) * 100) / 100;

  // Pagos MP ya acreditados de este turno (para mostrar lo que ya pagó).
  const approvedPayments = payHistory.filter((p) => p.status === 'approved');

  // Estado de la conexión de Mercado Pago del negocio. Si no está conectada,
  // el botón se muestra bloqueado con el motivo en rojo (no dejamos generar
  // un link que va a fallar).
  const [mpConnected, setMpConnected] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if ((!canChargeDeposit && !canChargeTotal) || !businessId || !mpEnabled) {
      setMpConnected(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data, error } = await (supabase as any).rpc('get_business_mp_status', {
        p_business_id: businessId,
      });
      if (!cancelled) setMpConnected(!error && (data as { connected?: boolean } | null)?.connected === true);
    })();
    return () => { cancelled = true; };
  }, [canChargeDeposit, canChargeTotal, businessId, mpEnabled]);

  const mpChecking = mpEnabled && mpConnected === null;
  const mpReady = mpEnabled && mpConnected === true;

  const handleSendPaymentLink = async (scope: 'deposit' | 'total') => {
    setMpLinkError(null);
    setMpLinkLoading(true);
    try {
      const res = await createDepositPaymentLink(appointment.id, scope);
      if (!res.success || !res.initPoint) {
        setMpLinkError(res.error || 'No pudimos generar el link de pago');
        return;
      }
      setMpLink(res.initPoint);
      setMpLinkLabel(scope === 'deposit' ? 'la seña' : depositUnpaid ? 'el total' : 'el resto');
      try {
        await navigator.clipboard.writeText(res.initPoint);
        setMpLinkCopied(true);
      } catch {
        // Sin portapapeles el link igual puede enviarse por WhatsApp.
        setMpLinkCopied(false);
      }
    } finally {
      setMpLinkLoading(false);
    }
  };

  const paymentLinkWhatsAppHref = mpLink && phone
    ? `https://wa.me/${phone}?text=${encodeURIComponent(`Hola ${appointment.clientName}, te dejo el link para pagar ${mpLinkLabel ?? 'la seña'} de tu turno del ${formatDate(appointment.date, bizTimezone)} a las ${appointment.time}: ${mpLink}`)}`
    : null;

  return (
    <Modal
      shellClassName="ap-modal-shell"
      backdropClassName="ap-modal-backdrop"
      panelClassName="ap-modal-panel"
      onBackdropClick={onClose}
      role="dialog"
      ariaModal
      ariaLabelledby="ap-modal-title"
      testId="appointment-modal"
    >
      {/* Sticky top: grab handle (mobile drag-to-dismiss) + title + close */}
      <div className="ap-modal-top" ref={topRef}>
        <div className="ap-modal-handle" aria-hidden="true" />
        <div className="ap-modal-head">
          <div>
            <p className="ap-kicker" style={{ fontSize: 9 }}>Detalle</p>
            <h2 id="ap-modal-title" className="ap-display" style={{ fontSize: 20, color: 'var(--ap-ink)' }}>Turno</h2>
          </div>
          <button
            ref={closeBtnRef}
            onClick={() => onClose()}
            aria-label="Cerrar detalle"
            className="ap-navbtn"
            style={{ width: 38, height: 38 }}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      <div className="ap-modal-body">
        {/* Client info */}
        <div className="ap-card" style={{ padding: '16px', display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            aria-hidden="true"
            style={{
              width: 48, height: 48, borderRadius: 14, flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'linear-gradient(135deg, var(--color-accent-500), var(--color-accent-700))',
              color: '#fff', fontSize: 20, fontWeight: 700,
            }}
          >
            {appointment.clientName.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p style={{ fontWeight: 700, fontSize: 17, color: 'var(--ap-ink)', lineHeight: 1.2 }} className="truncate">{appointment.clientName}</p>
            <div className="flex items-center gap-2 mt-1">
              <a href={`tel:${appointment.clientPhone}`} style={{ fontSize: 13, color: 'var(--ap-muted)', fontWeight: 500 }}>
                {appointment.clientPhone}
              </a>
              {phone && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Enviar WhatsApp"
                  aria-label="Enviar WhatsApp"
                  style={{ width: 28, height: 28, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in srgb, var(--color-accent-fill) 12%, transparent)', color: 'var(--color-accent-ink)', flexShrink: 0 }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                  </svg>
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Time */}
        <div className="ap-card" style={{ padding: '16px' }}>
          <p className="ap-kicker" style={{ fontSize: 9, marginBottom: 10 }}>Horario</p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
            <div style={{ textAlign: 'center' }}>
              <p className="ap-mono" style={{ fontSize: 24, fontWeight: 700, color: 'var(--ap-ink)', lineHeight: 1 }}>{appointment.time}</p>
              <p style={{ fontSize: 11, color: 'var(--ap-muted)', marginTop: 4 }}>Inicio</p>
            </div>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: 'var(--ap-muted)', flexShrink: 0 }} aria-hidden="true">
              <path d="M5 12h14" strokeLinecap="round" />
              <path d="M12 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div style={{ textAlign: 'center' }}>
              <p className="ap-mono" style={{ fontSize: 24, fontWeight: 700, color: 'var(--ap-ink)', lineHeight: 1 }}>{appointment.endTime}</p>
              <p style={{ fontSize: 11, color: 'var(--ap-muted)', marginTop: 4 }}>Fin</p>
            </div>
          </div>
          <p style={{ textAlign: 'center', fontSize: 11, color: 'var(--ap-muted)', marginTop: 12, textTransform: 'capitalize' }}>
            {new Date(appointment.date + 'T00:00:00').toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
        </div>

        {/* Service info */}
        <div className="ap-card" style={{ padding: '16px' }}>
          <p className="ap-kicker" style={{ fontSize: 9, marginBottom: 8 }}>Servicios</p>
          {appointment.serviceDetails?.map((svc) => (
            <div key={svc.name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '6px 0', fontSize: 14 }}>
              <span style={{ color: 'var(--ap-ink)' }}>{svc.name}</span>
              <span className="ap-mono" style={{ fontWeight: 600, color: 'var(--ap-ink)' }}>${svc.price.toLocaleString('es-AR')}</span>
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--ap-hairline-soft)', fontSize: 14 }}>
            <span style={{ fontWeight: 700, color: 'var(--ap-ink)' }}>Total</span>
            <span className="ap-mono" style={{ fontWeight: 700, fontSize: 18, color: 'var(--ap-ink)' }}>
              ${appointment.totalPrice.toLocaleString('es-AR')}
            </span>
          </div>
          <div style={{ marginTop: 6, fontSize: 12, color: 'var(--ap-muted)' }}>
            {appointment.totalDuration} min
            {appointment.totalDuration >= 60 && ` (${Math.floor(appointment.totalDuration / 60)}h${appointment.totalDuration % 60 > 0 ? ` ${appointment.totalDuration % 60}m` : ''})`}
          </div>
        </div>

        {/* Status */}
        <div className="ap-card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <p className="ap-kicker" style={{ fontSize: 9 }}>Estado</p>
          <ApStatusBadge status={appointment.status} />
        </div>

        {/* Seña y cobros (MP) */}
        {(hasDeposit || (mpEnabled && canChargeTotal)) && (
          <div className="ap-card" style={{ padding: '14px 16px' }}>
            <p className="ap-kicker" style={{ fontSize: 9, marginBottom: 10 }}>
              {hasDeposit ? 'Seña y cobros' : 'Cobros'}
            </p>

            {hasDeposit && (
              <>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ fontSize: 14, color: 'var(--ap-ink)' }}>Monto</span>
                  <span className="ap-mono" style={{ fontWeight: 700, fontSize: 18, color: 'var(--ap-ink)' }}>
                    ${(appointment.depositAmount ?? 0).toLocaleString('es-AR')}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 6 }}>
                  <span style={{ fontSize: 13, color: 'var(--ap-muted)' }}>Estado del pago</span>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ap-ink)' }}>
                    {DEPOSIT_PAYMENT_LABELS[appointment.paymentStatus ?? 'none'] ?? '—'}
                  </span>
                </div>
                {appointment.depositChannel && (
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 6 }}>
                    <span style={{ fontSize: 13, color: 'var(--ap-muted)' }}>Canal</span>
                    <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--ap-ink)' }}>
                      {appointment.depositChannel === 'mp' ? 'Mercado Pago' : 'Transferencia'}
                    </span>
                  </div>
                )}
                {/* Descuento por transferencia (solo informativo): nunca cambia
                    el monto cobrado con MP ni aparece en la reserva pública. */}
                {transferDiscountEnabled && Number(transferDiscountPercent ?? 0) > 0 && (
                  <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--ap-hairline-soft)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <span style={{ fontSize: 13, color: 'var(--ap-muted)' }}>
                        Descuento por transferencia ({Number(transferDiscountPercent)}%)
                      </span>
                      <span className="ap-mono" style={{ fontWeight: 600, fontSize: 13, color: 'var(--ap-ink)' }}>
                        ${(depositBase * (1 - Number(transferDiscountPercent) / 100)).toLocaleString('es-AR', { maximumFractionDigits: 0 })}
                      </span>
                    </div>
                    <p style={{ fontSize: 11, color: 'var(--ap-muted)', marginTop: 2 }}>
                      Solo guía para vos: el monto cobrado con Mercado Pago no cambia.
                    </p>
                  </div>
                )}
              </>
            )}

            {/* Pagos MP ya acreditados (lo que ya pagó el cliente) */}
            {approvedPayments.length > 0 && (
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid var(--ap-hairline-soft)' }}>
                <p style={{ fontSize: 11, fontWeight: 700, color: 'var(--ap-muted)', marginBottom: 4 }}>
                  Pagos registrados
                </p>
                {approvedPayments.map((p, idx) => (
                  <div
                    key={p.mp_payment_id ?? idx}
                    style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '3px 0', fontSize: 12 }}
                  >
                    <span style={{ color: 'var(--ap-muted)' }}>
                      {p.kind === 'total' ? 'Total / resto' : p.kind === 'deposit' ? 'Seña' : p.kind}
                      {p.created_at ? ` · ${new Date(p.created_at).toLocaleDateString('es-AR')}` : ''}
                    </span>
                    <span className="ap-mono" style={{ fontWeight: 600, color: 'var(--ap-ink)' }}>
                      ${Number(p.amount ?? 0).toLocaleString('es-AR')}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {holdActive && appointment.holdExpiresAt && (
              <div style={{
                marginTop: 10, padding: '8px 10px', borderRadius: 10,
                background: 'color-mix(in srgb, #F59E0B 12%, transparent)',
                fontSize: 12, fontWeight: 600,
                color: appointment.holdExpiresAt && new Date(appointment.holdExpiresAt).getTime() <= holdNow
                  ? '#DC2626' : '#B45309',
              }}>
                {appointment.holdExpiresAt && new Date(appointment.holdExpiresAt).getTime() <= holdNow
                  ? 'El tiempo para pagar la seña venció'
                  : `El cliente tiene ${formatHoldCountdown(new Date(appointment.holdExpiresAt).getTime() - holdNow)} para pagar la seña`}
              </div>
            )}
            {appointment.status === 'deposit_expired' && (
              <div style={{
                marginTop: 10, padding: '8px 10px', borderRadius: 10,
                background: 'color-mix(in srgb, #F43F5E 10%, transparent)',
                fontSize: 12, fontWeight: 600, color: '#BE123C',
              }}>
                El cliente no pagó la seña a tiempo. Podés reactivar el turno confirmando el pago por transferencia.
              </div>
            )}
            {(canChargeDeposit || canChargeTotal) && (
              <div style={{ marginTop: 12 }}>
                {!mpLink ? (
                  <>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {canChargeDeposit && (
                        <button
                          onClick={() => handleSendPaymentLink('deposit')}
                          disabled={mpLinkLoading || !mpReady}
                          className="ap-today-btn"
                          style={{
                            width: '100%',
                            padding: '11px 16px',
                            fontSize: 13,
                            opacity: mpLinkLoading || !mpReady ? 0.55 : 1,
                            cursor: mpReady ? undefined : 'not-allowed',
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 8 }} aria-hidden="true">
                            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" strokeLinecap="round" strokeLinejoin="round" />
                            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                          {mpLinkLoading
                            ? 'Generando link…'
                            : mpChecking
                              ? 'Comprobando Mercado Pago…'
                              : `Cobrar seña · $${amountToChargeDeposit.toLocaleString('es-AR')}`}
                        </button>
                      )}
                      {canChargeTotal && (
                        <button
                          onClick={() => handleSendPaymentLink('total')}
                          disabled={mpLinkLoading || !mpReady}
                          className="ap-today-btn"
                          style={{
                            width: '100%',
                            padding: '11px 16px',
                            fontSize: 13,
                            opacity: mpLinkLoading || !mpReady ? 0.55 : 1,
                            cursor: mpReady ? undefined : 'not-allowed',
                          }}
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 8 }} aria-hidden="true">
                            <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" strokeLinecap="round" strokeLinejoin="round" />
                            <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" strokeLinecap="round" strokeLinejoin="round" />
                          </svg>
                          {mpLinkLoading
                            ? 'Generando link…'
                            : mpChecking
                              ? 'Comprobando Mercado Pago…'
                              : depositUnpaid
                                ? `Cobrar total · $${amountToChargeTotal.toLocaleString('es-AR')}`
                                : `Cobrar resto · $${amountToChargeTotal.toLocaleString('es-AR')}`}
                        </button>
                      )}
                    </div>
                    {!mpReady && !mpChecking && !mpLinkLoading && (
                      <p style={{ marginTop: 8, fontSize: 12, color: '#E11D48', fontWeight: 600 }}>
                        Esta cuenta todavía no tiene Mercado Pago configurado. Conectá tu cuenta en Configuración → Pagos para poder cobrar online.
                      </p>
                    )}
                  </>
                ) : (
                  <div style={{ padding: '10px 12px', borderRadius: 10, background: 'color-mix(in srgb, var(--color-accent-fill) 10%, transparent)' }}>
                    <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--ap-ink)' }}>
                      {mpLinkCopied ? 'Link copiado al portapapeles ✓' : 'Link de pago generado'}
                    </p>
                    {paymentLinkWhatsAppHref && (
                      <a
                        href={paymentLinkWhatsAppHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12, fontWeight: 700, color: 'var(--color-accent-ink)', textDecoration: 'underline' }}
                      >
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                          <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                        </svg>
                        Enviar por WhatsApp
                      </a>
                    )}
                  </div>
                )}
                {mpLinkError && (
                  <p style={{ marginTop: 8, fontSize: 12, color: '#E11D48', fontWeight: 600 }}>{mpLinkError}</p>
                )}
              </div>
            )}
            {canConfirmTransfer && (
              <>
                <button
                  onClick={handleConfirmTransfer}
                  disabled={confirmingTransfer}
                  className="ap-cta"
                  style={{ width: '100%', justifyContent: 'center', padding: '11px 16px', fontSize: 13, marginTop: 12, opacity: confirmingTransfer ? 0.6 : 1 }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ marginRight: 8 }} aria-hidden="true">
                    <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  {confirmingTransfer ? 'Confirmando…' : 'Seña pagada por transferencia'}
                </button>
                {transferError && (
                  <p style={{ marginTop: 8, fontSize: 12, color: '#E11D48', fontWeight: 600 }}>{transferError}</p>
                )}
              </>
            )}
          </div>
        )}

        {/* Actions */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
          {canAddToCalendar && (
            <a
              href={googleCalendarUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="ap-today-btn"
              title="Se abre Google Calendar con el turno precargado. Es una copia: si lo reagendás o cancelás en Neudi, el evento de Google no se modifica."
              style={{ width: '100%', padding: '13px 18px', fontSize: 14, justifyContent: 'center', textDecoration: 'none' }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 8 }} aria-hidden="true">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="16" y1="2" x2="16" y2="6" />
                <line x1="8" y1="2" x2="8" y2="6" />
                <line x1="3" y1="10" x2="21" y2="10" />
                <line x1="12" y1="14" x2="12" y2="18" />
                <line x1="10" y1="16" x2="14" y2="16" />
              </svg>
              Agregar a Google Calendar
            </a>
          )}
          {(appointment.status === 'pending' || appointment.status === 'confirmed') && (
            <button onClick={() => onReschedule(appointment)} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 8 }} aria-hidden="true">
                <path d="M1 4v6v6M23 20v-6V4" />
                <path d="M5.63 20.21a8 8 0 0 1 0-11.71" />
                <path d="M18.37 20.21a8 8 0 0 0 0-11.71" />
                <path d="M7.59 7.59A8 8 0 0 1 16.41 7.59" />
                <path d="M16.41 16.41A8 8 0 0 1 7.59 16.41" />
              </svg>
              Reagendar turno
            </button>
          )}
          {(appointment.status === 'pending' || appointment.status === 'requires_deposit') && (
            <>
              <button onClick={() => { onUpdateStatus(appointment.id, 'confirmed'); onClose(); }} className="ap-cta" style={{ width: '100%', justifyContent: 'center', padding: '13px 18px', fontSize: 14 }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ marginRight: 8 }} aria-hidden="true">
                  <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Confirmar turno
              </button>
              <button onClick={() => { onUpdateStatus(appointment.id, 'cancelled'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
                Cancelar turno
              </button>
            </>
          )}
          {appointment.status === 'deposit_expired' && (
            <button onClick={() => { onUpdateStatus(appointment.id, 'cancelled'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
              Cancelar turno
            </button>
          )}
          {appointment.status === 'confirmed' && (
            <>
              <button onClick={() => { onUpdateStatus(appointment.id, 'completed'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
                Marcar como completado
              </button>
              <button onClick={() => { onUpdateStatus(appointment.id, 'no_show'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
                Marcar como no asistió
              </button>
            </>
          )}
          {appointment.status === 'completed' && (
            <button onClick={() => { onUpdateStatus(appointment.id, 'no_show'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
              Marcar como no asistió
            </button>
          )}
          {appointment.status === 'no_show' && (
            <>
              <button onClick={() => { onUpdateStatus(appointment.id, 'confirmed'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
                Revertir a confirmado
              </button>
              <button onClick={() => { onUpdateStatus(appointment.id, 'completed'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
                Marcar como completado
              </button>
            </>
          )}
        </div>

        {/* Metadata */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px', fontSize: 10, color: 'var(--ap-muted)', fontFamily: 'var(--ap-font-mono)' }}>
          <span>Creado: {appointment.createdAt ? new Date(appointment.createdAt).toLocaleDateString('es-AR') : '—'}</span>
          <span>Modif.: {appointment.updatedAt ? new Date(appointment.updatedAt).toLocaleDateString('es-AR') : '—'}</span>
        </div>
      </div>
    </Modal>
  );
}