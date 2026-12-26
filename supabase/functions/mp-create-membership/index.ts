// mp-create-membership — Crea una suscripción recurrente de Mercado Pago
// (preapproval) para una suscripción de cliente final (plan-subscripciones.md
// Fase 2). El dinero entra a la cuenta MP del NEGOCIO (token cifrado en
// business_mp_configs), no a la de Neudi.
//
// verify_jwt = true (default). Validaciones server-side:
//   - sesión válida + rol OWNER/ADMIN del negocio;
//   - businesses.mp_enabled = true + token del negocio conectado;
//   - la suscripción existe, es del negocio y el cliente tiene email
//     (MP exige payer_email para autorizar la suscripción).
// El monto/periódico se leen SIEMPRE del plan (nunca del cliente).
//
// external_reference = mem:{subscription_id} → el webhook (topics
// subscription_preapproval / subscription_authorized_payment) enlaza el
// cobro con la suscripción y renueva period_end automáticamente.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const MP_API = "https://api.mercadolibre.com";

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("Origin") ?? "*";
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(body: unknown, status = 200, req?: Request): Response {
  const headers: Record<string, string> = req ? corsHeaders(req) : {};
  return Response.json(body, { status, headers });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (req.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405, req);
  }

  // 1. Quién llama (el gateway ya validó la firma del JWT).
  const authHeader = req.headers.get("Authorization") ?? "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "");
  if (!jwt) {
    return json({ error: "unauthorized" }, 401, req);
  }
  const { data: userData, error: userError } =
    await supabaseAdmin.auth.getUser(jwt);
  const userId = userData?.user?.id;
  if (userError || !userId) {
    return json({ error: "unauthorized", message: "Sesión inválida." }, 401, req);
  }

  let body: { business_id?: string; subscription_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400, req);
  }

  const businessId = body.business_id;
  const subscriptionId = body.subscription_id;
  if (!businessId || !subscriptionId) {
    return json({ error: "missing_params" }, 400, req);
  }

  try {
    // 2. Negocio + rol OWNER/ADMIN.
    const { data: biz } = await supabaseAdmin
      .from("businesses")
      .select("id, name, mp_enabled, slug")
      .eq("id", businessId)
      .maybeSingle();
    if (!biz) {
      return json({ error: "not_found", message: "Negocio no encontrado." }, 404, req);
    }
    if (!biz.mp_enabled) {
      return json({
        error: "mp_disabled",
        message: "Conectá Mercado Pago en Configuración → Pagos para habilitar el cobro automático.",
      }, 400, req);
    }
    const { data: member } = await supabaseAdmin
      .from("business_members")
      .select("role")
      .eq("business_id", businessId)
      .eq("user_id", userId)
      .maybeSingle();
    if (!member || !["OWNER", "ADMIN"].includes(member.role)) {
      return json({ error: "forbidden", message: "No tenés permiso para generar links de cobro." }, 403, req);
    }

    // 3. Token MP del negocio (cuenta del negocio: el dinero es suyo).
    const { data: bizToken, error: tokenError } = await supabaseAdmin.rpc(
      "get_business_mp_token",
      { p_business_id: businessId },
    );
    if (tokenError || !bizToken) {
      return json({
        error: "mp_not_connected",
        message: "El negocio no tiene Mercado Pago conectado. Revisá Configuración → Pagos.",
      }, 400, req);
    }

    // 4. Suscripción + plan (monto/periódico del plan, nunca del cliente).
    const { data: sub } = await supabaseAdmin
      .from("customer_subscriptions")
      .select("id, business_id, customer_email, customer_name, plan_id, status, payment_method")
      .eq("id", subscriptionId)
      .eq("business_id", businessId)
      .maybeSingle();
    if (!sub) {
      return json({ error: "not_found", message: "Suscripción no encontrada." }, 404, req);
    }
    if (!sub.customer_email) {
      return json({
        error: "email_required",
        message: "Mercado Pago necesita el email del cliente para autorizar la suscripción. Editá la suscripción y agregale el email.",
      }, 400, req);
    }
    const { data: plan } = await supabaseAdmin
      .from("subscription_plans")
      .select("id, name, price, period_type, is_deleted")
      .eq("id", sub.plan_id)
      .maybeSingle();
    if (!plan || plan.is_deleted) {
      return json({ error: "plan_not_found", message: "El plan ya no existe." }, 404, req);
    }
    const amount = Math.round(Number(plan.price) * 100) / 100;
    if (!(amount > 0)) {
      return json({ error: "invalid_price" }, 400, req);
    }

    // 5. Preapproval en MP (token del negocio). Semanal = frequency 7 / days;
    //    mensual = frequency 1 / months (MP AR solo admite days/months).
    const weekly = plan.period_type === "week";
    const preapprovalRes = await fetch(`${MP_API}/preapproval`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${bizToken as string}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        payer_email: sub.customer_email,
        back_url: "https://agenda.neudiweb.com/subscriptions",
        // Con ?biz=: el webhook re-consulta con el token del negocio
        // (mismo patrón que las señas en mp-create-preference).
        notification_url: `${SUPABASE_URL}/functions/v1/mp-webhook?biz=${businessId}`,
        external_reference: `mem:${sub.id}`,
        reason: `${plan.name} — ${biz.name}`,
        auto_recurring: {
          frequency: weekly ? 7 : 1,
          frequency_type: weekly ? "days" : "months",
          transaction_amount: amount,
          currency_id: "ARS",
        },
      }),
    });
    if (!preapprovalRes.ok) {
      const detail = await preapprovalRes.text().catch(() => "");
      console.error("MP preapproval respondió", preapprovalRes.status, detail.slice(0, 300));
      return json({
        error: "mp_error",
        message: "Mercado Pago no pudo crear la suscripción. ¿La cuenta del negocio está habilitada para suscripciones?",
      }, 502, req);
    }
    const preapproval = await preapprovalRes.json();

    // 6. Enlazar el preapproval a la suscripción.
    await supabaseAdmin
      .from("customer_subscriptions")
      .update({
        mp_preapproval_id: String(preapproval.id),
        payment_method: "mp",
        updated_at: new Date().toISOString(),
      })
      .eq("id", sub.id);

    return json({
      preapproval_id: preapproval.id,
      init_point: preapproval.init_point,
      amount,
      currency: "ARS",
      subscription_id: sub.id,
    }, 200, req);
  } catch (err) {
    console.error("Error interno:", err instanceof Error ? err.message : err);
    return json({ error: "internal_error" }, 500, req);
  }
});