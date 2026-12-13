import { supabase, type Service } from '@/lib/supabase';
import type { Slot, AppointmentStatus, AppointmentStatusLower } from '@/types';
import { buildTimestampISO, parseLocalDate } from '@/utils/dateTime';
import { toDbStatus } from '@/utils/status';

const VALID_TRANSITIONS: Record<AppointmentStatus, AppointmentStatus[]> = {
  PENDING: ['CONFIRMED', 'CANCELLED', 'EXPIRED'],
  CONFIRMED: ['COMPLETED', 'NO_SHOW', 'CANCELLED'],
  REQUIRES_DEPOSIT: ['CONFIRMED', 'EXPIRED', 'CANCELLED'],
  DEPOSIT_EXPIRED: ['CONFIRMED', 'CANCELLED', 'EXPIRED'],
  REJECTED: [],
  EXPIRED: [],
  CANCELLED: [],
  COMPLETED: ['NO_SHOW'],
  NO_SHOW: ['CONFIRMED', 'COMPLETED'],
};

export function validateTransition(from: AppointmentStatus, to: AppointmentStatus): boolean {
  const allowed = VALID_TRANSITIONS[from];
  if (!allowed) return false;
  return allowed.includes(to);
}

export function isTerminalStatus(status: AppointmentStatus): boolean {
  return VALID_TRANSITIONS[status] === undefined || VALID_TRANSITIONS[status].length === 0;
}

export function getValidTransitions(from: AppointmentStatus): AppointmentStatus[] {
  return VALID_TRANSITIONS[from] || [];
}

export interface CreateAppointmentInput {
  businessSlug: string;
  serviceIds: string[];
  date: string; // YYYY-MM-DD
  time: string; // HH:mm (in business timezone)
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerNotes?: string;
}

export interface AvailableSlotsResponse {
  success: boolean;
  date: string;
  slots: Array<{ time: string; available: boolean }>;
}

export async function getAvailableSlots(
  businessSlug: string,
  serviceIds: string[],
  date: string,
  excludeAppointments?: string[],
  totalDuration?: number
): Promise<Slot[]> {
  const { data, error } = await supabase.rpc('get_available_slots', {
    p_business_slug: businessSlug,
    p_service_ids: serviceIds,
    p_date: date,
    p_exclude_appointment_id: excludeAppointments?.[0] || null,
  } as any) as {
    data:
      | Array<{ time: string; available: boolean }>
      | { date: string; slots: Array<{ time: string; available: boolean }> }
      | null;
    error: unknown;
  };

  if (error) {
    console.error('Error fetching available slots:', error);
    return [];
  }

  // The RPC returns { date, slots } but the type may be the raw array
  const slots = data && typeof data === 'object' && !Array.isArray(data) && 'slots' in data
    ? (data as { slots: Array<{ time: string; available: boolean }> }).slots
    : (Array.isArray(data) ? data : []);

  // Return ALL slots (both available and unavailable) so the UI can show disabled times
  return slots.map((s) => ({
    time: s.time,
    available: s.available,
  }));
}

