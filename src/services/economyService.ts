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