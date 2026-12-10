import { supabase } from '@/lib/supabase';

/** Estado de acceso a un producto (RPC get_business_product_access). */
export interface ProductAccess {
  productCode: string;
  productName: string | null;
  status: 'trial' | 'active' | 'grace' | 'expired' | 'cancelled';
  trialUntil: string | null;
  validUntil: string | null;
  priceArs: number | null;
}

type RawProductAccess = {
  product_code: string;
  product_name: string | null;
  status: ProductAccess['status'];
  trial_until: string | null;
  valid_until: string | null;
  price_ars: number | string | null;
};

function mapAccess(r: RawProductAccess): ProductAccess {
  return {
    productCode: r.product_code,
    productName: r.product_name,
    status: r.status,
    trialUntil: r.trial_until,
    validUntil: r.valid_until,
    // Los numéricos jsonb de Postgres llegan como string.
    priceArs: r.price_ars != null ? Number(r.price_ars) : null,
  };
}

/** Accesos del negocio a los productos Neudi (para Settings → Plan). */
export async function getProductAccesses(
  businessId: string
): Promise<{ accesses: ProductAccess[]; error?: string }> {
  const { data, error } = (await (supabase as any).rpc('get_business_product_access', {
    p_business_id: businessId,
  })) as { data: RawProductAccess[] | null; error: { message?: string } | null };

  if (error) {
    return { accesses: [], error: error.message || 'No se pudo leer el plan.' };
  }
  return { accesses: (data ?? []).map(mapAccess) };
}

/**
 * Crea la preferencia de Checkout Pro para la suscripción de un producto
 * (edge fn mp-create-subscription; solo OWNER — lo valida el servidor).
 * Devuelve init_point para redirigir al checkout de Mercado Pago.
 */
export async function createSubscriptionPayment(
  businessId: string,
  productCode: string
): Promise<{ success: boolean; initPoint?: string; amount?: number; error?: string }> {
  const { data, error } = await supabase.functions.invoke('mp-create-subscription', {
    body: { business_id: businessId, product_code: productCode },
  }) as {
    data: { init_point?: string; amount?: number; message?: string; error?: string } | null;
    error: unknown;
  };

  if (error) {
    console.error('Error creando la preferencia de suscripción:', error);
    // functions.invoke mete el body de error en error.context (una Response).
    let message = 'No pudimos iniciar el pago. Intentá de nuevo.';
    try {
      const ctx = (error as { context?: Response }).context;
      if (ctx && typeof ctx.json === 'function') {
        const body = await ctx.json();
        if (body?.message) message = body.message;
      }
    } catch {
      // el body no era JSON; dejamos el mensaje genérico
    }
    return { success: false, error: message };
  }

  if (!data?.init_point) {
    return { success: false, error: data?.message || 'No pudimos iniciar el pago. Intentá de nuevo.' };
  }
  return { success: true, initPoint: data.init_point, amount: data.amount };
}

/** Días restantes hasta una fecha (0 si ya pasó; mínimo 1 si sigue en course). */
export function daysUntil(iso: string | null, now = Date.now()): number {
  if (!iso) return 0;
  const diff = new Date(iso).getTime() - now;
  if (diff <= 0) return 0;
  return Math.max(1, Math.ceil(diff / 86_400_000));
}