export async function createAppointment(input: CreateAppointmentInput): Promise<{ success: boolean; appointmentId?: string; error?: string }> {
  try {
    if (input.serviceIds.length === 0) {
      return { success: false, error: 'Debe seleccionar al menos un servicio' };
    }

    // Fetch all services to get total duration and business timezone
    const { data: services, error: svcError } = await supabase
      .from('services')
      .select('duration_minutes, business_id')
      .in('id', input.serviceIds)
      .eq('is_active', true)
      .eq('is_deleted', false) as { data: Array<{ duration_minutes: number; business_id: string }> | null; error: unknown };

    if (svcError || !services || services.length === 0) {
      return { success: false, error: 'Servicio no encontrado' };
    }

    if (services.length !== input.serviceIds.length) {
      return { success: false, error: 'Uno o más servicios no encontrados' };
    }

    const totalDurationMinutes = services.reduce((sum, s) => sum + (s.duration_minutes || 0), 0);
    
    // Get business timezone
    const { data: business } = await supabase
      .from('businesses')
      .select('timezone')
      .eq('slug', input.businessSlug)
      .single() as { data: { timezone: string } | null; error: unknown };

    const bizTimezone = business?.timezone || 'America/Argentina/Buenos_Aires';

    // Calculate end time in business local timezone (handle day rollover)
    const [startHours, startMinutes] = input.time.split(':').map(Number);
    let endTotalMinutes = startHours * 60 + startMinutes + totalDurationMinutes;
    let endDayOffset = 0;
    if (endTotalMinutes >= 1440) {
      endDayOffset = Math.floor(endTotalMinutes / 1440);
      endTotalMinutes -= endDayOffset * 1440;
    }
    const endHours = Math.floor(endTotalMinutes / 60);
    const endMins = endTotalMinutes % 60;

    // Parse start date and add day offset for end date (safe timezone handling)
    const startDateObj = parseLocalDate(input.date, bizTimezone);
    const endDateObj = new Date(startDateObj.getTime() + endDayOffset * 86400000);
    
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: bizTimezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const endParts = formatter.formatToParts(endDateObj);
    const endYear = endParts.find(p => p.type === 'year')?.value || '';
    const endMonth = endParts.find(p => p.type === 'month')?.value || '';
    const endDay = endParts.find(p => p.type === 'day')?.value || '';
    const endDateStr = `${endYear}-${endMonth}-${endDay}`;

    // Build timestamps in business timezone → UTC ISO strings
    const startISO = buildTimestampISO(input.date, input.time, bizTimezone);
    const endISO = buildTimestampISO(endDateStr, `${String(endHours).padStart(2, '0')}:${String(endMins).padStart(2, '0')}`, bizTimezone);

    const { data, error } = await supabase.rpc('create_public_appointment', {
      p_business_slug: input.businessSlug,
      p_service_ids: input.serviceIds,
      p_customer_name: input.customerName,
      p_customer_phone: input.customerPhone,
      p_customer_email: input.customerEmail || null,
      p_start_at: startISO,
      p_end_at: endISO,
      p_notes: input.customerNotes ?? null,
      p_exclude_appointment_id: null,
    } as any) as { data: { success: boolean; appointment_id?: string; message?: string; error?: string; total_duration?: number; total_price?: number } | null; error: unknown };

    console.log('[createAppointment] Raw RPC result:', { data, error });

    if (error) {
      const errObj = error as Record<string, unknown>;
      if ('success' in errObj || 'message' in errObj || 'error' in errObj) {
        // Custom error from RPC
        if (errObj.success === false) {
          return { success: false, error: (errObj.message as string) || 'Error al crear la reserva' };
        }
        return { success: false, error: 'Error al crear la reserva' };
      }
      return { success: false, error: 'Error al crear la reserva' };
    }

    if (!data) {
      console.error('[createAppointment] No response from RPC');
      return { success: false, error: 'Error al crear la reserva. Intentá nuevamente.' };
    }

    console.log('[createAppointment] Parsed response:', data);

    if (data.success === false || !data.success) {
      const errMsg = data.message || data.error || 'Error al crear la reserva';
      console.log('[createAppointment] Business error:', errMsg);
      return { success: false, error: errMsg };
    }

    return {
      success: true,
      appointmentId: data.appointment_id,
    };
  } catch (e) {
    console.error('Error creating appointment:', e);
    return { success: false, error: String(e) };
  }
}

