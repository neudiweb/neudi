// mp-create-preference — Crea una preferencia de Checkout Pro de Mercado Pago
// para un turno (plan-pagos.md v5 §5.2).
//
// Quién la llama: el cliente desde la página pública de reserva (JWT anon) o
// el dueño desde el dashboard. verify_jwt = true (default): el gateway valida
// la firma del JWT antes de llegar acá.
//
// Modelo v6 (precio real): el precio del servicio ya incluye impuestos y
// comisiones; NO se suma ningún recargo. La comisión de MP la absorbe el
// negocio (MP la descuenta de lo que recibe) y el dueño la proyecta con la
// calculadora de precios de la pestaña Servicios.
//
// Scopes:
//   - "deposit" (default): cobra la SEÑA del turno. El monto se calcula
//     SIEMPRE server-side a partir del snapshot de seña
//     (deposit_percent_snapshot), importes exactos, sin recargos.
//   - "total": cobra el TOTAL del turno (o el RESTO si ya pagó algo).
//     Monto = suma de appointment_services.price − TODO pago previo de
//     cualquier canal (señas/totales MP aprobados + pagos manuales; si no hubo
//     MP de seña, cuenta la seña legacy paid/manual_transfer). Un pago manual
//     'settled' (transferencia con descuento) saldea el turno: no se cobra.
//     El total del turno sale del snapshot de precios en appointment_services,
//     no se puede tocar desde el cliente. Mismo cálculo que record_manual_payment.
//
// Flujo:
//   1. Valida el turno: existe, mp_enabled, config MP conectada, estado
//      cobrable, hold vigente (solo para la seña; el total no lo necesita).
//   2. Descifra el token del negocio (RPC get_business_mp_token, service role).
//   3. Crea la preferencia con external_reference `dep:{appointment_id}` o
//      `tot:{appointment_id}`, notification_url con ?biz={business_id} y
//      expiración alineada al hold (seña) o 24h (total).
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
};

