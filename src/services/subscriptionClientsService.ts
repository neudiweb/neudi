import { supabase } from '@/lib/supabase';

/**
 * Suscripciones de clientes finales (planes + suscriptores) — migración 051.
 * OJO: esto NO es la suscripción de Neudi como SaaS (eso vive en
 * subscriptionService.ts). Acá el negocio le vende suscripciones a sus
 * clientes (gimnasio, estética, etc.).
 *
 * Todos los writes pasan por RPCs SECURITY DEFINER que validan el rol
 * (OWNER/ADMIN) y calculan los períodos server-side.
 */

export type PeriodType = 'week' | 'month';
export type SubscriptionStatus = 'active' | 'paused' | 'expired' | 'cancelled';
export type PaymentMethod = 'mp' | 'cash' | 'transfer';
/** Color de estado calculado en la DB: verde/ámbar/rojo/gris. */
export type StatusColor = 'green' | 'amber' | 'red' | 'grey';

export interface SubscriptionPlan {
  id: string;
  name: string;
  description: string | null;
  price: number;
  period_type: PeriodType;
  sessions_included: number | null;
  mp_enabled: boolean;
  is_active: boolean;
  active_subscribers: number;
}

export interface ClientSubscription {
  id: string;
  plan_id: string;
  plan_name: string;
  period_type: PeriodType;
  plan_price: number | null;
  customer_id: string | null;
  customer_name: string;
  customer_phone: string;
  customer_email: string | null;
  status: SubscriptionStatus;
  start_date: string;
  period_end: string;
  total_periods: number | null;
  periods_renewed: number;
  payment_method: PaymentMethod;
  mp_preapproval_id: string | null;
  notes: string | null;
  days_left: number;
  status_color: StatusColor;
}

export interface SubscriptionsOverview {
  plans: SubscriptionPlan[];
  subscriptions: ClientSubscription[];
  totals: {
    active_count: number;
    expiring_7_count: number;
    expired_count: number;
    revenue_month: number | string;
  };
}

/** Carga todo lo que necesita la pestaña en una sola RPC. */
export async function getSubscriptionsOverview(
  businessId: string,
): Promise<{ overview: SubscriptionsOverview | null; error?: string }> {
  const { data, error } = await (supabase as any).rpc('get_subscriptions_overview', {
    p_business_id: businessId,
  });
  if (error) {
    return { overview: null, error: error.message || 'No se pudieron cargar las suscripciones.' };
  }
  return { overview: (data ?? null) as SubscriptionsOverview | null };
}

export interface CreateSubscriptionInput {
  planId: string;
  customerId?: string | null;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  startDate?: string; // YYYY-MM-DD
  totalPeriods?: number | null; // null = ilimitada
  paymentMethod: PaymentMethod;
  notes?: string;
}

/** Crea una suscripción (+ pago inicial si el método es manual). Devuelve el id. */
export async function createCustomerSubscription(
  businessId: string,
  input: CreateSubscriptionInput,
): Promise<{ success: boolean; id?: string; error?: string }> {
  const { data, error } = await (supabase as any).rpc('create_customer_subscription', {
    p_business_id: businessId,
    p_plan_id: input.planId,
    p_customer_id: input.customerId ?? null,
    p_customer_name: input.customerName ?? null,
    p_customer_phone: input.customerPhone ?? null,
    p_customer_email: input.customerEmail ?? null,
    p_start_date: input.startDate ?? null,
    p_total_periods: input.totalPeriods ?? null,
    p_payment_method: input.paymentMethod,
    p_notes: input.notes ?? null,
  });
  if (error) {
    return { success: false, error: mapRpcError(error) };
  }
  return { success: true, id: data as string };
}

/** "Marcar paga": renueva N períodos y registra el cobro (Economía). */
export async function renewCustomerSubscription(
  subscriptionId: string,
  periods: number,
  method: PaymentMethod,
  note?: string,
): Promise<{ success: boolean; periodEnd?: string; error?: string }> {
  const { data, error } = await (supabase as any).rpc('renew_customer_subscription', {
    p_subscription_id: subscriptionId,
    p_periods: periods,
    p_method: method,
    p_note: note ?? null,
  });
  if (error) {
    return { success: false, error: mapRpcError(error) };
  }
  const row = data as { period_end?: string } | null;
  return { success: true, periodEnd: row?.period_end };
}

export interface UpdateSubscriptionInput {
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  startDate?: string;
  periodEnd?: string;
  totalPeriods?: number | null;
  paymentMethod?: PaymentMethod;
  notes?: string;
  status?: SubscriptionStatus;
}

/** Edita la suscripción (casi todo editable, como pidió el usuario). */
export async function updateCustomerSubscription(
  subscriptionId: string,
  input: UpdateSubscriptionInput,
): Promise<{ success: boolean; error?: string }> {
  const { error } = await (supabase as any).rpc('update_customer_subscription', {
    p_subscription_id: subscriptionId,
    p_customer_name: input.customerName ?? null,
    p_customer_phone: input.customerPhone ?? null,
    p_customer_email: input.customerEmail ?? null,
    p_start_date: input.startDate ?? null,
    p_period_end: input.periodEnd ?? null,
    p_total_periods: input.totalPeriods ?? null,
    p_payment_method: input.paymentMethod ?? null,
    p_notes: input.notes ?? null,
    p_status: input.status ?? null,
  });
  if (error) {
    return { success: false, error: mapRpcError(error) };
  }
  return { success: true };
}

/** Genera el preapproval de MP para una suscripción y devuelve el link de
 *  autorización para el cliente (edge fn mp-create-membership, token del
 *  negocio). Mismo patrón de error que createDepositPaymentLink. */
