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