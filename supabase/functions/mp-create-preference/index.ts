// mp-create-preference — Crea una preferencia de Checkout Pro de Mercado Pago
// para la SEÑA de un turno (plan-pagos.md v5 §5.2).
//
// Quién la llama: el cliente desde la página pública de reserva (JWT anon) o
// el dueño desde el dashboard. verify_jwt = true (default): el gateway valida
// la firma del JWT antes de llegar acá.
//
// El monto se calcula SIEMPRE server-side a partir del snapshot de seña del
// turno (deposit_percent_snapshot) + recargo de comisión por servicio
// (deposit_charge_mp_fee × businesses.mp_fee_percent). El cliente NO puede
// tocar precios.
//
// Flujo:
//   1. Valida el turno: existe, mp_enabled, config MP conectada, estado
//      REQUIRES_DEPOSIT, no pagado, hold vigente.
//   2. Descifra el token del negocio (RPC get_business_mp_token, service role).
//   3. Crea la preferencia con external_reference `dep:{appointment_id}`,
//      notification_url con ?biz={business_id} y expiración alineada al hold.
//   4. Registra la fila en mp_payments (status preference_created).
//   5. Devuelve init_point para redirigir al cliente.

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

type DepositItem = {
  service_id: string;
  percent: number | null;
  amount: number;
  charge_fee: boolean;
};

function computeDepositAmount(
  snapshot: DepositItem[],
  mpFeePercent: number,
): number {
  let total = 0;
  for (const item of snapshot) {
    const base = Number(item.amount) || 0;
    total += base;
    if (item.charge_fee) {
      total += base * (mpFeePercent / 100);
    }
  }
  // Redondeo a 2 decimales (MP rechaza más).
  return Math.round(total * 100) / 100;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (req.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405, req);
  }

  // El gateway ya validó el JWT (verify_jwt = true); anon incluido.
  let body: { appointment_id?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400, req);
  }

  const appointmentId = body.appointment_id;
  if (!appointmentId) {
    return json({ error: "missing_appointment_id" }, 400, req);
  }

  try {
    // 1. Turno + negocio.
    const { data: appt, error: apptError } = await supabaseAdmin
      .from("appointments")
      .select(
        "id, business_id, status, payment_status, deposit_amount, deposit_percent_snapshot, hold_expires_at, customer_name, start_at",
      )
      .eq("id", appointmentId)
      .maybeSingle();

    if (apptError) {
      console.error("Error leyendo turno:", apptError.message);
      return json({ error: "db_error" }, 500, req);
    }
    if (!appt) {
      return json({ error: "not_found", message: "Turno no encontrado." }, 404, req);
    }

    const { data: biz } = await supabaseAdmin
      .from("businesses")
      .select("id, name, slug, mp_enabled, mp_fee_percent")
      .eq("id", appt.business_id)
      .maybeSingle();

    if (!biz) {
      return json({ error: "not_found", message: "Negocio no encontrado." }, 404, req);
    }
    if (!biz.mp_enabled) {
      return json({
        error: "mp_disabled",
        message: "Este negocio todavía no activó los pagos con Mercado Pago.",
      }, 400, req);
    }

    // Config MP conectada (sin leer el token cifrado todavía).
    const { data: mpConfig } = await supabaseAdmin
      .from("business_mp_configs")
      .select("business_id, environment")
      .eq("business_id", biz.id)
      .maybeSingle();

    if (!mpConfig) {
      return json({
        error: "mp_not_connected",
        message: "El negocio no tiene una cuenta de Mercado Pago conectada.",
      }, 400, req);
    }

    // 2. Validaciones de estado del turno. REQUIRES_DEPOSIT (seña obligatoria,
    //    con hold) o PENDING con seña opcional (sin hold: el cliente puede pagar
    //    cuando quiera; el turno igual nace pendiente de confirmación).
    if (!["REQUIRES_DEPOSIT", "PENDING"].includes(appt.status)) {
      return json({
        error: "invalid_status",
        message: "Este turno no está esperando el pago de una seña.",
      }, 400, req);
    }
    if (["paid", "manual_transfer"].includes(appt.payment_status)) {
      return json({
        error: "already_paid",
        message: "La seña de este turno ya está paga.",
      }, 409, req);
    }
    if (appt.hold_expires_at && new Date(appt.hold_expires_at) <= new Date()) {
      return json({
        error: "hold_expired",
        message: "El tiempo para pagar la seña venció. Consultá al negocio.",
      }, 410, req);
    }

    const snapshot = (appt.deposit_percent_snapshot ?? []) as DepositItem[];
    if (snapshot.length === 0 || !appt.deposit_amount) {
      return json({
        error: "no_deposit",
        message: "Este turno no tiene seña configurada.",
      }, 400, req);
    }

    const amount = computeDepositAmount(snapshot, Number(biz.mp_fee_percent ?? 8));
    if (!(amount > 0)) {
      return json({ error: "invalid_amount" }, 500, req);
    }

    // 3. Token descifrado (solo service role).
    const { data: token, error: tokenError } = await supabaseAdmin.rpc(
      "get_business_mp_token",
      { p_business_id: biz.id },
    );
    if (tokenError || !token) {
      console.error("Error descifrando token:", tokenError?.message);
      return json({ error: "token_error", message: "No pudimos leer la cuenta de Mercado Pago del negocio." }, 500, req);
    }

    // 4. Preferencia en MP.
    const origin = req.headers.get("Origin") ?? "https://neudiweb.github.io";
    const returnUrl = (outcome: string) =>
      `${origin}${APP_BASE_PATH}/${biz.slug}?appointment=${appt.id}&payment=${outcome}`;

    const prefRes = await fetch(MP_PREFERENCES, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        items: [
          {
            id: appt.id,
            title: `Seña — ${biz.name}`,
            category_id: "services",
            quantity: 1,
            unit_price: amount,
            currency_id: "ARS",
          },
        ],
        external_reference: `dep:${appt.id}`,
        notification_url: `${SUPABASE_URL}/functions/v1/mp-webhook?biz=${biz.id}`,
        back_urls: {
          success: returnUrl("success"),
          pending: returnUrl("pending"),
          failure: returnUrl("failure"),
        },
        auto_return: "approved",
        expires: true,
        expiration_date_from: new Date().toISOString(),
        // Con hold (seña obligatoria) expira con el hold; sin hold (seña
        // opcional en un turno PENDING) le damos 24h de ventana.
        expiration_date_to: appt.hold_expires_at ?? new Date(Date.now() + 24 * 3600_000).toISOString(),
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

    // 5. Registro de la intención de pago (conciliación vía webhook).
    const { error: insertError } = await supabaseAdmin.from("mp_payments").insert({
      business_id: biz.id,
      appointment_id: appt.id,
      kind: "deposit",
      amount,
      status: "preference_created",
      external_reference: `dep:${appt.id}`,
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
      appointment_id: appt.id,
    }, 200, req);
  } catch (err) {
    console.error("Error interno:", err instanceof Error ? err.message : err);
    return json({ error: "internal_error" }, 500, req);
  }
});
