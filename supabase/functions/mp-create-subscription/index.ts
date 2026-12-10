// mp-create-subscription — Crea una preferencia de Checkout Pro de Mercado Pago
// para la SUSCRIPCIÓN a un producto de Neudi (plan-pagos.md v5 §4.6).
//
// verify_jwt = true (default): el gateway valida la firma del JWT.
// Además validamos server-side que el usuario sea OWNER del negocio:
// SOLO el dueño paga la suscripción de Neudi.
//
// Diferencias con mp-create-preference (señas):
//   - El dinero entra a la cuenta MP de NEUDI (plataforma), no a la del
//     negocio: el token es el secret MP_ACCESS_TOKEN, no el token cifrado
//     del negocio. El dueño NO necesita tener MP conectado para pagar el plan.
//   - El monto se lee SIEMPRE de products.price_ars (el front no lo manda).
//   - external_reference = sub:{business_id}:{product}:{epoch}
//   - notification_url SIN ?biz= : el webhook usa el token de plataforma
//     cuando la preferencia no trae business id (y re-consulta el pago).
//   - back_urls → /neudi/dashboard?status=… (el PlanGuard lee el estado).
//
// Registra la intención en mp_payments (kind 'subscription', status
// preference_created); la conciliación la hace mp-webhook.

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const MP_PREFERENCES = "https://api.mercadolibre.com/checkout/preferences";
const APP_BASE_PATH = "/neudi";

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

  // Token de la cuenta MP de NEUDI (plataforma). Sin esto no podemos cobrar.
  const platformToken = Deno.env.get("MP_ACCESS_TOKEN");
  if (!platformToken) {
    console.error("Falta el secret MP_ACCESS_TOKEN (cuenta MP de Neudi)");
    return json({
      error: "mp_not_configured",
      message: "La suscripción todavía no está habilitada. Intentá de nuevo más tarde.",
    }, 503, req);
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

  let body: { business_id?: string; product_code?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400, req);
  }

  const businessId = body.business_id;
  if (!businessId) {
    return json({ error: "missing_business_id" }, 400, req);
  }

  try {
    // 2. Negocio + rol OWNER (solo el dueño paga la suscripción).
    const { data: biz } = await supabaseAdmin
      .from("businesses")
      .select("id, name, slug, product_code")
      .eq("id", businessId)
      .maybeSingle();

    if (!biz) {
      return json({ error: "not_found", message: "Negocio no encontrado." }, 404, req);
    }

    const { data: member } = await supabaseAdmin
      .from("business_members")
      .select("role")
      .eq("business_id", businessId)
      .eq("user_id", userId)
      .maybeSingle();

    if (!member || member.role !== "OWNER") {
      return json({
        error: "not_owner",
        message: "Solo el dueño del negocio puede activar la suscripción.",
      }, 403, req);
    }

    // 3. Producto + precio (SIEMPRE del catálogo, nunca del cliente).
    const productCode = body.product_code ?? biz.product_code ?? "agenda";
    const { data: product } = await supabaseAdmin
      .from("products")
      .select("code, name, price_ars, is_active")
      .eq("code", productCode)
      .maybeSingle();

    if (!product) {
      return json({ error: "product_not_found", message: "Producto no encontrado." }, 404, req);
    }
    if (!product.is_active) {
      return json({
        error: "product_unavailable",
        message: "Ese producto no está disponible.",
      }, 400, req);
    }

    const amount = Math.round(Number(product.price_ars) * 100) / 100;
    if (!(amount > 0)) {
      return json({ error: "invalid_price" }, 500, req);
    }

    // 4. Preferencia en MP (cuenta de plataforma).
    // MP exige back_urls HTTPS si auto_return está activo (en dev el
    // Origin es http://localhost → sin auto_return; el webhook igual
    // confirma el pago y el paywall reintenta la sesión).
    const origin = req.headers.get("Origin") ?? "https://neudiweb.github.io";
    const isHttps = origin.startsWith("https://");
    const returnUrl = (outcome: string) =>
      `${origin}${APP_BASE_PATH}/dashboard?status=${outcome}`;
    const epoch = Math.floor(Date.now() / 1000);
    const externalReference = `sub:${biz.id}:${product.code}:${epoch}`;

    const prefRes = await fetch(MP_PREFERENCES, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${platformToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        items: [
          {
            id: product.code,
            title: `${product.name} — suscripción mensual`,
            category_id: "services",
            quantity: 1,
            unit_price: amount,
            currency_id: "ARS",
          },
        ],
        external_reference: externalReference,
        // Sin ?biz=: el webhook re-consulta con el token de plataforma.
        notification_url: `${SUPABASE_URL}/functions/v1/mp-webhook`,
        back_urls: {
          success: returnUrl("success"),
          pending: returnUrl("pending"),
          failure: returnUrl("failure"),
        },
        auto_return: isHttps ? "approved" : undefined,
        expires: true,
        expiration_date_from: new Date().toISOString(),
        expiration_date_to: new Date(Date.now() + 24 * 3600_000).toISOString(),
      }),
    });

    if (!prefRes.ok) {
      const detail = await prefRes.text().catch(() => "");
      console.error("MP preferences respondió", prefRes.status, detail.slice(0, 300));
      return json({
        error: "mp_error",
        message: "Mercado Pago no pudo crear el pago. Intentá de nuevo en unos minutos.",
      }, 502, req);
    }

    const pref = await prefRes.json();

    // 5. Registro de la intención (conciliación vía webhook).
    const { error: insertError } = await supabaseAdmin.from("mp_payments").insert({
      business_id: biz.id,
      appointment_id: null,
      kind: "subscription",
      amount,
      status: "preference_created",
      external_reference: externalReference,
      raw_payload: { preference_id: pref.id },
    });
    if (insertError) {
      console.error("Error registrando mp_payments:", insertError.message);
      // No abortamos: el webhook igualmente concilia por external_reference.
    }

    return json({
      preference_id: pref.id,
      init_point: pref.init_point,
      amount,
      currency: "ARS",
      product_code: product.code,
    }, 200, req);
  } catch (err) {
    console.error("Error interno:", err instanceof Error ? err.message : err);
    return json({ error: "internal_error" }, 500, req);
  }
});