export async function updateAppointmentStatus(
  appointmentId: string,
  status: AppointmentStatus
): Promise<{ success: boolean; error?: string }> {
  try {
    const { data: existing } = await supabase
      .from('appointments')
      .select('status')
      .eq('id', appointmentId)
      .single() as { data: { status: string } | null; error: unknown };

    if (!existing) {
      return { success: false, error: 'Turno no encontrado' };
    }

    const currentStatus = existing.status as AppointmentStatus;
    const validTargets = VALID_TRANSITIONS[currentStatus];

    if (!validTargets || !validTargets.includes(status)) {
      return {
        success: false,
        error: `Transición inválida: ${currentStatus} → ${status}`,
      };
    }

    const { error } = await ((supabase as any).from('appointments').update({ status }).eq('id', appointmentId) as { error: unknown });

    if (error) {
      console.error('Error updating appointment:', error);
      return { success: false, error: String(error) };
    }

    return { success: true };
  } catch (e) {
    console.error('Error updating appointment:', e);
    return { success: false, error: String(e) };
  }
}

export async function updateAppointmentStatusLower(
  appointmentId: string,
  status: AppointmentStatusLower
): Promise<{ success: boolean; error?: string }> {
  return updateAppointmentStatus(appointmentId, toDbStatus(status));
}

/**
 * Confirma la seña de un turno como paga por transferencia (RPC del servidor,
 * solo OWNER/ADMIN). Sirve para turnos PENDING, REQUIRES_DEPOSIT y hasta
 * DEPOSIT_EXPIRED (reactivación).
 */
export async function markDepositPaidByTransfer(
  appointmentId: string
): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await ((supabase as any).rpc('mark_deposit_paid_by_transfer', {
    p_appointment_id: appointmentId,
  })) as { data: { success: boolean; message?: string; error?: string } | null; error: unknown };

  if (error) {
    console.error('Error marcando seña pagada:', error);
    const msg = (error as { message?: string })?.message;
    return { success: false, error: msg || 'No pudimos confirmar la transferencia' };
  }
  if (!data?.success) {
    return { success: false, error: data?.message || 'No pudimos confirmar la transferencia' };
  }
  return { success: true };
}

export interface ManualPaymentResult {
  success: boolean;
  /** Cuánto entregó el cliente (efectivo) o lo que recibiste (transferencia/postnet). */
  amountPaid?: number;
  /** Vuelto calculado por el servidor (solo efectivo). */
  change?: number;
  /** Lo que el turno debía ANTES de este pago. */
  owed?: number;
  /** Si con este pago el turno quedó saldado. */
  fullyPaid?: boolean;
  /** Lo que sigue debiendo si fue un pago parcial. */
  remaining?: number;
  error?: string;
}

/**
 * Registra un pago manual del turno (efectivo, transferencia o Postnet externo)
 * — RPC record_manual_payment (solo OWNER/ADMIN). El servidor calcula cuánto
 * debe el turno (total − seña pagada − pagos MP − pagos manuales previos) y el
 * vuelto en efectivo; admite pagos parciales. Con `settleFull` el turno queda
 * saldado igual (transferencias con descuento: se registra el monto recibido y
 * se da por pago el resto). `amountDue` es el monto que realmente se debe en
 * este cobro (con el descuento de configuración aplicado): el servidor calcula
 * el vuelto y el "queda pago" contra ese monto en vez del total. `cardType`
 * es obligatorio solo para Postnet ('debit' | 'credit'): el cierre de caja
 * discrimina la tarjeta en su categoría.
 */
export async function recordManualPayment(
  appointmentId: string,
  method: 'cash' | 'transfer' | 'postnet',
  amountPaid: number,
  opts?: { settleFull?: boolean; note?: string; amountDue?: number; cardType?: 'debit' | 'credit' }
): Promise<ManualPaymentResult> {
  const { data, error } = await ((supabase as any).rpc('record_manual_payment', {
    p_appointment_id: appointmentId,
    p_method: method,
    p_amount_paid: amountPaid,
    p_settle_full: opts?.settleFull ?? false,
    p_note: opts?.note ?? null,
    p_amount_due: opts?.amountDue ?? null,
    p_card_type: opts?.cardType ?? null,
  })) as {
    data: {
      success: boolean;
      amount_paid?: number;
      change?: number;
      owed?: number;
      fully_paid?: boolean;
      remaining?: number;
      error?: string;
      message?: string;
    } | null;
    error: unknown;
  };

  if (error) {
    console.error('Error registrando pago manual:', error);
    const msg = (error as { message?: string })?.message;
    return { success: false, error: msg || 'No pudimos registrar el pago' };
  }
  if (!data?.success) {
    return { success: false, error: data?.message || 'No pudimos registrar el pago' };
  }
  return {
    success: true,
    amountPaid: data.amount_paid ?? amountPaid,
    change: data.change,
    owed: data.owed,
    fullyPaid: data.fully_paid,
    remaining: data.remaining,
  };
}

