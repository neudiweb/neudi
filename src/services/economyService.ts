import { supabase } from '@/lib/supabase';

export interface MonthRevenue {
  month_key: string; // 'YYYY-MM'
  revenue: number;
  appointments_count: number;
}

export interface ServiceRevenue {
  name: string;
  revenue: number;
  times_booked: number;
}

export interface CollectedMonthRevenue {
  month_key: string; // 'YYYY-MM'
  amount: number;
}

export interface BusinessRevenue {
  total_revenue: number;
  appointments_count: number;
  avg_ticket: number;
  upcoming_revenue: number;
  upcoming_count: number;
  /** Plata efectivamente recibida: pagos MP aprobados + cobros manuales. */
  collected_revenue: number;
  /** Lo mismo, mes a mes (últimos 6 meses). */
  collected_by_month: CollectedMonthRevenue[];
  by_month: MonthRevenue[];
  by_service: ServiceRevenue[];
}

/** Una forma de pago del cierre de caja: total cobrado y cuántos turnos. */
export interface CashCloseCategory {
  total: number;
  count: number;
}

/** Efectivo: además del neto, cuánto entregó el cliente y cuánto vuelto se dio. */
export interface CashCloseCash extends CashCloseCategory {
  net: number;
  handed: number;
  change: number;
}

/** Turno que se completó solo y no tiene ningún pago registrado. */
export interface UnverifiedAppointment {
  id: string;
  customer_name: string;
  start_at: string;
  end_at: string;
  total: number;
}

/** Dinero que entró y hay que reintegrar (cierre "A DEVOLVER"). */
export interface CashCloseRefund {
  appointment_id: string;
  /** 'cancelled_paid' = turno cancelado con pago; 'overpay' = saldo a favor. */
  kind: 'cancelled_paid' | 'overpay' | string;
  customer_name: string;
  start_at: string;
  paid: number;
  /** Solo en 'overpay': total de los servicios actuales. */
  services_total?: number;
  /** Solo en 'cancelled_paid': ya reintegrado antes. */
  refunded?: number;
  /** Lo que falta devolver. */
  pending: number;
  reason: string;
}

/** Cierre de caja de un día (RPC get_business_cash_close). */
export interface BusinessCashClose {
  /** 'YYYY-MM-DD' del día cerrado (en la timezone del negocio). */
  day: string;
  /** Todo lo facturado del día (suma de precios de los turnos). */
  billed: number;
  /** Plata con registro real (crédito + débito + otros MP + efectivo neto + transferencia). */
  verified_total: number;
  credit: CashCloseCategory;
  debit: CashCloseCategory;
  mp_other: CashCloseCategory;
  cash: CashCloseCash;
  transfer: CashCloseCategory;
  /** Total facturado de los turnos completados automáticamente sin pago. */
  unverified_total: number;
  unverified_count: number;
  unverified_appointments: UnverifiedAppointment[];
  /** Total facturado de los turnos SIN ningún pago registrado (los que se
   *  completaron solos por el cron). Los pagos parciales cuentan como
   *  verificados: el dueño completó el turno y eligió el método de pago. */
  pending: number;
  /** Total del día sin contar los no verificados (= verificado + por cobrar). */
  total_sin_no_verificados: number;
  /** Turnos del día con plata recibida que hay que reintegrar (cancelados
   *  con pago y sobrepagos), ya descontando lo reintegrado. */
  to_refund: CashCloseRefund[];
  /** Suma de to_refund[].pending. */
  to_refund_total: number;
}

const moneyFormatter = new Intl.NumberFormat('es-AR', {
  style: 'currency',
  currency: 'ARS',
  maximumFractionDigits: 0,
});

export function formatMoney(amount: number): string {
  return moneyFormatter.format(amount ?? 0);
}

/** Etiqueta corta del mes en español ('dic', 'ene'…). */
export function monthLabel(monthKey: string): string {
  const date = new Date(`${monthKey}-01T12:00:00`);
  if (Number.isNaN(date.getTime())) return monthKey;
  return date
    .toLocaleDateString('es-AR', { month: 'short' })
    .replace('.', '');
}

export async function getBusinessRevenue(
  businessId: string
): Promise<{ revenue: BusinessRevenue | null; error?: string }> {
  const { data, error } = await (supabase as any).rpc('get_business_revenue', {
    p_business_id: businessId,
  });
  if (error) {
    const message =
      error.message === 'NOT_AUTHORIZED'
        ? 'No tenés acceso a la sección Economía.'
        : 'No se pudo cargar la economía. Intentá de nuevo.';
    return { revenue: null, error: message };
  }
  return { revenue: (data as BusinessRevenue) ?? null };
}

/**
 * Cierre de caja de un día: la plata de los turnos de ese día discriminada
 * por forma de pago (crédito, débito, otros MP, efectivo con vuelto,
 * transferencia) + los turnos que se completaron solos SIN pago registrado.
 * Lee mp_payments y manual_payments en vivo: si cargás un pago después,
 * el cierre de ese día se actualiza solo.
 */
export async function getBusinessCashClose(
  businessId: string,
  day: string // 'YYYY-MM-DD'
): Promise<{ cashClose: BusinessCashClose | null; error?: string }> {
  const { data, error } = await (supabase as any).rpc('get_business_cash_close', {
    p_business_id: businessId,
    p_day: day,
  });
  if (error) {
    const message =
      error.message === 'NOT_AUTHORIZED'
        ? 'No tenés acceso a la sección Economía.'
        : 'No se pudo cargar el cierre de caja. Intentá de nuevo.';
    return { cashClose: null, error: message };
  }
  return { cashClose: (data as BusinessCashClose) ?? null };
}

/**
 * "Ya reintegré": deja constancia histórica (app_refunds) de que se devolvió
 * plata de un turno (cancelado con pago o sobrepago), para que salga de la
 * lista "A DEVOLVER" del cierre. RPC mark_refund_reintegrated (OWNER/ADMIN).
 */
export async function markRefundReintegrated(
  appointmentId: string,
  amount: number,
  reason: string,
  note?: string
): Promise<{ success: boolean; error?: string }> {
  const { data, error } = await (supabase as any).rpc('mark_refund_reintegrated', {
    p_appointment_id: appointmentId,
    p_amount: amount,
    p_reason: reason,
    p_note: note ?? null,
  });
  if (error) {
    console.error('Error marcando devolución:', error);
    const raw = String((error as { message?: string })?.message || '');
    if (raw.includes('INVALID_AMOUNT')) {
      return { success: false, error: 'El monto a devolver no es válido.' };
    }
    if (raw.includes('FORBIDDEN')) {
      return { success: false, error: 'No tenés permiso para registrar devoluciones.' };
    }
    if (raw.includes('APPOINTMENT_NOT_FOUND')) {
      return { success: false, error: 'El turno ya no existe.' };
    }
    return { success: false, error: 'No pudimos registrar la devolución. Intentá de nuevo.' };
  }
  if (!data?.ok) {
    return { success: false, error: 'No pudimos registrar la devolución.' };
  }
  return { success: true };
}