export async function createMembershipPaymentLink(
  businessId: string,
  subscriptionId: string,
): Promise<{ success: boolean; initPoint?: string; amount?: number; error?: string }> {
  const { data, error } = await supabase.functions.invoke('mp-create-membership', {
    body: { business_id: businessId, subscription_id: subscriptionId },
  }) as { data: { init_point?: string; amount?: number; error?: string; message?: string } | null; error: unknown };

  if (error) {
    console.error('Error creando link de membresía:', error);
    let message: string | undefined;
    const ctx = (error as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      try {
        const body = (await ctx.json()) as { message?: string };
        message = body?.message;
      } catch { /* body no JSON */ }
    }
    return { success: false, error: message || 'No pudimos generar el link de Mercado Pago.' };
  }
  if (!data?.init_point) {
    return { success: false, error: data?.message || 'No pudimos generar el link de Mercado Pago.' };
  }
  return { success: true, initPoint: data.init_point, amount: data.amount };
}

function mapRpcError(error: { message?: string } | null): string {
  const msg = error?.message ?? '';
  if (msg.includes('NOT_AUTHORIZED') || msg.includes('NOT_AUTHENTICATED')) {
    return 'No tenés permiso para hacer esto.';
  }
  if (msg.includes('PLAN_NOT_FOUND')) return 'El plan ya no existe.';
  if (msg.includes('CUSTOMER_NOT_FOUND')) return 'El cliente ya no existe.';
  if (msg.includes('CUSTOMER_NAME_REQUIRED')) return 'Falta el nombre del cliente.';
  if (msg.includes('SUBSCRIPTION_NOT_FOUND')) return 'La suscripción ya no existe.';
  if (msg.includes('INVALID_STATUS')) return 'Estado inválido.';
  if (msg.includes('INVALID_METHOD')) return 'Forma de pago inválida.';
  return 'No se pudo completar la operación. Intentá de nuevo.';
}

// ---------- Planes (CRUD directo; RLS OWNER/ADMIN) ----------

export interface PlanFormData {
  name: string;
  description: string;
  price: number;
  period_type: PeriodType;
  sessions_included: number | null;
  mp_enabled: boolean;
  is_active: boolean;
}

export async function saveSubscriptionPlan(
  businessId: string,
  data: PlanFormData,
  existingId?: string | null,
): Promise<{ success: boolean; error?: string }> {
  if (existingId) {
    // Edición real (UPDATE): no hay snapshots colgados como en services.
    const { error } = await ((supabase as any)
      .from('subscription_plans')
      .update({
        name: data.name,
        description: data.description || null,
        price: data.price,
        period_type: data.period_type,
        sessions_included: data.sessions_included,
        mp_enabled: data.mp_enabled,
        is_active: data.is_active,
      })
      .eq('id', existingId)
      .eq('business_id', businessId));
    if (error) return { success: false, error: 'No se pudo guardar el plan.' };
    return { success: true };
  }
  const { error } = await ((supabase as any)
    .from('subscription_plans')
    .insert({ ...data, description: data.description || null, business_id: businessId }));
  if (error) return { success: false, error: 'No se pudo guardar el plan.' };
  return { success: true };
}

/** Soft delete (is_deleted) — las suscripciones existentes conservan el plan. */
export async function deleteSubscriptionPlan(businessId: string, planId: string): Promise<boolean> {
  const { error } = await ((supabase as any)
    .from('subscription_plans')
    .update({ is_deleted: true })
    .eq('id', planId)
    .eq('business_id', businessId));
  return !error;
}

export async function toggleSubscriptionPlan(businessId: string, planId: string, currentActive: boolean): Promise<boolean> {
  const { error } = await ((supabase as any)
    .from('subscription_plans')
    .update({ is_active: !currentActive })
    .eq('id', planId)
    .eq('business_id', businessId));
  return !error;
}

// ---------- Helpers de fecha/período ----------

/** Fecha YYYY-MM-DD de hoy en la timezone dada (para inputs date). */
export function todayISO(tz?: string): string {
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone: tz ?? 'America/Argentina/Buenos_Aires' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/** "2026-12-26" → "26/12/2026". */
export function formatISODate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(`${String(iso).slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(iso);
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** "month" → "mes"/"mensual"; "week" → "semana"/"semanal". */
export function periodWord(periodType: PeriodType, plural = false): string {
  if (periodType === 'week') return plural ? 'semanas' : 'semana';
  return plural ? 'meses' : 'mes';
}

/** Color de acento por estado (mismo vocabulario que Economía). */
export const STATUS_COLORS: Record<StatusColor, { fg: string; bg: string; border: string; label: string }> = {
  green: {
    fg: 'var(--color-accent-ink, #15803d)',
    bg: 'color-mix(in srgb, var(--color-accent-500) 10%, transparent)',
    border: 'color-mix(in srgb, var(--color-accent-500) 30%, transparent)',
    label: 'Al día',
  },
  amber: {
    fg: '#b45309',
    bg: 'color-mix(in srgb, #f59e0b 14%, transparent)',
    border: 'color-mix(in srgb, #f59e0b 40%, transparent)',
    label: 'Último período',
  },
  red: {
    fg: '#BE123C',
    bg: 'color-mix(in srgb, #f43f5e 12%, transparent)',
    border: 'color-mix(in srgb, #f43f5e 35%, transparent)',
    label: 'Vencida',
  },
  grey: {
    fg: 'var(--ed-muted)',
    bg: 'var(--ed-paper-deep)',
    border: 'var(--ed-hairline)',
    label: 'Inactiva',
  },
};