/**
 * Crea un link de pago (Checkout PRO de Mercado Pago) para un turno.
 * Llama a la edge function mp-create-preference (el monto lo calcula el servidor
 * a partir del snapshot de seña con importes exactos — modelo v6, sin recargo
 * de comisión). Devuelve init_point para copiar/enviar al cliente.
 *
 * scope:
 *   - "deposit" (default): la seña del turno.
 *   - "total": el total del turno, o el resto si la seña ya está paga.
 */
export async function createDepositPaymentLink(
  appointmentId: string,
  scope: 'deposit' | 'total' = 'deposit'
): Promise<{ success: boolean; initPoint?: string; amount?: number; error?: string }> {
  const { data, error } = await supabase.functions.invoke('mp-create-preference', {
    body: { appointment_id: appointmentId, scope },
  }) as { data: { init_point?: string; amount?: number; error?: string; message?: string } | null; error: unknown };

  if (error) {
    console.error('Error creando link de pago:', error);
    // functions.invoke mete el error HTTP en FunctionsHttpError; el body JSON
    // (con el message de la fn) vive en error.context (un Response).
    let message: string | undefined;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const body = (await ctx.json()) as { message?: string };
        message = body?.message;
      } catch { /* body no JSON */ }
    }
    return { success: false, error: message || 'No pudimos generar el link de pago' };
  }
  if (!data?.init_point) {
    return { success: false, error: data?.message || 'No pudimos generar el link de pago' };
  }
  return { success: true, initPoint: data.init_point, amount: data.amount };
}

/** Un turno que pisa con la duración nueva (respuesta de update_appointment_services). */
export interface ServiceOverlapConflict {
  id: string;
  start_at: string;
  customer_name: string;
}

export interface UpdateServicesResult {
  success: boolean;
  /** El turno quedó con solapamiento y el front debe preguntar "¿continuar?". */
  overlap?: ServiceOverlapConflict[] | null;
  total?: number;
  paid?: number;
  /** Pagado > total nuevo: sobrepago (solo informativo, "saldo a favor"). */
  overpay?: number;
  status?: string;
  endAt?: string;
  error?: string;
}

/**
 * Cambia los servicios de un turno YA creado — RPC update_appointment_services
 * (OWNER/ADMIN/STAFF; los pagos quedan como historial y el saldo se recalcula).
 *
 * allowOverlap=false (default): si la duración nueva pisa otro turno vivo, la
 * RPC NO toca nada y devuelve `overlap` — el front pregunta y reintenta con
 * true. expectedUpdatedAt: concurrency optimista (si el turno cambió mientras
 * se editaba, la RPC falla con APPOINTMENT_STALE).
 */
