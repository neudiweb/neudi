import * as React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { formatDate } from '@/utils/dateTime';
import type { AppointmentStatusLower, SelectedAppointment } from '@/types/index';
import { useAuth } from '@/contexts/AuthContext';
import { useAccess } from '@/hooks/useAccess';
import { supabase } from '@/lib/supabase';
import { getTeamMembers, roleLabel, type TeamMember } from '@/services/teamService';
import { DropdownSelect } from '@/components/common/DropdownSelect';
import {
  type LoyaltyProgram,
  getLoyaltyProgram,
  getCompletedCountsByPhone,
  getRedeemedByPhone,
  redeemLoyalty,
  rewardLabel,
} from '@/services/loyaltyService';
import { loadWspOverrides, wspMessage } from '@/services/wspTemplateService';
import { createDepositPaymentLink, recordManualPayment, updateAppointmentServices, type ServiceOverlapConflict } from '@/services/appointmentService';
import { buildGoogleCalendarUrl } from '@/utils/googleCalendar';
import { playCheckout } from '@/lib/uiSound';
import { ApStatusBadge } from './shared';
import GoogleCalendarLogo from './GoogleCalendarLogo';
import { EfectivoIcon, TarjetaIcon, TransferenciaIcon } from './PaymentIcons';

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
  /** Avisa que cambiaron los datos del cliente del turno (para reabrir el detalle). */
  onClientEdited?: (appointmentId: string) => void;
  /** Duplica el turno para la semana próxima (abre el alta precargado). */
  onDuplicate?: (appointment: SelectedAppointment) => void;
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
 * Logo OFICIAL de Mercado Pago: el favicon.svg que publica la propia
 * mercadopago.com.ar (óvalo azul #00bcff con el apretón de manos en blanco
 * y el contorno en azul oscuro #0a0080). Paths copiados tal cual del
 * archivo oficial.
 */
function MpLogo({ size = 14, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      aria-hidden="true"
      style={{ flexShrink: 0, ...style }}
    >
      <path fill="#00bcff" d="M32 10.7C14.7 10.7.6 19.7.6 30.8s14.1 21 31.4 21 31.4-9.9 31.4-21S49.3 10.7 32 10.7"/>
      <path d="M21.8 24.6s-.3.3-.1.6c.5.6 2 1 3.5.6.9-.2 2.1-1.1 3.2-2 1.2-1 2.4-1.9 3.6-2.3 1.3-.4 2.1-.2 2.6-.1.6.2 1.3.6 2.4 1.4 2.1 1.6 10.6 9 12 10.2 1.2-.5 6.8-2.8 13.9-4.4-.6-3.8-2.9-7.4-6.4-10.2-4.9 2-11.2 3.3-17.1.4 0 0-3.2-1.5-6.3-1.4-4.6.1-6.6 2.1-8.7 4.2z" fill="#fff"/>
      <path d="M48.7 33.9c-.1-.1-10-8.7-12.2-10.4-1.3-1-2-1.2-2.8-1.3-.4-.1-.9 0-1.3.1-1 .3-2.4 1.2-3.6 2.1-1.2 1-2.4 1.9-3.5 2.2a6 6 0 0 1-3.9-.6c-.3-.2-.5-.5-.6-.7-.3-.7.2-1.2.3-1.3l2.7-2.9c.3-.3.6-.6 1-.9-.9.1-1.7.3-2.5.6-1 .3-1.9.5-2.9.5-.4 0-2.5-.4-3-.5-2.5-.7-5.2-1.3-8.5-2.8C4 20.9 1.5 24.4.8 28.4c.6.1 2 .5 2.4.6 8.7 1.9 11.5 3.9 12 4.4.5-.6 1.3-1 2.2-1 1 0 1.8.5 2.4 1.2.5-.4 1.2-.7 2.1-.7.4 0 .8.1 1.3.2 1 .3 1.5 1 1.8 1.6.3-.1.7-.3 1.2-.3s1 .1 1.5.3c1.6.7 1.9 2.3 1.7 3.5h.3c1.9 0 3.5 1.6 3.5 3.5 0 .6-.2 1.1-.4 1.6.5.3 1.8 1 3 .8.9-.1 1.3-.4 1.4-.6.1-.1.2-.3.1-.4l-2.5-2.7s-.4-.4-.3-.5c.1-.2.4.1.6.2 1.3 1 2.8 2.6 2.8 2.6s.1.2.7.3c.5.1 1.4 0 2-.5.2-.1.3-.3.4-.4.6-.8-.1-1.6-.1-1.6L38 37.3s-.4-.4-.3-.5.4.1.6.2c.9.8 2.2 2.1 3.4 3.3.2.2 1.3.8 2.8-.1a2 2 0 0 0 1-1.8c-.1-.7-.6-1.2-.6-1.2l-3.9-4s-.4-.4-.3-.5c.1-.2.4.1.6.2 1.3 1 4.6 4.2 4.6 4.2s1.2.9 2.7-.1c.5-.3.8-.8.9-1.4-.1-1.1-.8-1.7-.8-1.7" fill="#fff"/>
      <path d="M29.6 38.9c-.6 0-1.3.4-1.4.3 0 0 0-.3.1-.4s.9-2.6-1.1-3.4c-1.5-.6-2.4.1-2.7.4-.1.1-.1.1-.1 0 0-.4-.2-1.6-1.5-2-1.8-.6-3 .7-3.3 1.2-.1-1.1-1-1.9-2.1-1.9-1.2 0-2.1 1-2.1 2.1 0 1.2 1 2.1 2.1 2.1q.9 0 1.5-.6v.1c-.1.5-.3 2.5 1.8 3.2.8.3 1.5.1 2.1-.3.2-.1.2-.1.2.1-.1.5 0 1.6 1.5 2.2 1.1.5 1.8 0 2.2-.4.2-.2.2-.1.3.1.1 1.4 1.2 2.6 2.7 2.6s2.7-1.2 2.7-2.7c-.2-1.5-1.4-2.7-2.9-2.7" fill="#fff"/>
      <path fill="#0a0080" d="M32 9.9c-17.7 0-32 9.4-32 20.9V32c0 12.2 12.5 22.1 32 22.1 19.6 0 32-9.9 32-22.1v-1.2C64 19.3 49.7 9.9 32 9.9m30.6 18.6c-7 1.5-12.1 3.8-13.4 4.4-3-2.6-10.1-8.7-11.9-10.2-1.1-.8-1.8-1.2-2.5-1.4-.4-.2-.8-.3-1.3-.3s-1 .1-1.5.3c-1.2.4-2.5 1.4-3.6 2.3h-.1c-1.1.9-2.2 1.8-3.1 2-.4.1-.8.1-1.1.1-1 0-1.8-.3-2.2-.7-.1-.1 0-.2.1-.3l2.7-2.9c2.1-2.1 4.1-4.1 8.6-4.2h.2c2.8 0 5.7 1.3 6 1.4 2.7 1.3 5.4 2 8.1 2 2.9 0 5.8-.7 8.9-2.1 3.3 2.7 5.4 6 6.1 9.6M32 11.1c9.4 0 17.8 2.7 23.4 6.9q-4.05 1.8-7.8 1.8c-2.6 0-5.1-.6-7.6-1.8-.1-.1-3.3-1.5-6.5-1.5h-.3c-3.8.1-6 1.4-7.4 2.6-1.4 0-2.6.4-3.7.7-1 .3-1.8.5-2.6.5h-1c-.9 0-5.6-1.2-9.3-2.6 5.6-4.1 13.7-6.6 22.8-6.6M8 18.4c3.9 1.6 8.6 2.8 10.1 2.9.4 0 .9.1 1.3.1 1 0 2-.3 2.9-.5.6-.2 1.2-.3 1.8-.5-.2.2-.4.3-.5.5l-2.6 3c-.2.2-.7.8-.4 1.5.1.3.4.6.7.8.6.4 1.8.7 2.9.7.4 0 .8 0 1.1-.1 1.1-.3 2.3-1.2 3.6-2.2 1-.8 2.4-1.8 3.5-2.1.3-.1.7-.1 1-.1h.3c.7.1 1.4.3 2.7 1.3 2.2 1.7 12.1 10.3 12.2 10.4 0 0 .6.5.6 1.4 0 .5-.3.9-.8 1.3-.4.3-.9.4-1.3.4-.7 0-1.1-.3-1.1-.3s-3.4-3.1-4.7-4.2q-.3-.3-.6-.3c-.1 0-.2 0-.3.1-.2.2 0 .6.3.8l3.9 4s.5.5.5 1.1c0 .7-.3 1.2-.9 1.6-.5.3-.9.5-1.4.5-.6 0-1-.3-1.1-.3l-.6-.6c-1-1-2.1-2.1-2.9-2.7q-.3-.3-.6-.3c-.1 0-.2 0-.2.1-.1.1-.2.3.1.6l.2.2 2.9 3.2s.6.7.1 1.4l-.1.1-.3.3c-.5.4-1.1.4-1.4.4h-.4c-.3-.1-.5-.1-.6-.2-.2-.2-1.6-1.6-2.8-2.6-.2-.1-.4-.3-.6-.3-.1 0-.2 0-.3.1-.2.3.1.6.3.8l2.5 2.7s0 .1-.1.2-.4.4-1.3.5h-.3c-.9 0-1.9-.4-2.4-.7.2-.5.3-1 .3-1.6 0-2-1.6-3.7-3.7-3.7h-.1c.1-.9-.1-2.7-1.9-3.4a3.6 3.6 0 0 0-2.6-.1q-.6-1.05-1.8-1.5c-.4-.2-.9-.2-1.3-.2-.7 0-1.4.2-2 .7a3.3 3.3 0 0 0-2.4-1.2c-.8 0-1.6.3-2.2.9-.8-.6-3.8-2.5-11.9-4.4-.4-.1-1.3-.3-1.8-.5.8-3.9 3.1-7.2 6.5-10m15.1 21.2-.2-.1c-.1 0-.1 0-.2.1-.4.3-.8.4-1.2.4-.2 0-.4 0-.7-.1-1.9-.7-1.7-2.5-1.6-3 0-.1 0-.2-.1-.2l-.1-.1-.1.1c-.4.4-.8.5-1.3.5a2 2 0 0 1-2-2c0-1.1.9-2 2-2 1 0 1.8.7 1.9 1.7l.1.5.3-.4c0-.1.8-1.2 2.3-1.2.3 0 .6 0 .8.1 1.2.4 1.4 1.4 1.4 1.8 0 .3.2.3.2.3.1 0 .2-.1.2-.1.2-.2.7-.6 1.4-.6.3 0 .7.1 1.1.2 1.8.8 1 3.1 1 3.1-.2.4-.2.6 0 .7h.2c.1 0 .2 0 .4-.1s.6-.2 1-.2c1.4 0 2.5 1.1 2.5 2.5S31.3 44 29.9 44s-2.5-1.1-2.5-2.4c0-.1 0-.4-.3-.4-.1 0-.2.1-.3.2-.3.3-.7.6-1.2.6-.3 0-.5-.1-.8-.2-1.4-.6-1.4-1.6-1.4-2-.3 0-.2-.2-.3-.2M32 50.5c-17 0-30.8-8.8-30.8-19.7 0-.4 0-.9.1-1.3.1 0 1.5.4 1.8.4 8.3 1.8 11 3.8 11.5 4.1-.2.4-.2.8-.2 1.2 0 1.7 1.4 3.1 3.1 3.1.2 0 .4 0 .6-.1a3.7 3.7 0 0 0 2.3 2.7c.4.1.7.2 1.1.2.2 0 .5 0 .7-.1.2.6.8 1.3 1.9 1.8q.6.3 1.2.3c.3 0 .6-.1.9-.2a3.63 3.63 0 0 0 6 1.2c.6.3 1.8.9 3.1.9h.5c1.3-.2 1.8-.6 2.1-1 0-.1.1-.1.1-.2.3.1.6.2 1 .2.7 0 1.3-.2 2-.7s1.1-1.1 1.2-1.7c.2 0 .4.1.7.1.7 0 1.4-.2 2.1-.7 1.3-.8 1.5-1.9 1.5-2.6.2 0 .5.1.7.1.7 0 1.3-.2 1.9-.6.8-.5 1.3-1.3 1.3-2.2 0-.6-.1-1.2-.4-1.8 2.1-.9 7-2.7 12.8-4v1C62.8 41.6 49 50.5 32 50.5"/>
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
  onClientEdited,
  onDuplicate,
}: AppointmentModalProps) {
  // System back gesture (Android / iOS swipe) closes the modal instead of
  // leaving the app; closing from the UI keeps the history stack in sync.
  useModalBackGesture(true, onClose);

  const { role, user } = useAuth();
  const access = useAccess();
  /** Modo solo lectura (agenda en 'read'): se ve el detalle, pero nada se edita. */
  const canManage = access.canEdit('agenda');
  const [confirmingTransfer, setConfirmingTransfer] = React.useState(false);
  const [transferError, setTransferError] = React.useState<string | null>(null);
  // Check del descuento de configuración (Configuración → Pagos): solo se
  // muestra si el negocio lo activó; por defecto viene TILDADO. Se aplica al
  // registrar el pago tanto por transferencia como por efectivo.
  const [applyDiscount, setApplyDiscount] = React.useState(true);
  const [holdNow, setHoldNow] = React.useState(() => Date.now());

  // Fidelidad: estampitas del cliente (conteo automático de turnos
  // completados + offset inicial del programa). El canje lo puede hacer
  // cualquier miembro con acceso a Agenda.
  const [loyalty, setLoyalty] = React.useState<{
    program: LoyaltyProgram;
    progress: number;
    ready: boolean;
    serviceName: string | null;
  } | null>(null);
  const [loyaltyBusy, setLoyaltyBusy] = React.useState(false);

  const reloadLoyalty = React.useCallback(async () => {
    if (!businessId) { setLoyalty(null); return; }
    try {
      // Plantillas de WhatsApp del negocio (mensaje de recordatorio).
      await loadWspOverrides(businessId);
      const program = await getLoyaltyProgram(businessId);
      if (!program || !program.enabled) { setLoyalty(null); return; }
      const phone = (appointment.clientPhone || '').trim();
      const [completed, redeemed] = await Promise.all([
        getCompletedCountsByPhone(businessId),
        getRedeemedByPhone(businessId),
      ]);
      let serviceName: string | null = null;
      if (program.reward_type === 'free_service' && program.reward_service_id) {
        const { data } = await supabase
          .from('services')
          .select('name')
          .eq('id', program.reward_service_id)
          .maybeSingle();
        serviceName = (data as { name: string } | null)?.name ?? null;
      }
      const progress = Math.max(0, program.start_count + (completed.get(phone) ?? 0) - (redeemed.get(phone) ?? 0));
      setLoyalty({
        program,
        progress,
        ready: progress >= program.visits_required,
        serviceName,
      });
    } catch (e) {
      console.error('Error cargando fidelidad:', e);
      setLoyalty(null);
    }
  }, [businessId, appointment.clientPhone]);

  React.useEffect(() => {
    void reloadLoyalty();
  }, [reloadLoyalty]);

  const handleRedeem = async () => {
    if (!loyalty || !businessId || loyaltyBusy) return;
    setLoyaltyBusy(true);
    try {
      await redeemLoyalty({
        businessId,
        customerPhone: appointment.clientPhone,
        customerName: appointment.clientName,
        program: loyalty.program,
        redeemedBy: user?.id ?? null,
      });
      await reloadLoyalty();
    } catch (e) {
      console.error('Error canjeando premio:', e);
    } finally {
      setLoyaltyBusy(false);
    }
  };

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

  // Popup de edición de datos del cliente que sacó el turno: nombre, teléfono
  // y email. appointments guarda estos datos denormalizados, así que se
  // actualizan con un UPDATE directo (el horario y los servicios NO cambian).
  const [editClientOpen, setEditClientOpen] = React.useState(false);
  const [editName, setEditName] = React.useState('');
  const [editPhone, setEditPhone] = React.useState('');
  const [editEmail, setEditEmail] = React.useState('');
  const [editSaving, setEditSaving] = React.useState(false);
  const [editError, setEditError] = React.useState<string | null>(null);

  const openEditClient = React.useCallback(() => {
    setEditName(appointment.clientName || '');
    setEditPhone(appointment.clientPhone || '');
    setEditEmail(appointment.clientEmail || '');
    setEditError(null);
    setEditClientOpen(true);
  }, [appointment.clientName, appointment.clientPhone, appointment.clientEmail]);

  const closeEditClient = React.useCallback(() => {
    setEditClientOpen(false);
    setEditError(null);
  }, []);

  useModalBackGesture(editClientOpen, closeEditClient);

  const handleEditClientSave = async () => {
    const name = editName.trim();
    const phoneVal = editPhone.trim();
    const emailVal = editEmail.trim();
    if (!name) {
      setEditError('El nombre no puede quedar vacío.');
      return;
    }
    setEditSaving(true);
    try {
      const { error } = await ((supabase as any)
        .from('appointments')
        .update({ customer_name: name, customer_phone: phoneVal, customer_email: emailVal || null })
        .eq('id', appointment.id)) as { error: string | null };
      if (error) throw error;
      setEditClientOpen(false);
      // Refresca la agenda y vuelve a traer el detalle con los datos nuevos.
      onRefetch?.();
      onClientEdited?.(appointment.id);
    } catch (e) {
      console.error('Error editando datos del turno:', e);
      setEditError('No se pudo guardar. Intentá de nuevo.');
    } finally {
      setEditSaving(false);
    }
  };

  // ── Personal asignado al turno ────────────────────────────────────────────
  // El roster sale de get_business_members (visible para todo miembro). Se
  // guarda con UPDATE directo de assigned_employee_id (la RLS lo permite).
  const [assignMembers, setAssignMembers] = React.useState<TeamMember[]>([]);
  const [assignSaving, setAssignSaving] = React.useState(false);
  const [assignError, setAssignError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!businessId) return;
    let cancelled = false;
    (async () => {
      const { members } = await getTeamMembers(businessId);
      if (!cancelled) setAssignMembers(members);
    })();
    return () => { cancelled = true; };
  }, [businessId]);

  const assignedName = React.useMemo(() => {
    const id = appointment.assignedEmployeeId ?? null;
    if (!id) return null;
    return assignMembers.find((m) => m.user_id === id)?.full_name ?? null;
  }, [appointment.assignedEmployeeId, assignMembers]);

  const handleAssignChange = async (userId: string) => {
    const value = userId || null;
    setAssignSaving(true);
    setAssignError(null);
    try {
      const { error } = await ((supabase as any)
        .from('appointments')
        .update({ assigned_employee_id: value })
        .eq('id', appointment.id)) as { error: string | null };
      if (error) throw error;
      // Refresca la agenda y vuelve a traer el detalle con el dato nuevo.
      onRefetch?.();
      onClientEdited?.(appointment.id);
    } catch (e) {
      console.error('Error asignando personal:', e);
      setAssignError('No se pudo guardar. Intentá de nuevo.');
    } finally {
      setAssignSaving(false);
    }
  };

  // ── Edición de SERVICIOS del turno (RPC update_appointment_services) ──────
  // Los pagos quedan como historial INALTERADO; el saldo se recalcula solo
  // (total servicios nuevos − pagos registrados). Si la duración nueva pisa
  // otro turno vivo, la RPC devuelve overlap sin tocar nada y acá se pregunta
  // "¿continuar igualmente?". Si pagado > total nuevo → "saldo a favor"
  // (solo informativo, no se descuenta de futuros turnos).
  const canEditServices =
    canManage &&
    ['OWNER', 'ADMIN', 'STAFF'].includes(role ?? '') &&
    ['pending', 'confirmed', 'requires_deposit', 'deposit_expired'].includes(appointment.status);

  const [editServicesOpen, setEditServicesOpen] = React.useState(false);
  const [svcCatalog, setSvcCatalog] = React.useState<
    Array<{ id: string; name: string; price: number; duration_minutes: number }>
  >([]);
  const [svcLoading, setSvcLoading] = React.useState(false);
  const [svcSelected, setSvcSelected] = React.useState<Set<string>>(new Set());
  const [svcSaving, setSvcSaving] = React.useState(false);
  const [svcError, setSvcError] = React.useState<string | null>(null);
  // Solapamiento detectado en el último intento (allowOverlap=false): se
  // muestra el aviso y el botón "Continuar igualmente" reintenta con true.
  const [svcOverlap, setSvcOverlap] = React.useState<ServiceOverlapConflict[] | null>(null);
  // Resultado exitoso con sobrepago: se muestra "saldo a favor" antes de cerrar.
  const [svcOverpay, setSvcOverpay] = React.useState<number | null>(null);

  const closeEditServices = React.useCallback(() => {
    setEditServicesOpen(false);
    setSvcError(null);
    setSvcOverlap(null);
    setSvcOverpay(null);
  }, []);

  useModalBackGesture(editServicesOpen, closeEditServices);

  const openEditServices = React.useCallback(async () => {
    setEditServicesOpen(true);
    setSvcError(null);
    setSvcOverlap(null);
    setSvcOverpay(null);
    setSvcLoading(true);
    try {
      // Catálogo del negocio + servicios actuales del turno (para tildar).
      const [catRes, curRes] = await Promise.all([
        businessId
          ? ((supabase as any)
              .from('services')
              .select('id, name, price, duration_minutes')
              .eq('business_id', businessId)
              .eq('is_active', true)
              .order('name'))
          : Promise.resolve({ data: [] as Array<{ id: string; name: string; price: number; duration_minutes: number }>, error: null }),
        ((supabase as any)
          .from('appointment_services')
          .select('service_id')
          .eq('appointment_id', appointment.id)),
      ]);
      if (catRes.error) throw catRes.error;
      if (curRes.error) throw curRes.error;
      setSvcCatalog(catRes.data ?? []);
      setSvcSelected(new Set((curRes.data ?? []).map((r: { service_id: string }) => r.service_id).filter(Boolean)));
    } catch (e) {
      console.error('Error cargando servicios:', e);
      setSvcError('No pudimos cargar la lista de servicios.');
    } finally {
      setSvcLoading(false);
    }
  }, [businessId, appointment.id]);

  const toggleService = (id: string) => {
    setSvcSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setSvcError(null);
    setSvcOverlap(null);
  };

  // Vista previa en vivo: total, duración y hora de fin nueva (el turno
  // empieza igual; solo cambia cuánto dura).
  const svcSelectedList = svcCatalog.filter((s) => svcSelected.has(s.id));
  const svcNewTotal = svcSelectedList.reduce((s, x) => s + (Number(x.price) || 0), 0);
  const svcNewDuration = svcSelectedList.reduce((s, x) => s + (x.duration_minutes || 0), 0);
  const svcNewEndTime = (() => {
    const [h, m] = appointment.time.split(':').map(Number);
    if (Number.isNaN(h) || Number.isNaN(m)) return '';
    const total = ((h * 60 + m + svcNewDuration) % 1440 + 1440) % 1440;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  })();
  // ¿Los servicios actuales cambiaron? (si no, no hay nada que guardar)
  const svcCurrentIds = React.useMemo(
    () => (appointment.serviceDetails ?? []).map((d) => d.name),
    [appointment.serviceDetails],
  );
  const svcChanged =
    svcSelectedList.length !== svcCurrentIds.length ||
    svcSelectedList.some((s) => !svcCurrentIds.includes(s.name));

  const fmtOverlapTime = (iso: string) =>
    new Date(iso).toLocaleTimeString('es-AR', {
      timeZone: bizTimezone,
      hour: '2-digit',
      minute: '2-digit',
    });

  const saveServices = async (allowOverlap: boolean) => {
    if (svcSelected.size === 0) {
      setSvcError('Elegí al menos un servicio.');
      return;
    }
    setSvcSaving(true);
    setSvcError(null);
    try {
      const res = await updateAppointmentServices(appointment.id, Array.from(svcSelected), {
        allowOverlap,
        expectedUpdatedAt: appointment.updatedAt ?? null,
      });
      if (!res.success) {
        if (res.overlap && res.overlap.length > 0) {
          // No se guardó nada: preguntar antes de pisar el otro turno.
          setSvcOverlap(res.overlap);
          return;
        }
        setSvcError(res.error || 'No pudimos guardar los cambios.');
        return;
      }
      if ((res.overpay ?? 0) > 0) {
        // Sobrepago: se guarda igual, pero se muestra "saldo a favor" primero.
        setSvcOverpay(res.overpay ?? 0);
        return;
      }
      closeEditServices();
      onRefetch?.();
      onClientEdited?.(appointment.id);
    } finally {
      setSvcSaving(false);
    }
  };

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
    setEditServicesOpen(false);
    setSvcError(null);
    setSvcOverlap(null);
    setSvcOverpay(null);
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
  const whatsappMessage = wspMessage('appointment_reminder', {
    nombre: appointment.clientName,
    fecha: formatDate(appointment.date, bizTimezone),
    hora: appointment.time,
    servicios: appointment.serviceNames,
  });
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
    canManage &&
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
    canManage &&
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

  // El dueño puede registrar pagos manuales en cualquier turno con saldo,
  // incluso completados (se paga después de la presta).
  const canManualPayment =
    access.canEdit('agenda') &&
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
      playCheckout();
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
      playCheckout();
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
        setPostnetError(res.error || 'No pudimos registrar el pago con Posnet externo');
        return;
      }
      setPostnetDone({
        remaining: Number(res.remaining ?? 0),
        fullyPaid: !!res.fullyPaid,
      });
      playCheckout();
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
        // Pegado a la izquierda (con unos píxeles de aire), sin bordes ni
        // relleno resaltado: es solo el check con su texto.
        margin: '10px 0 0 8px',
        maxWidth: 320,
        cursor: 'pointer',
      }}
    >
      <input
        type="checkbox"
        checked={applyDiscount}
        onChange={(e) => setApplyDiscount(e.target.checked)}
        style={{ width: 13, height: 13, flexShrink: 0 }}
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
        style={{ flex: '1 1 150px', justifyContent: 'center', padding: '11px 16px', fontSize: 13, whiteSpace: 'nowrap', opacity: confirmingTransfer ? 0.6 : 1 }}
      >
        <TransferenciaIcon style={{ marginRight: 8 }} />
        {confirmingTransfer ? 'Registrando…' : 'Transferencia'}
      </button>
      <button
        onClick={() => {
          setCashError(null);
          setCashDone(null);
          setCashPopupOpen(true);
        }}
        className="ap-today-btn"
        style={{ flex: '1 1 150px', justifyContent: 'center', padding: '11px 16px', fontSize: 13, whiteSpace: 'nowrap' }}
      >
        <EfectivoIcon style={{ marginRight: 8 }} />
        Efectivo
      </button>
      <button
        onClick={() => {
          setPostnetError(null);
          setPostnetDone(null);
          setPostnetPopupOpen(true);
        }}
        className="ap-today-btn"
        style={{ flex: '1 1 150px', justifyContent: 'center', padding: '11px 16px', fontSize: 13, whiteSpace: 'nowrap' }}
      >
        <TarjetaIcon style={{ marginRight: 8 }} />
        Posnet externo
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
          <div className="flex items-center gap-2">
            {/* Duplicar para la semana próxima: abre el alta precargado con
                los mismos datos; el turno original queda intacto. */}
            {canManage && onDuplicate && (
              <button
                onClick={() => onDuplicate(appointment)}
                aria-label="Duplicar para la semana próxima"
                title="Duplicar para la semana próxima"
                className="ap-navbtn"
                style={{ width: 38, height: 38 }}
              >
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <rect x="9" y="9" width="12" height="12" rx="2" />
                  <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" strokeLinecap="round" />
                </svg>
              </button>
            )}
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
            <div className="flex items-center gap-2 min-w-0">
              <p style={{ fontWeight: 700, fontSize: 17, color: 'var(--ap-ink)', lineHeight: 1.2 }} className="truncate">{appointment.clientName}</p>
              {/* Botón "Editar": corrige nombre/teléfono/email de quien sacó
                  el turno. No toca el horario ni los servicios. */}
              {canManage && (
                <button
                  type="button"
                  onClick={openEditClient}
                  aria-label="Editar datos del cliente"
                  title="Editar nombre, teléfono y email"
                  style={{
                    flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    padding: 5, fontSize: 12, fontWeight: 600,
                    borderRadius: 999, cursor: 'pointer',
                    background: 'color-mix(in srgb, var(--color-accent-fill) 12%, transparent)',
                    color: 'var(--color-accent-ink)', border: 'none',
                  }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <path d="M17 3a2.828 2.828 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              )}
            </div>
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

          {/* Fidelidad: estampitas + canje, a la derecha del todo del mismo
              row del cliente (sin recuadro propio que sume altura). */}
          {loyalty && canManage && (
            <div
              style={{
                marginLeft: 'auto', flexShrink: 0,
                display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6,
              }}
            >
              <span
                title={loyalty.ready ? rewardLabel(loyalty.program, loyalty.serviceName) : 'Estampitas de fidelidad'}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap',
                  padding: '4px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700,
                  background: loyalty.ready
                    ? 'var(--color-accent-600)'
                    : 'color-mix(in srgb, var(--color-accent-fill) 12%, transparent)',
                  color: loyalty.ready ? '#fff' : 'var(--color-accent-ink)',
                }}
              >
                {Math.min(loyalty.progress, loyalty.program.visits_required)}/{loyalty.program.visits_required} ★
                {loyalty.ready && ' ¡Premio!'}
              </span>
              {loyalty.ready && (
                <button
                  type="button"
                  onClick={() => void handleRedeem()}
                  disabled={loyaltyBusy}
                  style={{
                    padding: '6px 12px', fontSize: 12, fontWeight: 700, borderRadius: 10,
                    cursor: loyaltyBusy ? 'wait' : 'pointer',
                    background: 'var(--color-accent-600)', color: '#fff', border: 'none',
                    opacity: loyaltyBusy ? 0.6 : 1,
                  }}
                >
                  {loyaltyBusy ? 'Canjeando…' : 'Canjear premio'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Personal asignado — quién da el turno. Cualquier miembro con
            acceso a Agenda puede asignar (UPDATE directo de la columna). */}
        <div className="ap-card" style={{ padding: '12px 14px' }}>
          {/* El dato de "es tu turno / a cargo de" va a la derecha del título
              para no gastar una línea extra. */}
          <div className="flex items-center justify-between gap-2" style={{ marginBottom: 8 }}>
            <p className="ap-kicker" style={{ fontSize: 9 }}>Personal asignado</p>
            {assignedName && (
              <p style={{ fontSize: 11, color: 'var(--ap-muted)', margin: 0, textAlign: 'right' }}>
                {appointment.assignedEmployeeId === user?.id
                  ? 'Es tu turno: en la grilla lo vas a ver destacado.'
                  : `A cargo de ${assignedName}.`}
              </p>
            )}
          </div>
          {canManage ? (
            <DropdownSelect
              value={appointment.assignedEmployeeId ?? ''}
              disabled={assignSaving}
              onChange={(v) => { void handleAssignChange(v); }}
              ariaLabel="Personal asignado al turno"
              triggerClassName="ed-input flex items-center justify-between gap-2 text-left"
              triggerStyle={{
                padding: '9px 12px', fontSize: 14, fontWeight: 600,
                borderRadius: 12, cursor: assignSaving ? 'wait' : 'pointer',
                background: 'var(--ap-surface)', color: 'var(--ap-ink)',
                border: '1.5px solid var(--ap-border)',
              }}
              options={[
                { value: '', label: 'Sin asignar' },
                ...assignMembers.map((m) => ({
                  value: m.user_id,
                  label: `${m.full_name}${m.user_id === user?.id ? ' (vos)' : ''} · ${m.member_title || roleLabel(m.role)}`,
                })),
              ]}
            />
          ) : (
            <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--ap-ink)', margin: 0 }}>
              {assignedName ?? 'Sin asignar'}
            </p>
          )}
          {assignError && (
            <p style={{ fontSize: 12, color: 'var(--ap-danger, #F43F5E)', margin: '6px 0 0' }}>{assignError}</p>
          )}
        </div>

        {/* Time — compacto: la fecha reemplaza al título "Horario" (centrada
            arriba) y todo lo demás va en UNA sola línea: las horas, la
            duración y el badge de estado. "Hoy" aparece antes de las horas
            cuando el turno es de hoy. */}
        <div className="ap-card" style={{ padding: '12px 14px' }}>
          <p className="ap-kicker" style={{ fontSize: 9, marginBottom: 8, textAlign: 'center', textTransform: 'capitalize' }}>
            {new Date(appointment.date + 'T00:00:00').toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flexWrap: 'wrap' }}>
              {appointment.date === todayStr && (
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--ap-muted)', marginRight: 2 }}>Hoy</span>
              )}
              <span className="ap-mono" style={{ fontSize: 20, fontWeight: 700, color: 'var(--ap-ink)', lineHeight: 1, whiteSpace: 'nowrap' }}>{appointment.time}</span>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: 'var(--ap-muted)', flexShrink: 0 }} aria-hidden="true">
                <path d="M5 12h14" strokeLinecap="round" />
                <path d="M12 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className="ap-mono" style={{ fontSize: 20, fontWeight: 700, color: 'var(--ap-ink)', lineHeight: 1, whiteSpace: 'nowrap' }}>{appointment.endTime}</span>
              <span style={{ fontSize: 11, color: 'var(--ap-muted)', whiteSpace: 'nowrap' }}>
                {appointment.totalDuration} min
                {appointment.totalDuration >= 60 && ` (${Math.floor(appointment.totalDuration / 60)}h${appointment.totalDuration % 60 > 0 ? ` ${appointment.totalDuration % 60}m` : ''})`}
              </span>
            </div>
            <span style={{ flexShrink: 0 }}><ApStatusBadge status={appointment.status} /></span>
          </div>
        </div>

        {/* Service info */}
        <div className="ap-card" style={{ padding: '16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
            <p className="ap-kicker" style={{ fontSize: 9, margin: 0 }}>Servicios</p>
            {/* Edición de servicios: permite cambiarlos aunque el turno ya tenga
                pagos (el saldo se recalcula; los pagos quedan de historial). */}
            {canEditServices && (
              <button
                type="button"
                onClick={openEditServices}
                aria-label="Editar servicios"
                title="Cambiar los servicios del turno"
                style={{
                  flexShrink: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  padding: 5, fontSize: 12, fontWeight: 600,
                  borderRadius: 999, cursor: 'pointer',
                  background: 'color-mix(in srgb, var(--color-accent-fill) 12%, transparent)',
                  color: 'var(--color-accent-ink)', border: 'none',
                }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                  <path d="M17 3a2.828 2.828 0 114 4L7.5 20.5 2 22l1.5-5.5L17 3z" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            )}
          </div>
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
                                ? `Posnet externo · ${p.card_type === 'debit' ? 'débito' : 'crédito'}`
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
                        + pagos manuales (transferencia, efectivo, Postnet).
                        Grilla 2 columnas: los 4 botones miden lo mismo de
                        ancho; si solo hay menos, se reparten solas. */}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
                      {canChargeDeposit && (
                        <button
                          onClick={() => handleSendPaymentLink('deposit')}
                          disabled={mpLinkLoading || !mpReady}
                          className="ap-today-btn"
                          style={{
                            flex: '1 1 170px',
                            padding: '11px 16px',
                            fontSize: 13,
                            whiteSpace: 'nowrap',
                            opacity: mpLinkLoading || !mpReady ? 0.55 : 1,
                            cursor: mpReady ? undefined : 'not-allowed',
                          }}
                        >
                          <MpLogo size={18} style={{ marginRight: 6 }} />
                          {mpLinkLoading
                            ? 'Generando link…'
                            : mpChecking
                              ? 'Comprobando Mercado Pago…'
                              : 'Mercado Pago · Seña'}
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
                            whiteSpace: 'nowrap',
                            opacity: mpLinkLoading || !mpReady ? 0.55 : 1,
                            cursor: mpReady ? undefined : 'not-allowed',
                          }}
                        >
                          <MpLogo size={18} style={{ marginRight: 6 }} />
                          {mpLinkLoading
                            ? 'Generando link…'
                            : mpChecking
                              ? 'Comprobando Mercado Pago…'
                              : 'Mercado Pago'}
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
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8 }}>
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
          {/* Fila de reagendar + Google Calendar: "Reagendar turno" ocupa 4/5
              del ancho y el link de Calendar queda como botón redondo de solo
              ícono al lado derecho (1/5). */}
          <div style={{ display: 'flex', gap: 8 }}>
            {canManage && (appointment.status === 'pending' || appointment.status === 'confirmed') && (
              <button onClick={() => onReschedule(appointment)} className="ap-today-btn" style={{ flex: '4 1 0', justifyContent: 'center', padding: '13px 18px', fontSize: 14, whiteSpace: 'nowrap' }}>
                Reagendar turno
              </button>
            )}
            {canAddToCalendar && (
              <a
                href={googleCalendarUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ap-today-btn"
                aria-label="Agregar a Google Calendar"
                title="Se abre Google Calendar con el turno precargado. Es una copia: si lo reagendás o cancelás en Neudi, el evento de Google no se modifica."
                style={{ flex: '1 1 0', justifyContent: 'center', padding: '13px 0', textDecoration: 'none', borderRadius: 999 }}
              >
                {/* Logo oficial de Google Calendar (no un ícono genérico). */}
                <GoogleCalendarLogo size={18} />
              </a>
            )}
          </div>
          {/* Modo solo lectura: el detalle se ve completo pero nadie puede
              cambiar el estado del turno (lo hace el propietario/admin). */}
          {canManage && (appointment.status === 'pending' || appointment.status === 'requires_deposit') && (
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
          {canManage && appointment.status === 'deposit_expired' && (
            <button onClick={() => { onUpdateStatus(appointment.id, 'cancelled'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
              Cancelar turno
            </button>
          )}
          {canManage && appointment.status === 'confirmed' && (
            <>
              <button onClick={() => { onUpdateStatus(appointment.id, 'completed'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
                Marcar como completado
              </button>
              <button onClick={() => { onUpdateStatus(appointment.id, 'no_show'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
                Marcar como no asistió
              </button>
              <button onClick={() => { onUpdateStatus(appointment.id, 'cancelled'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
                Cancelar turno
              </button>
            </>
          )}
          {canManage && appointment.status === 'completed' && (
            <button onClick={() => { onUpdateStatus(appointment.id, 'no_show'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
              Marcar como no asistió
            </button>
          )}
          {canManage && appointment.status === 'no_show' && (
            <>
              <button onClick={() => { onUpdateStatus(appointment.id, 'confirmed'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
                Revertir a confirmado
              </button>
              <button onClick={() => { onUpdateStatus(appointment.id, 'completed'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
                Marcar como completado
              </button>
            </>
          )}
          {!canManage && (
            <div
              style={{
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
                padding: '12px 16px', borderRadius: 16, fontSize: 13, fontWeight: 600,
                background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)',
                color: 'var(--ap-muted)',
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              Modo solo lectura — solo el propietario o un administrador pueden modificar el turno.
            </div>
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
                  Cobrar con Posnet externo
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

    {/* Popup de edición de datos del cliente — se apila ENCIMA del modal del
        turno (z-60 > z-50; role="dialog" para que el gesto "atrás" y el ESC
        cierren primero este). */}
    {editClientOpen && (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ap-edit-client-title"
      >
        <div
          className="absolute inset-0"
          style={{ background: 'rgba(18, 12, 8, 0.5)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }}
          onClick={editSaving ? undefined : closeEditClient}
        />
        <div
          className="ap-card relative w-full"
          style={{ maxWidth: 380, padding: '18px 20px 20px', boxShadow: 'var(--ap-shadow-lg)' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
            <h3 id="ap-edit-client-title" className="ap-display" style={{ fontSize: 17, fontWeight: 700, color: 'var(--ap-ink)' }}>
              Editar datos del cliente
            </h3>
            <button
              onClick={closeEditClient}
              disabled={editSaving}
              aria-label="Cerrar"
              className="ap-navbtn"
              style={{ width: 32, height: 32, opacity: editSaving ? 0.5 : 1 }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          <p style={{ fontSize: 12, color: 'var(--ap-muted)', marginBottom: 14 }}>
            Se actualiza solo este turno. El horario y los servicios quedan como están.
          </p>

          <label htmlFor="ap-edit-name" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ap-muted)', marginBottom: 6 }}>
            Nombre *
          </label>
          <input
            id="ap-edit-name"
            type="text"
            value={editName}
            onChange={(e) => { setEditName(e.target.value); setEditError(null); }}
            placeholder="Nombre y apellido"
            autoComplete="off"
            style={{
              width: '100%', padding: '10px 12px', fontSize: 14, fontWeight: 600,
              color: 'var(--ap-ink)', background: 'transparent',
              border: '1px solid var(--ap-hairline)', borderRadius: 12, outline: 'none',
              marginBottom: 10,
            }}
          />

          <label htmlFor="ap-edit-phone" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ap-muted)', marginBottom: 6 }}>
            Teléfono
          </label>
          <input
            id="ap-edit-phone"
            type="tel"
            inputMode="tel"
            value={editPhone}
            onChange={(e) => { setEditPhone(e.target.value); setEditError(null); }}
            placeholder="Ej: 11 1234-5678"
            autoComplete="off"
            style={{
              width: '100%', padding: '10px 12px', fontSize: 14, fontWeight: 600,
              color: 'var(--ap-ink)', background: 'transparent',
              border: '1px solid var(--ap-hairline)', borderRadius: 12, outline: 'none',
              marginBottom: 10,
            }}
          />

          <label htmlFor="ap-edit-email" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--ap-muted)', marginBottom: 6 }}>
            Email
          </label>
          <input
            id="ap-edit-email"
            type="email"
            value={editEmail}
            onChange={(e) => { setEditEmail(e.target.value); setEditError(null); }}
            placeholder="Ej: maria@email.com"
            autoComplete="off"
            style={{
              width: '100%', padding: '10px 12px', fontSize: 14, fontWeight: 600,
              color: 'var(--ap-ink)', background: 'transparent',
              border: '1px solid var(--ap-hairline)', borderRadius: 12, outline: 'none',
              marginBottom: 4,
            }}
          />

          {editError && (
            <p style={{ fontSize: 12, color: '#E11D48', fontWeight: 600 }}>{editError}</p>
          )}

          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button
              onClick={closeEditClient}
              disabled={editSaving}
              className="ap-today-btn"
              style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: editSaving ? 0.5 : 1 }}
            >
              Cancelar
            </button>
            <button
              onClick={handleEditClientSave}
              disabled={editSaving || !editName.trim()}
              className="ap-cta"
              style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: editSaving || !editName.trim() ? 0.55 : 1 }}
            >
              {editSaving ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </div>
      </div>
    )}
    {/* Popup de edición de SERVICIOS — se apila ENCIMA del modal del turno.
        Tres vistas: selección (checkboxes + preview), aviso de solapamiento
        ("continuar igualmente") y confirmación de sobrepago ("saldo a favor"). */}
    {editServicesOpen && (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ap-edit-services-title"
      >
        <div
          className="absolute inset-0"
          style={{ background: 'rgba(18, 12, 8, 0.5)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)' }}
          onClick={svcSaving ? undefined : closeEditServices}
        />
        <div
          className="ap-card relative w-full"
          style={{ maxWidth: 400, maxHeight: '85vh', display: 'flex', flexDirection: 'column', padding: '18px 20px 20px', boxShadow: 'var(--ap-shadow-lg)' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
            <h3 id="ap-edit-services-title" className="ap-display" style={{ fontSize: 17, fontWeight: 700, color: 'var(--ap-ink)' }}>
              {svcOverpay != null ? 'Cambios guardados' : 'Editar servicios'}
            </h3>
            <button
              onClick={svcSaving && svcOverpay == null ? undefined : closeEditServices}
              disabled={svcSaving && svcOverpay == null}
              aria-label="Cerrar"
              className="ap-navbtn"
              style={{ width: 32, height: 32, opacity: svcSaving && svcOverpay == null ? 0.5 : 1 }}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </div>

          {svcOverpay != null ? (
            /* ── Vista 3: sobrepago guardado, saldo a favor (solo informativo) ── */
            <div>
              <p style={{ fontSize: 14, color: 'var(--ap-ink)', marginBottom: 10 }}>
                Los servicios quedaron actualizados. Como el cliente ya había pagado más de lo
                que cuestan, le sobra plata:
              </p>
              <p style={{ fontSize: 14, color: 'var(--ap-ink)', marginBottom: 14 }}>
                <strong className="ap-mono">Saldo a favor: ${svcOverpay.toLocaleString('es-AR')}</strong>
              </p>
              <p style={{ fontSize: 12, color: 'var(--ap-muted)', marginBottom: 4 }}>
                Es solo informativo: NO se descuenta automáticamente de futuros turnos. Queda
                anotado en el cierre de caja como "a devolver" por si toca reintegrar.
              </p>
              <button
                onClick={() => {
                  closeEditServices();
                  onRefetch?.();
                  onClientEdited?.(appointment.id);
                }}
                className="ap-cta"
                style={{ width: '100%', justifyContent: 'center', padding: '12px 16px', fontSize: 14, marginTop: 16 }}
              >
                Listo
              </button>
            </div>
          ) : svcOverlap ? (
            /* ── Vista 2: solapamiento — preguntar antes de pisar el otro turno ── */
            <div>
              <p style={{ fontSize: 14, color: 'var(--ap-ink)', marginBottom: 10 }}>
                Esta modificación excede el tiempo con otro turno:
              </p>
              <div style={{ marginBottom: 12 }}>
                {svcOverlap.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
                      padding: '8px 10px', marginBottom: 6, borderRadius: 10,
                      background: 'color-mix(in srgb, #E11D48 8%, transparent)',
                      fontSize: 13,
                    }}
                  >
                    <span style={{ color: 'var(--ap-ink)', fontWeight: 600 }} className="truncate">{c.customer_name}</span>
                    <span className="ap-mono" style={{ color: 'var(--ap-ink)', flexShrink: 0 }}>{fmtOverlapTime(c.start_at)}</span>
                  </div>
                ))}
              </div>
              <p style={{ fontSize: 12, color: 'var(--ap-muted)', marginBottom: 4 }}>
                ¿Continuar igualmente? El horario del turno no cambia; solo se ajusta la duración.
              </p>
              <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
                <button
                  onClick={() => setSvcOverlap(null)}
                  disabled={svcSaving}
                  className="ap-today-btn"
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: svcSaving ? 0.5 : 1 }}
                >
                  Volver
                </button>
                <button
                  onClick={() => saveServices(true)}
                  disabled={svcSaving}
                  className="ap-cta"
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: svcSaving ? 0.55 : 1 }}
                >
                  {svcSaving ? 'Guardando…' : 'Continuar igualmente'}
                </button>
              </div>
            </div>
          ) : (
            /* ── Vista 1: selección de servicios ── */
            <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0, flex: 1 }}>
              <p style={{ fontSize: 12, color: 'var(--ap-muted)', marginBottom: 10 }}>
                Los pagos ya registrados quedan como historial; el saldo se recalcula solo.
              </p>

              <div style={{ overflowY: 'auto', minHeight: 0, marginBottom: 10 }}>
                {svcLoading ? (
                  <p style={{ fontSize: 13, color: 'var(--ap-muted)', padding: '8px 0' }}>Cargando…</p>
                ) : svcCatalog.length === 0 ? (
                  <p style={{ fontSize: 13, color: 'var(--ap-muted)', padding: '8px 0' }}>
                    No hay servicios activos para este negocio.
                  </p>
                ) : (
                  svcCatalog.map((svc) => {
                    const checked = svcSelected.has(svc.id);
                    return (
                      <label
                        key={svc.id}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 10,
                          padding: '9px 10px', borderRadius: 10, cursor: 'pointer',
                          background: checked ? 'color-mix(in srgb, var(--color-accent-fill) 10%, transparent)' : 'transparent',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleService(svc.id)}
                          style={{ width: 16, height: 16, accentColor: 'var(--color-accent-500)', flexShrink: 0 }}
                        />
                        <span style={{ flex: 1, fontSize: 14, color: 'var(--ap-ink)', minWidth: 0 }} className="truncate">{svc.name}</span>
                        <span className="ap-mono" style={{ fontSize: 13, fontWeight: 600, color: 'var(--ap-ink)', flexShrink: 0 }}>
                          ${Number(svc.price).toLocaleString('es-AR')}
                        </span>
                        <span style={{ fontSize: 12, color: 'var(--ap-muted)', flexShrink: 0 }}>
                          {svc.duration_minutes}′
                        </span>
                      </label>
                    );
                  })
                )}
              </div>

              {/* Preview en vivo: total, duración y fin nuevo. */}
              <div style={{ borderTop: '1px solid var(--ap-hairline-soft)', paddingTop: 8, marginBottom: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 14 }}>
                  <span style={{ fontWeight: 700, color: 'var(--ap-ink)' }}>Total nuevo</span>
                  <span className="ap-mono" style={{ fontWeight: 700, fontSize: 16, color: 'var(--ap-ink)' }}>
                    ${svcNewTotal.toLocaleString('es-AR')}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: 'var(--ap-muted)', marginTop: 4 }}>
                  <span>Duración: {svcNewDuration} min</span>
                  <span className="ap-mono">Fin nuevo: {svcNewEndTime || '—'}</span>
                </div>
              </div>

              {svcError && (
                <p style={{ fontSize: 12, color: '#E11D48', fontWeight: 600, marginBottom: 4 }}>{svcError}</p>
              )}

              <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                <button
                  onClick={closeEditServices}
                  disabled={svcSaving}
                  className="ap-today-btn"
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: svcSaving ? 0.5 : 1 }}
                >
                  Cancelar
                </button>
                <button
                  onClick={() => saveServices(false)}
                  disabled={svcSaving || svcSelected.size === 0 || !svcChanged}
                  className="ap-cta"
                  style={{ flex: 1, justifyContent: 'center', padding: '11px 16px', fontSize: 13, opacity: svcSaving || svcSelected.size === 0 || !svcChanged ? 0.55 : 1 }}
                >
                  {svcSaving ? 'Guardando…' : 'Guardar'}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    )}
    </>
  );
}