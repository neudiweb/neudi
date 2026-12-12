import * as React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { formatDate } from '@/utils/dateTime';
import type { AppointmentStatusLower, SelectedAppointment } from '@/types/index';
import { useAuth } from '@/contexts/AuthContext';
import { supabase } from '@/lib/supabase';
import { createDepositPaymentLink, recordManualPayment } from '@/services/appointmentService';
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
 * Logo de Mercado Pago (marca vía simple-icons, CC0) — se pone al lado de los
 * botones de cobro online y del panel del link para que el medio de pago se
 * reconozca de un vistazo. Estilo del ícono real de MP: cuadrado azul
 * (#009EE3) con el apretón de manos en blanco adentro.
 */
function MpLogo({ size = 14, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      style={{ flexShrink: 0, ...style }}
    >
      <rect width="24" height="24" rx="5.5" fill="#009EE3" />
      <g transform="translate(3.1 3.1) scale(0.74)" fill="#FFFFFF">
      <path d="M11.115 16.479a.93.927 0 0 1-.939-.886c-.002-.042-.006-.155-.103-.155-.04 0-.074.023-.113.059-.112.103-.254.206-.46.206a.816.814 0 0 1-.305-.066c-.535-.214-.542-.578-.521-.725.006-.038.007-.08-.02-.11l-.032-.03h-.034c-.027 0-.055.012-.093.039a.788.786 0 0 1-.454.16.7.699 0 0 1-.253-.05c-.708-.27-.65-.928-.617-1.126.005-.041-.005-.072-.03-.092l-.05-.04-.047.043a.728.726 0 0 1-.505.203.73.728 0 0 1-.732-.725c0-.4.328-.722.732-.722.364 0 .675.27.721.63l.026.195.11-.165c.01-.018.307-.46.852-.46.102 0 .21.016.316.05.434.13.508.52.519.68.008.094.075.1.09.1.037 0 .064-.024.083-.045a.746.744 0 0 1 .54-.225c.128 0 .263.03.402.09.69.293.379 1.158.374 1.167-.058.144-.061.207-.005.244l.027.013h.02c.03 0 .07-.014.134-.035.093-.032.235-.08.367-.08a.944.942 0 0 1 .94.93.936.934 0 0 1-.94.928zm7.302-4.171c-1.138-.98-3.768-3.24-4.481-3.77-.406-.302-.685-.462-.928-.533a1.559 1.554 0 0 0-.456-.07c-.182 0-.376.032-.58.095-.46.145-.918.505-1.362.854l-.023.018c-.414.324-.84.66-1.164.73a1.986 1.98 0 0 1-.43.049c-.362 0-.687-.104-.81-.258-.02-.025-.007-.066.04-.125l.008-.008 1-1.067c.783-.774 1.525-1.506 3.23-1.545h.085c1.062 0 2.12.469 2.24.524a7.03 7.03 0 0 0 3.056.724c1.076 0 2.188-.263 3.354-.795a9.135 9.11 0 0 0-.405-.317c-1.025.44-2.003.66-2.946.66-.962 0-1.925-.229-2.858-.68-.05-.022-1.22-.567-2.44-.57-.032 0-.065 0-.096.002-1.434.033-2.24.536-2.782.976-.528.013-.982.138-1.388.25-.361.1-.673.186-.979.185-.125 0-.35-.01-.37-.012-.35-.01-2.115-.437-3.518-.962-.143.1-.28.203-.415.31 1.466.593 3.25 1.053 3.812 1.089.157.01.323.027.491.027.372 0 .744-.103 1.104-.203.213-.059.446-.123.692-.17l-.196.194-1.017 1.087c-.08.08-.254.294-.14.557a.705.703 0 0 0 .268.292c.243.162.677.27 1.08.271.152 0 .297-.015.43-.044.427-.095.874-.448 1.349-.82.377-.296.913-.672 1.323-.782a1.494 1.49 0 0 1 .37-.05.611.61 0 0 1 .095.005c.27.034.533.125 1.003.472.835.62 4.531 3.815 4.566 3.846.002.002.238.203.22.537-.007.186-.11.352-.294.466a.902.9 0 0 1-.484.15.804.802 0 0 1-.428-.124c-.014-.01-1.28-1.157-1.746-1.543-.074-.06-.146-.115-.22-.115a.122.122 0 0 0-.096.045c-.073.09.01.212.105.294l1.48 1.47c.002 0 .184.17.204.395.012.244-.106.447-.35.606a.957.955 0 0 1-.526.171.766.764 0 0 1-.42-.127l-.214-.206a21.035 20.978 0 0 0-1.08-1.009c-.072-.058-.148-.112-.221-.112a.127.127 0 0 0-.094.038c-.033.037-.056.103.028.212a.698.696 0 0 0 .075.083l1.078 1.198c.01.01.222.26.024.511l-.038.048a1.18 1.178 0 0 1-.1.096c-.184.15-.43.164-.527.164a.8.798 0 0 1-.147-.012c-.106-.018-.178-.048-.212-.089l-.013-.013c-.06-.06-.602-.609-1.054-.98-.059-.05-.133-.11-.21-.11a.128.128 0 0 0-.096.042c-.09.096.044.24.1.293l.92 1.003a.204.204 0 0 1-.033.062c-.033.044-.144.155-.479.196a.91.907 0 0 1-.122.007c-.345 0-.712-.164-.902-.264a1.343 1.34 0 0 0 .13-.576 1.368 1.365 0 0 0-1.42-1.357c.024-.342-.025-.99-.697-1.274a1.455 1.452 0 0 0-.575-.125c-.146 0-.287.025-.42.075a1.153 1.15 0 0 0-.671-.564 1.52 1.515 0 0 0-.494-.085c-.28 0-.537.08-.767.242a1.168 1.165 0 0 0-.903-.43 1.173 1.17 0 0 0-.82.335c-.287-.217-1.425-.93-4.467-1.613a17.39 17.344 0 0 1-.692-.189 4.822 4.82 0 0 0-.077.494l.67.157c3.108.682 4.136 1.391 4.309 1.525a1.145 1.142 0 0 0-.09.442 1.16 1.16 0 0 0 1.378 1.132c.096.467.406.821.879 1.003a1.165 1.162 0 0 0 .415.08c.09 0 .179-.012.266-.034.086.22.282.493.722.668a1.233 1.23 0 0 0 .457.094c.122 0 .241-.022.355-.063a1.373 1.37 0 0 0 1.269.841c.37.002.726-.147.985-.41.221.121.688.341 1.163.341.06 0 .118-.002.175-.01.47-.059.689-.24.789-.382a.571.57 0 0 0 .048-.078c.11.032.234.058.373.058.255 0 .501-.086.75-.265.244-.174.418-.424.444-.637v-.01c.083.017.167.026.251.026.265 0 .527-.082.773-.242.48-.31.562-.715.554-.98a1.28 1.279 0 0 0 .978-.194 1.04 1.04 0 0 0 .502-.808 1.088 1.085 0 0 0-.16-.653c.804-.342 2.636-1.003 4.795-1.483a4.734 4.721 0 0 0-.067-.492 27.742 27.667 0 0 0-5.049 1.62zm5.123-.763c0 4.027-5.166 7.293-11.537 7.293-6.372 0-11.538-3.266-11.538-7.293 0-4.028 5.165-7.293 11.539-7.293 6.371 0 11.537 3.265 11.537 7.293zm.46.004c0-4.272-5.374-7.755-12-7.755S.002 7.277.002 11.55L0 12.004c0 4.533 4.695 8.203 11.999 8.203 7.347 0 12-3.67 12-8.204z" />
      </g>
    </svg>
  );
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
  // Check del descuento de configuración (Configuración → Pagos): solo se
  // muestra si el negocio lo activó; por defecto viene TILDADO. Se aplica al
  // registrar el pago tanto por transferencia como por efectivo.
  const [applyDiscount, setApplyDiscount] = React.useState(true);
  const [holdNow, setHoldNow] = React.useState(() => Date.now());

  // Popup de cobro en efectivo: el dueño ingresa cuánto pagó el cliente y se
  // muestra el vuelto (o lo que falta) en vivo. Se apila ENCIMA del modal del
  // turno (z-60, role="dialog" para que el ESC/gesto atrás cierren este y
  // dejen intacto el de abajo).
  const [cashPopupOpen, setCashPopupOpen] = React.useState(false);
  const [cashAmount, setCashAmount] = React.useState('');
  const [cashSaving, setCashSaving] = React.useState(false);
  const [cashError, setCashError] = React.useState<string | null>(null);
  // Resultado del último cobro (para el estado de éxito con el vuelto).
  const [cashDone, setCashDone] = React.useState<{
    change: number;
    remaining: number;
    fullyPaid: boolean;
  } | null>(null);

  const closeCashPopup = React.useCallback(() => {
    setCashPopupOpen(false);
    setCashAmount('');
    setCashError(null);
    setCashDone(null);
  }, []);

  // El popup de efectivo se apila ENCIMA del modal del turno: el gesto
  // "atrás" lo cierra primero (el de abajo no se entera).
  useModalBackGesture(cashPopupOpen, closeCashPopup);

  // Popup de cobro con Postnet externo (procesador de tarjetas afuera de la
  // app): el dueño ingresa cuánto pagó el cliente y si la tarjeta fue de
  // DÉBITO o CRÉDITO — en el cierre de caja entra a esa categoría.
  const [postnetPopupOpen, setPostnetPopupOpen] = React.useState(false);
  const [postnetAmount, setPostnetAmount] = React.useState('');
  const [postnetCardType, setPostnetCardType] = React.useState<'debit' | 'credit' | null>(null);
  const [postnetSaving, setPostnetSaving] = React.useState(false);
  const [postnetError, setPostnetError] = React.useState<string | null>(null);
  const [postnetDone, setPostnetDone] = React.useState<{
    remaining: number;
    fullyPaid: boolean;
  } | null>(null);

  const closePostnetPopup = React.useCallback(() => {
    setPostnetPopupOpen(false);
    setPostnetAmount('');
    setPostnetCardType(null);
    setPostnetError(null);
    setPostnetDone(null);
  }, []);

  useModalBackGesture(postnetPopupOpen, closePostnetPopup);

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
      /** Vuelto (solo pagos manuales en efectivo). */
      change?: number | string | null;
      /** Pago que saldó el turno (p. ej. transferencia con descuento). */
      settled?: boolean;
      /** Tipo de tarjeta (solo pagos Postnet: 'debit' | 'credit'). */
      card_type?: string | null;
      created_at: string | null;
    }>
  >([]);
  // El historial ya llegó del servidor: hasta entonces no se muestran los
  // botones de cobro (el saldo calculado con historial vacío sería mentiroso
  // en un turno ya pago).
  const [payHistoryLoaded, setPayHistoryLoaded] = React.useState(false);

  // Al abrir otro turno, el estado de links/errores empieza de cero (el
  // modal se reutiliza y sin esto el error del turno anterior seguiría ahí).
  React.useEffect(() => {
    setMpLink(null);
    setMpLinkLabel(null);
    setMpLinkLoading(false);
    setMpLinkError(null);
    setMpLinkCopied(false);
    setTransferError(null);
    setCashPopupOpen(false);
    setCashAmount('');
    setCashError(null);
    setCashDone(null);
    setPostnetPopupOpen(false);
    setPostnetAmount('');
    setPostnetCardType(null);
    setPostnetError(null);
    setPostnetDone(null);
    setPayHistory([]);
    setPayHistoryLoaded(false);
    setApplyDiscount(true);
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
      if (cancelled) return;
      if (Array.isArray(hist)) {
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
      // Aun si el RPC falló (hist no es array) se marca cargado: los botones
      // quedan como estaban antes (salen del estado del turno, no del historial).
      setPayHistoryLoaded(true);
    })();
    return () => { cancelled = true; };
  }, [appointment.id]);

  // Refresca solo el historial (después de registrar un cobro en efectivo el
  // saldo pendiente y los botones se actualizan sin cerrar el modal).
  const reloadPayHistory = React.useCallback(async () => {
    const { data: hist } = await ((supabase as any).rpc('get_appointment_payment_history', {
      p_appointment_id: appointment.id,
    }));
    if (Array.isArray(hist)) {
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

  // ── Lo que ya pagó el cliente (por CUALQUIER canal) ──────────────────────
  // "Lo que debe" replica el cálculo del servidor (RPC record_manual_payment
  // y mp-create-preference):
  //   total − seña paga (MP aprobado kind deposit, o la seña legacy si
  //   payment_status es paid/manual_transfer) − total/resto MP aprobados
  //   (kind total) − pagos manuales (efectivo/transferencia). Un pago manual
  //   que SALDÓ el turno (settled, p. ej. transferencia con descuento) lo da
  //   por pago entero. Sirve para ocultar los botones cuando no queda nada.
  const approvedPayments = payHistory.filter((p) => p.status === 'approved');
  const mpDepositPaid = approvedPayments
    .filter((p) => p.kind === 'deposit')
    .reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const mpTotalPaid = approvedPayments
    .filter((p) => p.kind === 'total')
    .reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const manualPaid = approvedPayments
    .filter((p) => p.kind === 'cash' || p.kind === 'transfer' || p.kind === 'postnet')
    .reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const manualSettled = approvedPayments.some((p) => p.settled);
  // Fecha local de hoy en YYYY-MM-DD: para mostrar "Hoy" junto a las horas
  // cuando el turno es del día de hoy.
  const todayStr = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();
  const depositPaidForOwed =
    mpDepositPaid > 0 ? mpDepositPaid : (depositUnpaid ? 0 : (appointment.depositAmount ?? 0));
  const owed = manualSettled
    ? 0
    : Math.max(
        0,
        Math.round((appointment.totalPrice - depositPaidForOwed - mpTotalPaid - manualPaid) * 100) / 100,
      );

  // Cobrar la SEÑA: solo si el turno tiene seña configurada (servicios con
  // deposit_mode none → el servidor la rechazaría con no_deposit), la espera
  // (seña obligatoria REQUIRES_DEPOSIT con hold, u opcional PENDING sin hold),
  // la seña sigue impaga (ni por MP —evita links duplicados si el webhook aún
  // no marcó payment_status—) y queda saldo por cobrar.
  const canChargeDeposit =
    hasDeposit &&
    (appointment.status === 'requires_deposit' || appointment.status === 'pending') &&
    depositUnpaid &&
    holdOk &&
    mpDepositPaid === 0 &&
    payHistoryLoaded &&
    owed > 0;

  // Cobrar el TOTAL (o el resto, si ya pagó algo): incluye más estados que la
  // seña (DEPOSIT_EXPIRED, CONFIRMED y COMPLETED —el cliente se atendió y
  // después paga con el link de MP—), el hold no aplica, y SOLO si queda saldo:
  // un turno ya pago (total, parcial o saldado a mano) no muestra el botón.
  const canChargeTotal =
    ['requires_deposit', 'pending', 'deposit_expired', 'confirmed', 'completed'].includes(
      appointment.status,
    ) && appointment.totalPrice > 0 &&
    payHistoryLoaded &&
    owed > 0;

  // Montos a cobrar — importes exactos (modelo v6 "precio real": sin recargo
  // de comisión; el snapshot de seña trae los importes por servicio). Mismo
  // cálculo que hace mp-create-preference server-side.
  const depositBase = depositSnapshot
    ? depositSnapshot.reduce((s, i) => s + (Number(i.amount) || 0), 0)
    : (appointment.depositAmount ?? 0);

  // "Cobrar seña": la seña exacta del snapshot.
  const amountToChargeDeposit = Math.round(depositBase * 100) / 100;
  // "Cobrar total/resto": lo que debe el turno — descuenta TODO pago previo
  // de cualquier canal (idéntico al monto que cobra el servidor).
  const amountToChargeTotal = owed;

  // El dueño puede registrar pagos manuales en cualquier turno con saldo,
  // incluso completados (se paga después de la presta).
  const canManualPayment =
    (role === 'OWNER' || role === 'ADMIN') &&
    ['pending', 'requires_deposit', 'deposit_expired', 'confirmed', 'completed'].includes(appointment.status) &&
    appointment.totalPrice > 0 &&
    payHistoryLoaded &&
    owed > 0;

  // Descuento de configuración (Configuración → Pagos): el check de la sección
  // de cobros lo puede marcar/desmarcar (por defecto tildado). Si está activo,
  // el pago se registra con el % aplicado — tanto en la transferencia como en
  // el cobro en efectivo — y el turno queda saldado.
  const transferDiscountActive =
    transferDiscountEnabled && Number(transferDiscountPercent ?? 0) > 0;
  const discountApplied = transferDiscountActive && applyDiscount;
  // Monto que realmente se debe en este cobro (con descuento si está tildado).
  const amountWithDiscount = discountApplied
    ? Math.round(owed * (1 - Number(transferDiscountPercent) / 100) * 100) / 100
    : owed;

  const handleTransferPayment = async () => {
    setTransferError(null);
    setConfirmingTransfer(true);
    try {
      const res = await recordManualPayment(appointment.id, 'transfer', amountWithDiscount, {
        settleFull: true,
        amountDue: discountApplied ? amountWithDiscount : undefined,
      });
      if (!res.success) {
        setTransferError(res.error || 'No pudimos registrar la transferencia');
        return;
      }
      onRefetch?.();
      onClose();
    } finally {
      setConfirmingTransfer(false);
    }
  };

  // Monto escrito en el popup de efectivo (solo dígitos). El vuelto y lo
  // faltante se calculan contra el monto CON descuento (si el check está
  // tildado), que es lo que el cliente tiene que entregar.
  const cashNum = cashAmount ? Number(cashAmount) : 0;
  const cashChange = Math.max(0, cashNum - amountWithDiscount);
  const cashShort = Math.max(0, amountWithDiscount - cashNum);

  const handleCashSubmit = async () => {
    if (cashNum <= 0) return;
    setCashError(null);
    setCashSaving(true);
    try {
      const res = await recordManualPayment(appointment.id, 'cash', cashNum, {
        // Con el descuento tildado, si el cliente entrega al menos el monto con
        // descuento el turno queda saldo (el servidor calcula el vuelto contra
        // ese monto). Sin descuento, el comportamiento es el de siempre.
        settleFull: discountApplied && cashNum >= amountWithDiscount,
        amountDue: discountApplied ? amountWithDiscount : undefined,
      });
      if (!res.success) {
        setCashError(res.error || 'No pudimos registrar el cobro');
        return;
      }
      setCashDone({
        change: Number(res.change ?? 0),
        remaining: Number(res.remaining ?? 0),
        fullyPaid: !!res.fullyPaid,
      });
      // El saldo pendiente (y los botones de cobro) se refrescan con el pago
      // recién registrado, sin esperar a cerrar el popup.
      void reloadPayHistory();
    } finally {
      setCashSaving(false);
    }
  };

  // "Listo" después de un cobro exitoso: cierra el popup y el detalle, y
  // refresca la agenda (el vuelto ya se mostró en el popup).
  const closeCashAfterSuccess = () => {
    closeCashPopup();
    onRefetch?.();
    onClose();
  };

  // ESC cierra el popup de efectivo (el handler del modal de abajo cede
  // porque cuenta más de un [role="dialog"] en el DOM).
  React.useEffect(() => {
    if (!cashPopupOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !cashSaving) closeCashPopup();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [cashPopupOpen, cashSaving, closeCashPopup]);

  // Postnet: lo que el cliente pagó con la tarjeta del procesador externo.
  // No lleva descuento (el descuento de configuración es para transferencia y
  // efectivo); el servidor valida débito/crédito y calcula el saldo.
  const postnetNum = postnetAmount ? Number(postnetAmount) : 0;
  const postnetShort = Math.max(0, owed - postnetNum);

  const handlePostnetSubmit = async () => {
    if (postnetNum <= 0 || !postnetCardType || postnetSaving) return;
    setPostnetError(null);
    setPostnetSaving(true);
    try {
      const res = await recordManualPayment(appointment.id, 'postnet', postnetNum, {
        settleFull: postnetNum >= owed,
        cardType: postnetCardType,
      });
      if (!res.success) {
        setPostnetError(res.error || 'No pudimos registrar el pago con Postnet');
        return;
      }
      setPostnetDone({
        remaining: Number(res.remaining ?? 0),
        fullyPaid: !!res.fullyPaid,
      });
      void reloadPayHistory();
    } finally {
      setPostnetSaving(false);
    }
  };

  // "Listo" después de un cobro Postnet exitoso.
  const closePostnetAfterSuccess = () => {
    closePostnetPopup();
    onRefetch?.();
    onClose();
  };

  React.useEffect(() => {
    if (!postnetPopupOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !postnetSaving) closePostnetPopup();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [postnetPopupOpen, postnetSaving, closePostnetPopup]);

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

  // Copiar el link de pago de nuevo (ya se copió automático al generarlo; este
  // botón permite volver a copiarlo sin regenerarlo).
  const copyMpLink = async () => {
    if (!mpLink) return;
    try {
      await navigator.clipboard.writeText(mpLink);
      setMpLinkCopied(true);
    } catch {
      // Sin portapapeles disponible: el QR y el link de WhatsApp siguen sirviendo.
    }
  };

  // Saldo pendiente: cabecera de la sección de pagos manuales. Se comparte
  // entre el bloque sin link de MP (donde los botones manuales van JUNTO a los
  // de MP) y el bloque con QR (va debajo del panel).
  const manualPaySummary = canManualPayment && (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
      <span style={{ fontSize: 13, color: 'var(--ap-muted)' }}>Saldo pendiente</span>
      <span className="ap-mono" style={{ fontWeight: 700, fontSize: 15, color: 'var(--ap-ink)' }}>
        ${owed.toLocaleString('es-AR')}
      </span>
    </div>
  );

  // Check del descuento de configuración (Configuración → Pagos): va al final
  // de la sección de cobros (debajo de los botones), con el texto aclaratorio
  // justo debajo y una línea fina del color del tema que remarca el cuadro.
  // Solo aparece si el negocio lo activó; viene tildado por defecto y se puede
  // marcar/desmarcar. Aplica al registrar transferencias y efectivo (Postnet no
  // lleva descuento).
  const discountCheckbox = transferDiscountActive && (
    <label
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 7,
        // Centrado bajo los botones: un poquito más angosto que el ancho
        // completo del bloque (el modal mide hasta 440px) y centrado para
        // que no quede chueco.
        margin: '10px auto 0',
        maxWidth: 320,
        padding: '5px 9px',
        borderRadius: 9,
        cursor: 'pointer',
        border: '1px solid var(--color-accent-fill)',
        background: discountApplied
          ? 'color-mix(in srgb, var(--color-accent-fill) 10%, transparent)'
          : 'transparent',
      }}
    >
      <input
        type="checkbox"
        checked={applyDiscount}
        onChange={(e) => setApplyDiscount(e.target.checked)}
        style={{ width: 13, height: 13, accentColor: 'var(--color-accent-ink)', flexShrink: 0 }}
      />
      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ap-ink)', flex: 1 }}>
        Aplicar descuento del {Number(transferDiscountPercent)}%
      </span>
      {applyDiscount && (
        <span className="ap-mono" style={{ fontSize: 11, fontWeight: 700, color: 'var(--ap-ink)' }}>
          ${amountWithDiscount.toLocaleString('es-AR')}
        </span>
      )}
    </label>
  );

  // Botones de pago manual (transferencia, efectivo y Postnet externo): van
  // siempre juntos, en una fila que se acomoda sola en pantallas angostas.
  const manualPayButtons = (
    <>
      <button
        onClick={handleTransferPayment}
        disabled={confirmingTransfer}
        className="ap-today-btn"
        style={{ flex: '1 1 150px', justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: confirmingTransfer ? 0.6 : 1 }}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ marginRight: 8 }} aria-hidden="true">
          <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        {confirmingTransfer ? 'Registrando…' : 'Pagó con transferencia'}
      </button>
      <button
        onClick={() => {
          setCashError(null);
          setCashDone(null);
          setCashPopupOpen(true);
        }}
        className="ap-today-btn"
        style={{ flex: '1 1 150px', justifyContent: 'center', padding: '11px 16px', fontSize: 13 }}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginRight: 8 }} aria-hidden="true">
          <rect x="2" y="6" width="20" height="12" rx="2" />
          <circle cx="12" cy="12" r="2.5" />
          <path d="M6 12h.01M18 12h.01" strokeLinecap="round" />
        </svg>
        Cobrar en efectivo
      </button>
      <button
        onClick={() => {
          setPostnetError(null);
          setPostnetDone(null);
          setPostnetPopupOpen(true);
        }}
        className="ap-today-btn"
        style={{ flex: '1 1 150px', justifyContent: 'center', padding: '11px 16px', fontSize: 13 }}
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginRight: 8 }} aria-hidden="true">
          <rect x="2" y="5" width="20" height="14" rx="2" />
          <path d="M2 10h20" />
          <path d="M6 15h4" strokeLinecap="round" />
        </svg>
        Cobrar con Postnet
      </button>
    </>
  );

  return (
    <>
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

        {/* Time — compacto: la fecha reemplaza al título "Horario" (centrada
            arriba); abajo las horas a la izquierda y, a la derecha, el badge
            de estado con la duración del turno debajo. "Hoy" aparece a la
            izquierda de las horas cuando el turno es de hoy. */}
        <div className="ap-card" style={{ padding: '12px 14px' }}>
          <p className="ap-kicker" style={{ fontSize: 9, marginBottom: 8, textAlign: 'center', textTransform: 'capitalize' }}>
            {new Date(appointment.date + 'T00:00:00').toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              {appointment.date === todayStr && (
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ap-muted)', marginRight: 2 }}>Hoy</span>
              )}
              <span className="ap-mono" style={{ fontSize: 20, fontWeight: 700, color: 'var(--ap-ink)', lineHeight: 1, whiteSpace: 'nowrap' }}>{appointment.time}</span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: 'var(--ap-muted)', flexShrink: 0 }} aria-hidden="true">
                <path d="M5 12h14" strokeLinecap="round" />
                <path d="M12 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="ap-mono" style={{ fontSize: 20, fontWeight: 700, color: 'var(--ap-ink)', lineHeight: 1, whiteSpace: 'nowrap' }}>{appointment.endTime}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4, flexShrink: 0 }}>
              <ApStatusBadge status={appointment.status} />
              <span style={{ fontSize: 11, color: 'var(--ap-muted)' }}>
                {appointment.totalDuration} min
                {appointment.totalDuration >= 60 && ` (${Math.floor(appointment.totalDuration / 60)}h${appointment.totalDuration % 60 > 0 ? ` ${appointment.totalDuration % 60}m` : ''})`}
              </span>
            </div>
          </div>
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
          {/* La duración del turno se muestra en el bloque Horario. */}
        </div>

        {/* El badge de estado vive en el bloque Horario (abajo a la derecha). */}

        {/* Seña y cobros (MP + pagos manuales). Se muestra siempre que haya
            algo por cobrar, aunque el negocio no tenga Mercado Pago — y también
            cuando ya está todo pago, para que queden visibles los pagos
            registrados (sin botones de cobro). */}
        {(hasDeposit || (mpEnabled && canChargeTotal) || canManualPayment || approvedPayments.length > 0) && (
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
                      El monto cobrado con Mercado Pago no cambia; el descuento se aplica al registrar transferencias y cobros en efectivo (abajo).
                    </p>
                  </div>
                )}
              </>
            )}

            {/* Pagos ya acreditados (MP o registrados a mano por el dueño) */}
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
                      {p.kind === 'total'
                        ? 'Total / resto'
                        : p.kind === 'deposit'
                          ? 'Seña'
                          : p.kind === 'cash'
                            ? 'Efectivo'
                            : p.kind === 'transfer'
                              ? 'Transferencia'
                              : p.kind === 'postnet'
                                ? `Postnet · ${p.card_type === 'debit' ? 'débito' : 'crédito'}`
                                : p.kind}
                      {p.created_at ? ` · ${new Date(p.created_at).toLocaleDateString('es-AR')}` : ''}
                      {Number(p.change ?? 0) > 0
                        ? ` · vuelto $${Number(p.change).toLocaleString('es-AR')}`
                        : ''}
                    </span>
                    <span className="ap-mono" style={{ fontWeight: 600, color: 'var(--ap-ink)' }}>
                      ${Number(p.amount ?? 0).toLocaleString('es-AR')}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Todo pago (MP aprobado, pagos manuales o saldo saldado a mano):
                no queda nada por cobrar y los botones de cobro desaparecen. */}
            {owed <= 0 && approvedPayments.length > 0 && (
              <div style={{
                marginTop: 10, padding: '8px 10px', borderRadius: 10,
                background: 'color-mix(in srgb, #16A34A 12%, transparent)',
                fontSize: 12, fontWeight: 600, color: '#15803D',
              }}>
                ✓ Turno pago — no quedan saldos por cobrar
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
            {(canChargeDeposit || canChargeTotal || canManualPayment) && (
              <div style={{ marginTop: 12 }}>
                {!mpLink ? (
                  <>
                    {canManualPayment && manualPaySummary}
                    {/* Todos los botones de cobro juntos: link de Mercado Pago
                        + pagos manuales (transferencia, efectivo, Postnet). */}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {canChargeDeposit && (
                        <button
                          onClick={() => handleSendPaymentLink('deposit')}
                          disabled={mpLinkLoading || !mpReady}
                          className="ap-today-btn"
                          style={{
                            flex: '1 1 170px',
                            padding: '11px 16px',
                            fontSize: 13,
                            opacity: mpLinkLoading || !mpReady ? 0.55 : 1,
                            cursor: mpReady ? undefined : 'not-allowed',
                          }}
                        >
                          <MpLogo size={18} style={{ marginRight: 6 }} />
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
                            flex: '1 1 170px',
                            padding: '11px 16px',
                            fontSize: 13,
                            opacity: mpLinkLoading || !mpReady ? 0.55 : 1,
                            cursor: mpReady ? undefined : 'not-allowed',
                          }}
                        >
                          <MpLogo size={18} style={{ marginRight: 6 }} />
                          {mpLinkLoading
                            ? 'Generando link…'
                            : mpChecking
                              ? 'Comprobando Mercado Pago…'
                              : depositUnpaid
                                ? `Cobrar total · $${amountToChargeTotal.toLocaleString('es-AR')}`
                                : `Cobrar resto · $${amountToChargeTotal.toLocaleString('es-AR')}`}
                        </button>
                      )}
                      {canManualPayment && manualPayButtons}
                    </div>
                    {canManualPayment && discountCheckbox}
                    {canManualPayment && discountApplied && (
                      <p style={{ marginTop: 6, fontSize: 11, color: 'var(--ap-muted)', textAlign: 'center' }}>
                        Transferencia y efectivo se registran con ${amountWithDiscount.toLocaleString('es-AR')} — el {Number(transferDiscountPercent)}% de descuento aplicado, el turno queda pago
                      </p>
                    )}
                    {!mpReady && !mpChecking && !mpLinkLoading && (
                      <p style={{ marginTop: 8, fontSize: 12, color: '#E11D48', fontWeight: 600 }}>
                        Esta cuenta todavía no tiene Mercado Pago configurado. Conectá tu cuenta en Configuración → Pagos para poder cobrar online.
                      </p>
                    )}
                  </>
                ) : (
                  <div style={{ padding: '12px', borderRadius: 10, background: 'color-mix(in srgb, var(--color-accent-fill) 10%, transparent)' }}>
                    <p style={{ fontSize: 12, fontWeight: 700, color: 'var(--ap-ink)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <MpLogo size={14} />
                      {mpLinkCopied ? 'Link copiado al portapapeles ✓' : 'Link de pago generado'}
                    </p>
                    {/* QR con el MISMO link de pago: el cliente lo escanea con
                        la cámara del celular y abre el checkout de Mercado Pago
                        (no necesita copiar ni pegar el link). */}
                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, marginTop: 10 }}>
                      <div style={{ background: '#FFFFFF', padding: 10, borderRadius: 12, boxShadow: 'var(--ap-shadow-sm)' }}>
                        <QRCodeSVG
                          value={mpLink}
                          size={132}
                          level="M"
                          bgColor="#FFFFFF"
                          fgColor="#111827"
                        />
                      </div>
                      <p style={{ fontSize: 11, color: 'var(--ap-muted)', textAlign: 'center', margin: 0 }}>
                        Escaneá el QR con la cámara del celular para pagar con Mercado Pago
                      </p>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, marginTop: 10, flexWrap: 'wrap' }}>
                      {paymentLinkWhatsAppHref && (
                        <a
                          href={paymentLinkWhatsAppHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--color-accent-ink)', textDecoration: 'underline' }}
                        >
                          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                            <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
                          </svg>
                          Enviar por WhatsApp
                        </a>
                      )}
                      <button
                        onClick={copyMpLink}
                        className="ap-today-btn"
                        style={{ padding: '6px 12px', fontSize: 12 }}
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ marginRight: 5 }} aria-hidden="true">
                          <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
                          <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                        </svg>
                        Copiar link
                      </button>
                    </div>
                  </div>
                )}
                {/* Con el link/QR generado, los pagos manuales quedan debajo
                    del panel (misma fila de botones: transferencia + efectivo
                    + Postnet). */}
                {mpLink && canManualPayment && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--ap-hairline-soft)' }}>
                    {manualPaySummary}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {manualPayButtons}
                    </div>
                    {discountCheckbox}
                    {discountApplied && (
                      <p style={{ marginTop: 6, fontSize: 11, color: 'var(--ap-muted)', textAlign: 'center' }}>
                        Transferencia y efectivo se registran con ${amountWithDiscount.toLocaleString('es-AR')} — el {Number(transferDiscountPercent)}% de descuento aplicado, el turno queda pago
                      </p>
                    )}
                  </div>
                )}
                {transferError && (
                  <p style={{ marginTop: 8, fontSize: 12, color: '#E11D48', fontWeight: 600 }}>{transferError}</p>
                )}
                {mpLinkError && (
                  <p style={{ marginTop: 8, fontSize: 12, color: '#E11D48', fontWeight: 600 }}>{mpLinkError}</p>
                )}
              </div>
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

    {/* Popup de cobro en efectivo — se apila ENCIMA del modal del turno
        (z-60 > z-50 del sheet; role="dialog" para que el ESC de este archivo
        y el gesto "atrás" cierren primero este). */}
    {cashPopupOpen && (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ap-cash-title"
      >
        <div
          className="absolute inset-0"
          style={{ background: 'rgba(18, 12, 8, 0.5)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }}
          onClick={cashSaving ? undefined : closeCashPopup}
        />
        <div
          className="ap-card relative w-full"
          style={{ maxWidth: 360, padding: '18px 20px 20px', boxShadow: 'var(--ap-shadow-lg)' }}
        >
          {!cashDone ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 4 }}>
                <h3 id="ap-cash-title" className="ap-display" style={{ fontSize: 17, fontWeight: 700, color: 'var(--ap-ink)' }}>
                  Cobrar en efectivo
                </h3>
                <button
                  onClick={closeCashPopup}
                  disabled={cashSaving}
                  aria-label="Cerrar"
                  className="ap-navbtn"
                  style={{ width: 32, height: 32, opacity: cashSaving ? 0.5 : 1 }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
              <p style={{ fontSize: 13, color: 'var(--ap-muted)', marginBottom: discountApplied ? 4 : 12 }}>
                {appointment.clientName} debe{' '}
                <strong style={{ color: 'var(--ap-ink)' }}>${owed.toLocaleString('es-AR')}</strong>
              </p>
              {discountApplied && (
                <p style={{ fontSize: 13, color: 'var(--ap-muted)', marginBottom: 12 }}>
                  Con el {Number(transferDiscountPercent)}% de descuento:{' '}
                  <strong className="ap-mono" style={{ color: '#15803D' }}>${amountWithDiscount.toLocaleString('es-AR')}</strong>
                  {' '}— el vuelto se calcula contra este monto
                </p>
              )}

              <label htmlFor="ap-cash-input" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ap-muted)', marginBottom: 6 }}>
                ¿Cuánto pagó?
              </label>
              <input
                id="ap-cash-input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                value={cashAmount}
                onChange={(e) => {
                  setCashAmount(e.target.value.replace(/\D/g, '').slice(0, 9));
                  setCashError(null);
                }}
                placeholder="$ 0"
                className="ap-mono"
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  fontSize: 22,
                  fontWeight: 700,
                  color: 'var(--ap-ink)',
                  background: 'transparent',
                  border: '1px solid var(--ap-hairline)',
                  borderRadius: 12,
                  outline: 'none',
                }}
              />

              {/* Vuelto / faltante en vivo mientras escribe */}
              {cashNum > 0 && (
                <p
                  style={{
                    marginTop: 10,
                    fontSize: 15,
                    fontWeight: 700,
                    color: cashChange > 0 ? '#15803D' : cashShort > 0 ? '#B45309' : 'var(--ap-ink)',
                  }}
                >
                  {cashChange > 0
                    ? `Vuelto: $${cashChange.toLocaleString('es-AR')}`
                    : cashShort > 0
                      ? `Falta: $${cashShort.toLocaleString('es-AR')}`
                      : 'Queda justo ✓'}
                </p>
              )}
              {cashNum > 0 && cashShort > 0 && (
                <p style={{ marginTop: 4, fontSize: 11, color: 'var(--ap-muted)' }}>
                  Se registra como pago parcial: el turno sigue con saldo pendiente.
                </p>
              )}
              {cashError && (
                <p style={{ marginTop: 8, fontSize: 12, color: '#E11D48', fontWeight: 600 }}>{cashError}</p>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                <button
                  onClick={closeCashPopup}
                  disabled={cashSaving}
                  className="ap-today-btn"
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: cashSaving ? 0.5 : 1 }}
                >
                  Cancelar
                </button>
                <button
                  onClick={handleCashSubmit}
                  disabled={cashNum <= 0 || cashSaving}
                  className="ap-cta"
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: cashNum <= 0 || cashSaving ? 0.55 : 1 }}
                >
                  {cashSaving ? 'Registrando…' : 'Confirmar cobro'}
                </button>
              </div>
            </>
          ) : (
            /* Estado de éxito: muestra el vuelto ANTES de cerrar */
            <div style={{ textAlign: 'center', padding: '8px 0 4px' }}>
              <div
                aria-hidden="true"
                style={{
                  width: 52, height: 52, borderRadius: '50%', margin: '0 auto',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: 'color-mix(in srgb, #16A34A 14%, transparent)',
                  color: '#15803D',
                }}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <h3 id="ap-cash-title" className="ap-display" style={{ fontSize: 17, fontWeight: 700, color: 'var(--ap-ink)', marginTop: 12 }}>
                {cashDone.fullyPaid ? '¡Cobro registrado!' : 'Pago parcial registrado'}
              </h3>
              {cashDone.change > 0 ? (
                <p style={{ marginTop: 8, fontSize: 14, color: 'var(--ap-ink)' }}>
                  Devolvé <strong className="ap-mono" style={{ color: '#15803D' }}>${cashDone.change.toLocaleString('es-AR')}</strong> de vuelto
                </p>
              ) : cashDone.remaining > 0 ? (
                <p style={{ marginTop: 8, fontSize: 14, color: 'var(--ap-ink)' }}>
                  Queda un saldo pendiente de{' '}
                  <strong className="ap-mono">${cashDone.remaining.toLocaleString('es-AR')}</strong>
                </p>
              ) : (
                <p style={{ marginTop: 8, fontSize: 14, color: 'var(--ap-ink)' }}>Quedó justo, sin vuelto.</p>
              )}
              <button
                onClick={closeCashAfterSuccess}
                className="ap-cta"
                style={{ width: '100%', justifyContent: 'center', padding: '12px 16px', fontSize: 14, marginTop: 16 }}
              >
                Listo
              </button>
            </div>
          )}
        </div>
      </div>
    )}

    {/* Popup de cobro con Postnet externo — tarjeta de débito o crédito cobrada
        por el procesador del negocio (fuera de la app). El dueño confirma cuánto
        pagó y en qué tipo de tarjeta; en el cierre de caja entra a Débito o
        Crédito. No lleva descuento (el descuento es solo transferencia/efectivo). */}
    {postnetPopupOpen && (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ap-postnet-title"
      >
        <div
          className="absolute inset-0"
          style={{ background: 'rgba(18, 12, 8, 0.5)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }}
          onClick={postnetSaving ? undefined : closePostnetPopup}
        />
        <div
          className="ap-card relative w-full"
          style={{ maxWidth: 360, padding: '18px 20px 20px', boxShadow: 'var(--ap-shadow-lg)' }}
        >
          {!postnetDone ? (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 4 }}>
                <h3 id="ap-postnet-title" className="ap-display" style={{ fontSize: 17, fontWeight: 700, color: 'var(--ap-ink)' }}>
                  Cobrar con Postnet
                </h3>
                <button
                  onClick={closePostnetPopup}
                  disabled={postnetSaving}
                  aria-label="Cerrar"
                  className="ap-navbtn"
                  style={{ width: 32, height: 32, opacity: postnetSaving ? 0.5 : 1 }}
                >
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
                  </svg>
                </button>
              </div>
              <p style={{ fontSize: 13, color: 'var(--ap-muted)', marginBottom: 12 }}>
                {appointment.clientName} debe{' '}
                <strong style={{ color: 'var(--ap-ink)' }}>${owed.toLocaleString('es-AR')}</strong>
              </p>

              <label htmlFor="ap-postnet-input" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ap-muted)', marginBottom: 6 }}>
                ¿Cuánto pagó con la tarjeta?
              </label>
              <input
                id="ap-postnet-input"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                autoFocus
                value={postnetAmount}
                onChange={(e) => {
                  setPostnetAmount(e.target.value.replace(/\D/g, '').slice(0, 9));
                  setPostnetError(null);
                }}
                placeholder="$ 0"
                className="ap-mono"
                style={{
                  width: '100%',
                  padding: '12px 14px',
                  fontSize: 22,
                  fontWeight: 700,
                  color: 'var(--ap-ink)',
                  background: 'transparent',
                  border: '1px solid var(--ap-hairline)',
                  borderRadius: 12,
                  outline: 'none',
                }}
              />

              {/* Débito / Crédito — obligatorio: el cierre de caja discrimina
                  la tarjeta en su categoría. */}
              <div role="group" aria-label="Tipo de tarjeta" style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                {(['debit', 'credit'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setPostnetCardType(t)}
                    aria-pressed={postnetCardType === t}
                    className={postnetCardType === t ? 'ap-cta' : 'ap-today-btn'}
                    style={{ flex: 1, justifyContent: 'center', padding: '10px 14px', fontSize: 13, fontWeight: 700 }}
                  >
                    {t === 'debit' ? 'Débito' : 'Crédito'}
                  </button>
                ))}
              </div>

              {/* Faltante / justo en vivo mientras escribe */}
              {postnetNum > 0 && (
                <p
                  style={{
                    marginTop: 10,
                    fontSize: 15,
                    fontWeight: 700,
                    color: postnetShort > 0 ? '#B45309' : '#15803D',
                  }}
                >
                  {postnetShort > 0
                    ? `Falta: $${postnetShort.toLocaleString('es-AR')}`
                    : 'Queda justo ✓'}
                </p>
              )}
              {postnetNum > 0 && postnetShort > 0 && (
                <p style={{ marginTop: 4, fontSize: 11, color: 'var(--ap-muted)' }}>
                  Se registra como pago parcial: el turno sigue con saldo pendiente.
                </p>
              )}
              {postnetError && (
                <p style={{ marginTop: 8, fontSize: 12, color: '#E11D48', fontWeight: 600 }}>{postnetError}</p>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
                <button
                  onClick={closePostnetPopup}
                  disabled={postnetSaving}
                  className="ap-today-btn"
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: postnetSaving ? 0.5 : 1 }}
                >
                  Cancelar
                </button>
                <button
                  onClick={handlePostnetSubmit}
                  disabled={postnetNum <= 0 || !postnetCardType || postnetSaving}
                  className="ap-cta"
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: postnetNum <= 0 || !postnetCardType || postnetSaving ? 0.55 : 1 }}
                >
                  {postnetSaving ? 'Registrando…' : 'Confirmar cobro'}
                </button>
              </div>
            </>
          ) : (
            /* Estado de éxito */
            <div style={{ textAlign: 'center', padding: '8px 0 4px' }}>
              <div
                aria-hidden="true"
                style={{
                  width: 52, height: 52, borderRadius: '50%', margin: '0 auto',
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: 'color-mix(in srgb, #16A34A 14%, transparent)',
                  color: '#15803D',
                }}
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </div>
              <h3 id="ap-postnet-title" className="ap-display" style={{ fontSize: 17, fontWeight: 700, color: 'var(--ap-ink)', marginTop: 12 }}>
                {postnetDone.fullyPaid ? '¡Cobro registrado!' : 'Pago parcial registrado'}
              </h3>
              {postnetDone.remaining > 0 ? (
                <p style={{ marginTop: 8, fontSize: 14, color: 'var(--ap-ink)' }}>
                  Queda un saldo pendiente de{' '}
                  <strong className="ap-mono">${postnetDone.remaining.toLocaleString('es-AR')}</strong>
                </p>
              ) : (
                <p style={{ marginTop: 8, fontSize: 14, color: 'var(--ap-ink)' }}>
                  El turno quedó pago con tarjeta {postnetCardType === 'credit' ? 'de crédito' : 'de débito'}.
                </p>
              )}
              <button
                onClick={closePostnetAfterSuccess}
                className="ap-cta"
                style={{ width: '100%', justifyContent: 'center', padding: '12px 16px', fontSize: 14, marginTop: 16 }}
              >
                Listo
              </button>
            </div>
          )}
        </div>
      </div>
    )}
    </>
  );
}