export async function updateAppointmentServices(
  appointmentId: string,
  serviceIds: string[],
  opts?: { allowOverlap?: boolean; expectedUpdatedAt?: string | null }
): Promise<UpdateServicesResult> {
  const { data, error } = await ((supabase as any).rpc('update_appointment_services', {
    p_appointment_id: appointmentId,
    p_service_ids: serviceIds,
    p_allow_overlap: opts?.allowOverlap ?? false,
    p_expected_updated_at: opts?.expectedUpdatedAt ?? null,
  })) as { data: Record<string, unknown> | null; error: unknown };

  if (error) {
    console.error('Error editando servicios del turno:', error);
    const raw = String((error as { message?: string })?.message || '');
    // La RPC lanza excepciones con códigos: se traducen a mensajes amables.
    if (raw.includes('APPOINTMENT_STALE')) {
      return { success: false, error: 'El turno se modificó en otra pantalla. Cerrá y volvé a abrirlo.' };
    }
    if (raw.includes('STATUS_NOT_EDITABLE')) {
      return { success: false, error: 'Este turno ya no se puede editar (estado distinto).' };
    }
    if (raw.includes('SERVICES_REQUIRED')) {
      return { success: false, error: 'Elegí al menos un servicio.' };
    }
    if (raw.includes('SERVICE_NOT_FOUND')) {
      return { success: false, error: 'Algún servicio elegido ya no existe.' };
    }
    if (raw.includes('FORBIDDEN')) {
      return { success: false, error: 'No tenés permiso para editar los servicios.' };
    }
    return { success: false, error: 'No pudimos guardar los cambios. Intentá de nuevo.' };
  }

  const overlap = (data?.overlap ?? null) as ServiceOverlapConflict[] | null;
  if (overlap && overlap.length > 0) {
    // No se guardó nada: el front decide si continuar igualmente.
    return { success: false, overlap };
  }
  return {
    success: true,
    overlap: null,
    total: data?.total != null ? Number(data.total) : undefined,
    paid: data?.paid != null ? Number(data.paid) : undefined,
    overpay: data?.overpay != null ? Number(data.overpay) : undefined,
    status: (data?.status as string) ?? undefined,
    endAt: (data?.end_at as string) ?? undefined,
  };
}

export async function getBusinessAppointments(
  businessId: string,
  date?: string
): Promise<any[]> {
  let query = supabase
    .from('appointments')
    .select(`
      *,
      appointment_services:appointment_services(service_name, duration_minutes, price)
    `)
    .eq('business_id', businessId)
    .order('start_at', { ascending: true });

  if (date) {
    // date is YYYY-MM-DD, match start_at::date
    query = query.eq('start_at::date', date);
  }

  const { data, error } = await query as { data: any[] | null; error: string | null };

  if (error) {
    console.error('Error fetching appointments:', error);
    return [];
  }

  return data || [];
}

export async function getCustomerAppointments(phone: string): Promise<any[]> {
  const { data, error } = await supabase
    .from('appointments')
    .select(`
      *,
      appointment_services:appointment_services(service_name, duration_minutes, price)
    `)
    .eq('customer_phone', phone)
    .order('start_at', { ascending: false }) as { data: any[] | null; error: string | null };

  if (error) {
    console.error('Error fetching customer appointments:', error);
    return [];
  }

  return data || [];
}

export interface RescheduleAppointmentInput {
  appointmentId: string;
  businessSlug: string;
  date: string; // YYYY-MM-DD
  time: string; // HH:mm (in business timezone)
}

export interface RescheduleResult {
  success: boolean;
  appointmentId?: string;
  status?: string;
  startAt?: string;
  endAt?: string;
  error?: string;
}