// Importes exactos del snapshot (modelo v6: sin recargos). Redondeo a
// 2 decimales (MP rechaza más).
function sumSnapshot(snapshot: DepositItem[]): number {
  const total = snapshot.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);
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
  let body: { appointment_id?: string; scope?: string };
  try {
    body = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400, req);
  }

  const appointmentId = body.appointment_id;
  if (!appointmentId) {
    return json({ error: "missing_appointment_id" }, 400, req);
  }

  const scope = body.scope === "total" ? "total" : "deposit";
  if (body.scope && body.scope !== "deposit" && body.scope !== "total") {
    return json({ error: "invalid_scope" }, 400, req);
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
      .select("id, name, slug, mp_enabled")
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

    // 2. Validaciones de estado del turno según el scope.
    //    - deposit: REQUIRES_DEPOSIT (seña obligatoria, con hold) o PENDING con
    //      seña opcional (sin hold: el cliente puede pagar cuando quiera; el
    //      turno igual nace pendiente de confirmación).
    //    - total: además de esos, DEPOSIT_EXPIRED, CONFIRMED y COMPLETED
    //      (cobrar el resto de un turno cuya seña ya está paga, o cobrar el
    //      resto de un turno ya atendido — el cliente paga después). El hold
    //      no aplica al total.
    const depositPaid = ["paid", "manual_transfer"].includes(appt.payment_status ?? "");

    if (scope === "total") {
      if (!["REQUIRES_DEPOSIT", "PENDING", "DEPOSIT_EXPIRED", "CONFIRMED", "COMPLETED"].includes(appt.status)) {
        return json({
          error: "invalid_status",
          message: "Este turno no se puede cobrar.",
        }, 400, req);
      }
    } else {
      if (!["REQUIRES_DEPOSIT", "PENDING"].includes(appt.status)) {
        return json({
          error: "invalid_status",
          message: "Este turno no está esperando el pago de una seña.",
        }, 400, req);
      }
      if (depositPaid) {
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
    }

    // 3. Monto (siempre server-side).
    let amount: number;
    let externalReference: string;
    let prefTitle: string;
    let prefKind: "deposit" | "total";

    if (scope === "total") {
      // Total del turno desde el snapshot de precios (appointment_services).
      const { data: svcRows, error: svcError } = await supabaseAdmin
        .from("appointment_services")
        .select("price")
        .eq("appointment_id", appt.id);
      if (svcError) {
        console.error("Error leyendo servicios del turno:", svcError.message);
        return json({ error: "db_error" }, 500, req);
      }
      const grandTotal = (svcRows ?? []).reduce(
        (sum, r) => sum + (Number(r.price) || 0), 0,
      );

      // Lo ya abonado por CUALQUIER vía — mismo cálculo que la RPC
      // record_manual_payment: MP aprobados (seña + total/resto) + pagos
      // manuales. Si no hubo MP de seña, cuenta la seña legacy
      // (payment_status paid/manual_transfer con su deposit_amount).
      const { data: mpRows, error: mpRowsError } = await supabaseAdmin
        .from("mp_payments")
        .select("kind, amount, status")
        .eq("appointment_id", appt.id);
      if (mpRowsError) {
        console.error("Error leyendo pagos MP del turno:", mpRowsError.message);
        return json({ error: "db_error" }, 500, req);
      }
      const { data: manualRows, error: manualRowsError } = await supabaseAdmin
        .from("manual_payments")
        .select("amount_paid, settled")
        .eq("appointment_id", appt.id);
      if (manualRowsError) {
        console.error("Error leyendo pagos manuales del turno:", manualRowsError.message);
        return json({ error: "db_error" }, 500, req);
      }

      const mpDepositPaid = (mpRows ?? [])
        .filter((r) => r.status === "approved" && r.kind === "deposit")
        .reduce((s, r) => s + (Number(r.amount) || 0), 0);
      const mpTotalPaid = (mpRows ?? [])
        .filter((r) => r.status === "approved" && r.kind === "total")
        .reduce((s, r) => s + (Number(r.amount) || 0), 0);
      const manualPaid = (manualRows ?? []).reduce(
        (s, r) => s + (Number(r.amount_paid) || 0), 0,
      );
      const settled = (manualRows ?? []).some((r) => r.settled);
      const depositPaidAmount = mpDepositPaid > 0
        ? mpDepositPaid
        : (depositPaid ? Number(appt.deposit_amount ?? 0) : 0);

      // Turno saldado a mano (p. ej. transferencia con descuento): no se cobra
      // nada más por MP aunque la suma recibida sea menor al total.
      if (settled) {
        return json({
          error: "already_paid",
          message: "Este turno ya está pago.",
        }, 409, req);
      }

      amount = Math.round(
        Math.max(0, grandTotal - depositPaidAmount - mpTotalPaid - manualPaid) * 100,
      ) / 100;
      if (!(amount > 0)) {
        return json({
          error: "no_balance",
          message: "Este turno ya está pago en su totalidad.",
        }, 409, req);
      }
      externalReference = `tot:${appt.id}`;
      prefTitle = `Total del turno — ${biz.name}`;
      prefKind = "total";
    } else {
      const snapshot = (appt.deposit_percent_snapshot ?? []) as DepositItem[];
      if (snapshot.length === 0 || !appt.deposit_amount) {
        return json({
          error: "no_deposit",
          message: "Este turno no tiene seña configurada.",
        }, 400, req);
      }
      amount = sumSnapshot(snapshot);
      if (!(amount > 0)) {
        return json({ error: "invalid_amount" }, 500, req);
      }
      externalReference = `dep:${appt.id}`;
      prefTitle = `Seña — ${biz.name}`;
      prefKind = "deposit";
    }

    // 4. Token descifrado (solo service role).
    const { data: token, error: tokenError } = await supabaseAdmin.rpc(
      "get_business_mp_token",
      { p_business_id: biz.id },
    );
    if (tokenError || !token) {
      console.error("Error descifrando token:", tokenError?.message);
      return json({ error: "token_error", message: "No pudimos leer la cuenta de Mercado Pago del negocio." }, 500, req);
    }

    // 5. Preferencia en MP.
    const origin = req.headers.get("Origin") ?? "https://neudiweb.github.io";
    const returnUrl = (outcome: string) =>
      `${origin}${APP_BASE_PATH}/${biz.slug}?appointment=${appt.id}&payment=${outcome}`;

    const prefBody: Record<string, unknown> = {
      items: [
        {
          id: appt.id,
          title: prefTitle,
          category_id: "services",
          quantity: 1,
          unit_price: amount,
          currency_id: "ARS",
        },
      ],
      external_reference: externalReference,
      notification_url: `${SUPABASE_URL}/functions/v1/mp-webhook?biz=${biz.id}`,
      back_urls: {
        success: returnUrl("success"),
        pending: returnUrl("pending"),
        failure: returnUrl("failure"),
      },
      auto_return: "approved",
      expires: true,
      expiration_date_from: new Date().toISOString(),
      // Seña: con hold expira con el hold; sin hold (seña opcional en un
      // turno PENDING) 24h de ventana. Total: siempre 24h (el hold no aplica).
      expiration_date_to: scope === "total"
        ? new Date(Date.now() + 24 * 3600_000).toISOString()
        : (appt.hold_expires_at ?? new Date(Date.now() + 24 * 3600_000).toISOString()),
    };

    const mpHeaders = {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    };

    let prefRes = await fetch(MP_PREFERENCES, {
      method: "POST",
      headers: mpHeaders,
      body: JSON.stringify(prefBody),
    });

    // MP llegó a rechazar la preferencia con invalid_auto_return
    // ("auto_return invalid. back_url.success must be defined") aunque la
    // success URL exista — glitch de validación de MP (2026-12-11: cuatro
    // rechazos seguidos desde la app y el mismo payload funcionando minutos
    // después). Reintentamos una vez sin auto_return: el pago se concilia
    // igual por el webhook; lo único que se pierde es el regreso automático
    // a la app después de pagar.
    if (!prefRes.ok) {
      const detail = await prefRes.text().catch(() => "");
      let isAutoReturnGlitch = false;
      try {
        isAutoReturnGlitch = JSON.parse(detail)?.error === "invalid_auto_return";
      } catch {
        // El detalle no era JSON: no hay glitch conocido que reintentar.
      }
      if (isAutoReturnGlitch) {
        console.warn(
          "MP rechazó auto_return; reintentando sin auto_return. success enviada:",
          (prefBody.back_urls as Record<string, string>).success,
        );
        delete prefBody.auto_return;
        prefRes = await fetch(MP_PREFERENCES, {
          method: "POST",
          headers: mpHeaders,
          body: JSON.stringify(prefBody),
        });
      }
    }

    if (!prefRes.ok) {
      const detail = await prefRes.text().catch(() => "");
      console.error(
        "MP preferences respondió", prefRes.status, detail.slice(0, 300),
        "| scope:", scope, "amount:", amount,
        "success enviada:", (prefBody.back_urls as Record<string, string>).success,
      );
      return json({
        error: "mp_error",
        message: "Mercado Pago no pudo crear el pago. Intentá de nuevo en unos minutos.",
      }, 502, req);
    }

    const pref = await prefRes.json();

    // 6. Registro de la intención de pago (conciliación vía webhook).
    const { error: insertError } = await supabaseAdmin.from("mp_payments").insert({
      business_id: biz.id,
      appointment_id: appt.id,
      kind: prefKind,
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
      scope: prefKind,
      appointment_id: appt.id,
    }, 200, req);
  } catch (err) {
    console.error("Error interno:", err instanceof Error ? err.message : err);
    return json({ error: "internal_error" }, 500, req);
  }
});
