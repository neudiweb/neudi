import { supabase } from '@/lib/supabase';

/** Programa de fidelidad (migración 045). Una fila por negocio. */
export interface LoyaltyProgram {
  id: string;
  business_id: string;
  enabled: boolean;
  /** Con qué arranca el contador (0, 1, X…) — lo decide el dueño. */
  start_count: number;
  visits_required: number;
  reward_type: 'free_service' | 'discount' | 'custom';
  reward_service_id: string | null;
  /** "Cualquiera (el cliente elige)". */
  any_service: boolean;
  reward_percent: number | null;
  custom_reward_text: string | null;
}

export type LoyaltyProgramInput = Omit<LoyaltyProgram, 'id' | 'business_id'>;

export async function getLoyaltyProgram(businessId: string): Promise<LoyaltyProgram | null> {
  const { data, error } = await (supabase as any)
    .from('loyalty_programs')
    .select('*')
    .eq('business_id', businessId)
    .maybeSingle();
  if (error) throw error;
  return (data as LoyaltyProgram | null) ?? null;
}

/** Crea o actualiza (upsert por business_id). Solo OWNER/ADMIN (RLS). */
export async function saveLoyaltyProgram(businessId: string, input: LoyaltyProgramInput): Promise<void> {
  const { error } = await (supabase as any)
    .from('loyalty_programs')
    .upsert({ business_id: businessId, ...input }, { onConflict: 'business_id' });
  if (error) throw error;
}

export interface LoyaltyRedemption {
  id: string;
  customer_phone: string;
  customer_name: string | null;
  reward_type: 'free_service' | 'discount' | 'custom';
  visits_redeemed: number;
  created_at: string;
}

/** Visitas ya canjeadas por teléfono (para restarlas del progreso). */
export async function getRedeemedByPhone(businessId: string): Promise<Map<string, number>> {
  const { data, error } = await supabase
    .from('loyalty_redemptions')
    .select('customer_phone, visits_redeemed')
    .eq('business_id', businessId);
  if (error) throw error;
  const map = new Map<string, number>();
  for (const row of data ?? []) {
    const r = row as { customer_phone: string; visits_redeemed: number };
    map.set(r.customer_phone, (map.get(r.customer_phone) ?? 0) + Number(r.visits_redeemed));
  }
  return map;
}

/** Turnos COMPLETados agrupados por teléfono (conteo automático de visitas). */
export async function getCompletedCountsByPhone(businessId: string): Promise<Map<string, number>> {
  const { data, error } = await supabase
    .from('appointments')
    .select('customer_phone, status')
    .eq('business_id', businessId)
    .eq('status', 'COMPLETED');
  if (error) throw error;
  const map = new Map<string, number>();
  for (const row of data ?? []) {
    const r = row as { customer_phone: string };
    const key = (r.customer_phone || '').trim();
    if (!key) continue;
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return map;
}

/** Registra el canje de un premio (cualquier miembro con acceso agenda). */
export async function redeemLoyalty(args: {
  businessId: string;
  customerPhone: string;
  customerName: string;
  program: LoyaltyProgram;
  redeemedBy: string | null;
}): Promise<void> {
  const { businessId, customerPhone, customerName, program, redeemedBy } = args;
  const { error } = await (supabase as any).from('loyalty_redemptions').insert({
    business_id: businessId,
    customer_phone: customerPhone,
    customer_name: customerName,
    reward_type: program.reward_type,
    reward_service_id: program.reward_service_id,
    any_service: program.any_service,
    reward_percent: program.reward_percent,
    custom_reward_text: program.custom_reward_text,
    visits_redeemed: program.visits_required,
    redeemed_by: redeemedBy,
  });
  if (error) throw error;
}

/** Texto del premio para mostrar (badge/botón de canje). */
export function rewardLabel(program: LoyaltyProgram, serviceName?: string | null): string {
  switch (program.reward_type) {
    case 'free_service':
      return program.any_service ? 'Servicio gratis (el cliente elige)' : `Servicio gratis: ${serviceName ?? 'servicio'}`;
    case 'discount':
      return `${program.reward_percent ?? 0}% de descuento en el próximo turno`;
    case 'custom':
      return program.custom_reward_text?.trim() || 'Premio especial';
  }
}