export async function rescheduleAppointment(
  input: RescheduleAppointmentInput
): Promise<RescheduleResult> {
  try {
    // Fetch the appointment to get total duration from appointment_services
    const { data: apt, error: aptError } = await supabase
      .from('appointments')
      .select(`
        id, business_id,
        appointment_services:appointment_services(duration_minutes)
      `)
      .eq('id', input.appointmentId)
      .single() as { data: { business_id: string; appointment_services: Array<{ duration_minutes: number }> } | null; error: unknown };

    if (aptError || !apt) {
      return { success: false, error: 'Turno no encontrado' };
    }

    const totalDurationMinutes = apt.appointment_services.reduce((sum, s) => sum + (s.duration_minutes || 0), 0);
    if (totalDurationMinutes === 0) {
      return { success: false, error: 'Duración del turno no encontrada' };
    }

    // Get business timezone
    const { data: business } = await supabase
      .from('businesses')
      .select('timezone')
      .eq('slug', input.businessSlug)
      .single() as { data: { timezone: string } | null; error: unknown };

    const bizTimezone = business?.timezone || 'America/Argentina/Buenos_Aires';

    // Calculate end time in business local timezone (handle day rollover)
    const [startHours, startMinutes] = input.time.split(':').map(Number);
    let endTotalMinutes = startHours * 60 + startMinutes + totalDurationMinutes;
    let endDayOffset = 0;
    if (endTotalMinutes >= 1440) {
      endDayOffset = Math.floor(endTotalMinutes / 1440);
      endTotalMinutes -= endDayOffset * 1440;
    }
    const endHours = Math.floor(endTotalMinutes / 60);
    const endMins = endTotalMinutes % 60;

    // Parse start date and add day offset for end date (safe timezone handling)
    const startDateObj = parseLocalDate(input.date, bizTimezone);
    const endDateObj = new Date(startDateObj.getTime() + endDayOffset * 86400000);

    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: bizTimezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const endParts = formatter.formatToParts(endDateObj);
    const endYear = endParts.find(p => p.type === 'year')?.value || '';
    const endMonth = endParts.find(p => p.type === 'month')?.value || '';
    const endDay = endParts.find(p => p.type === 'day')?.value || '';
    const endDateStr = `${endYear}-${endMonth}-${endDay}`;

    // Build timestamps in business timezone -> UTC ISO strings
    const startISO = buildTimestampISO(input.date, input.time, bizTimezone);
    const endISO = buildTimestampISO(endDateStr, `${String(endHours).padStart(2, '0')}:${String(endMins).padStart(2, '0')}`, bizTimezone);

    const { data, error } = await supabase.rpc('reschedule_appointment', {
      p_appointment_id: input.appointmentId,
      p_new_start_at: startISO,
      p_new_end_at: endISO,
    } as any) as { data: { success: boolean; appointment_id?: string; status?: string; start_at?: string; end_at?: string; message?: string; error?: string } | null; error: unknown };

    if (error) {
      const errObj = error as Record<string, unknown>;
      // Check for custom error codes (23P01 = slot conflict, P0001 = business logic)
      if (errObj.code === '23P01' && errObj.message === 'SLOT_UNAVAILABLE') {
        return { success: false, error: 'El horario seleccionado ya no está disponible. Elegí otro horario.' };
      }
      if (errObj.code === 'P0001' && typeof errObj.message === 'string') {
        const message = errObj.message as string;
        switch (message) {
          case 'OUTSIDE_HOURS':
            return { success: false, error: 'El horario seleccionado está fuera del horario comercial.' };
          case 'BUSINESS_CLOSED':
            return { success: false, error: 'El negocio está cerrado ese día.' };
          case 'INVALID_DURATION':
            return { success: false, error: 'La duración del horario no coincide con el servicio.' };
          case 'INVALID_TIME_RANGE':
            return { success: false, error: 'El rango horario seleccionado no es válido.' };
          case 'STATUS_NOT_RESCHEDULABLE':
            return { success: false, error: 'Este turno ya no puede ser reagendado.' };
          case 'PAST_DATE':
            return { success: false, error: 'No se pueden reagendar a fechas u horarios pasados.' };
          case 'APPOINTMENT_NOT_FOUND':
            return { success: false, error: 'El turno ya no existe o fue modificado.' };
          default:
            return { success: false, error: errObj.detail as string || errObj.message as string || 'Error al reagendar el turno.' };
        }
      }
      return { success: false, error: 'Error al reagendar el turno. Intentá de nuevo.' };
    }

    if (!data) {
      return { success: false, error: 'Error al reagendar el turno. Intentá de nuevo.' };
    }

    if (data.success === false || !data.success) {
      const errMsg = data.message || data.error || 'Error al reagendar el turno.';
      return { success: false, error: errMsg };
    }

    return {
      success: true,
      appointmentId: data.appointment_id,
      status: data.status,
      startAt: data.start_at,
      endAt: data.end_at,
    };
  } catch (e) {
    console.error('Error rescheduling appointment:', e);
    return { success: false, error: 'Error al reagendar el turno. Intentá de nuevo.' };
  }
}
