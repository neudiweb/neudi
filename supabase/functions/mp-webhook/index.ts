// mp-webhook — Recibe notificaciones (webhooks) de Mercado Pago y concilia
// pagos de SEÑAS y de SUSCRIPCIONES (plan-pagos.md v6 §5.3 y §4.6).
//
// Modelo v6 (precio real): los montos son importes EXACTOS del snapshot del
// turno (deposit_percent_snapshot / appointment_services), sin recargos de
// comisión. El dueño proyecta impuestos y comisiones con la calculadora de
// precios de la pestaña Servicios y ajusta el precio del servicio él mismo.
//
// Se despliega con --no-verify-jwt: MP no manda JWT nuestro.
//   - Preferencias de SEÑAS llevan ?biz={business_id} en notification_url
//     (lo setea mp-create-preference): re-consultamos con el token del
//     negocio (descifrado vía RPC, service role).
//   - Preferencias de SUSCRIPCIONES van SIN ?biz= (las crea
//     mp-create-subscription): re-consultamos con el token de plataforma
//     MP_ACCESS_TOKEN (la cuenta MP de Neudi) y el business_id lo sacamos
//     de la propia external_reference.
//
// Reglas:
//   - SIEMPRE re-consultamos GET /v1/payments/:id; el body del webhook
//     nunca se usa como fuente de verdad.
//   - external_reference `dep:{appointment_id}` + monto coherente con el
//     snapshot del turno → approve: CONFIRMED + payment_status 'paid' +
//     push deposit_paid al negocio.
//   - external_reference `tot:{appointment_id}` + monto coherente con el
//     total (o resto) del turno → approve: CONFIRMED + payment_status 'paid'
//     + push deposit_paid al negocio (mismo tipo para no romper integraciones).
//     No toca deposit_channel/deposit_paid_at (son campos de la seña).
//   - external_reference `sub:{business_id}:{product}:{epoch}` + monto =
//     price_ars del producto → approve: business_product_access pasa a
//     'active' con valid_until = greatest(now(), valid_until) + 30 días
//     (NUNCA acorta) + push subscription_activated.
//   - rejected/cancelled → solo se registra el estado, 200 siempre.
//   - SIEMPRE respondemos 200 (MP reintenta con 2xx/3xx nomás).

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const MP_API = "https://api.mercadolibre.com";
const SEND_PUSH = `${SUPABASE_URL}/functions/v1/send-push`;

const supabaseAdmin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ok = (body: unknown) =>
  Response.json(body, { status: 200, headers: { "Content-Type": "application/json" } });

type MpPayment = {
  id: number;
  status: string;
  status_detail?: string;
  transaction_amount?: number;
  external_reference?: string | null;
  id_status?: string;
};

async function confirmDeposit(
  businessId: string,
  appointmentId: string,
  payment: MpPayment,
): Promise<void> {
  // Validar que el turno sea del negocio y el pago sea plausible.
  const { data: appt } = await supabaseAdmin
    .from("appointments")
    .select("id, business_id, status, payment_status, deposit_amount, deposit_percent_snapshot")
    .eq("id", appointmentId)
    .maybeSingle();

  if (!appt || appt.business_id !== businessId) {
    console.error("External reference apunta a un turno inexistente o ajeno:", appointmentId);
    return;
  }
  if (["paid", "manual_transfer"].includes(appt.payment_status)) {
    return; // ya conciliado
  }

  // Monto esperado = importes exactos del snapshot (mismo cálculo que
  // mp-create-preference; modelo v6 sin recargos de comisión).
  const snapshot = (appt.deposit_percent_snapshot ?? []) as Array<{
    amount: number;
  }>;
  let expected = 0;
  for (const item of snapshot) {
    expected += Number(item.amount) || 0;
  }
  expected = Math.round(expected * 100) / 100;

  const paid = Number(payment.transaction_amount ?? 0);
  // Tolerancia: MP redondea a 2 decimales; aceptamos ±1 peso por diferencias
  // de redondeo pero nunca menos del 95% (un pago parcial no confirma).
  if (!(Math.abs(paid - expected) <= 1 || paid >= expected * 0.95)) {
    console.error("Monto inesperado para", appointmentId, paid, "esperado", expected);
    return;
  }

  // Si el turno espera confirmación (nació esperando seña o quedó PENDING con
  // seña opcional), el pago lo confirma. Si ya estaba CONFIRMED, solo se
  // registra la seña pagada.
  const newStatus = ["REQUIRES_DEPOSIT", "PENDING", "DEPOSIT_EXPIRED"].includes(appt.status)
    ? "CONFIRMED"
    : appt.status;

  const { error } = await supabaseAdmin
    .from("appointments")
    .update({
      status: newStatus,
      payment_status: "paid",
      deposit_channel: "mp",
      deposit_paid_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointmentId)
    .not("payment_status", "in", '("paid","manual_transfer")');

  if (error) {
    console.error("Error confirmando turno:", error.message);
    return;
  }

  // Push al negocio (mejor esfuerzo).
  try {
    const { data: cfg } = await supabaseAdmin
      .from("push_webhook_config")
      .select("webhook_secret")
      .limit(1)
      .maybeSingle();
    if (cfg?.webhook_secret) {
      await fetch(SEND_PUSH, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neudi-webhook-secret": cfg.webhook_secret,
        },
        body: JSON.stringify({
          business_id: businessId,
          type: "deposit_paid",
          appointment_id: appointmentId,
        }),
      });
    }
  } catch (err) {
    console.error("Error enviando push deposit_paid:", err instanceof Error ? err.message : err);
  }
}

// Confirma el pago del TOTAL (o del resto) de un turno — external_reference
// `tot:{appointment_id}`. Mismo cálculo de monto esperado que
// mp-create-preference (scope total):
//   - seña impaga: seña exacta + resto del total
//   - seña pagada: solo el resto
// A diferencia de la seña, este pago NO toca deposit_channel/deposit_paid_at
// (son campos propios de la seña) y sí confirma turnos que ya estaban
// CONFIRMED (cobro del resto).
async function confirmTotal(
  businessId: string,
  appointmentId: string,
  payment: MpPayment,
): Promise<void> {
  const { data: appt } = await supabaseAdmin
    .from("appointments")
    .select("id, business_id, status, payment_status, deposit_amount, deposit_percent_snapshot")
    .eq("id", appointmentId)
    .maybeSingle();

  if (!appt || appt.business_id !== businessId) {
    console.error("External reference apunta a un turno inexistente o ajeno:", appointmentId);
    return;
  }

  // Total del turno desde el snapshot de precios.
  const { data: svcRows } = await supabaseAdmin
    .from("appointment_services")
    .select("price")
    .eq("appointment_id", appointmentId);
  const grandTotal = (svcRows ?? []).reduce(
    (sum, r) => sum + (Number(r.price) || 0), 0,
  );

  // Monto esperado = importes exactos del snapshot (mismo cálculo que
  // mp-create-preference; modelo v6 sin recargos de comisión).
  const snapshot = (appt.deposit_percent_snapshot ?? []) as Array<{
    amount: number;
  }>;
  const depositBase = snapshot.reduce(
    (sum, i) => sum + (Number(i.amount) || 0), 0,
  );
  const depositPaid = ["paid", "manual_transfer"].includes(appt.payment_status ?? "")
    ? Number(appt.deposit_amount ?? 0)
    : 0;

  const expected = Math.round(
    (depositPaid > 0
      ? grandTotal - depositPaid
      : depositBase + Math.max(0, grandTotal - depositBase)) * 100,
  ) / 100;

  const paid = Number(payment.transaction_amount ?? 0);
  // Misma tolerancia que la seña: ±1 peso o ≥95% del esperado.
  if (!(Math.abs(paid - expected) <= 1 || paid >= expected * 0.95)) {
    console.error("Monto inesperado (total) para", appointmentId, paid, "esperado", expected);
    return;
  }

  // El pago confirma el turno si estaba esperando seña o pendiente. Si ya
  // estaba CONFIRMED (cobro del resto), el update es no-op salvo updated_at.
  const newStatus = ["REQUIRES_DEPOSIT", "PENDING", "DEPOSIT_EXPIRED"].includes(appt.status)
    ? "CONFIRMED"
    : appt.status;

  const { error } = await supabaseAdmin
    .from("appointments")
    .update({
      status: newStatus,
      payment_status: "paid",
      updated_at: new Date().toISOString(),
    })
    .eq("id", appointmentId);

  if (error) {
    console.error("Error confirmando total:", error.message);
    return;
  }

  // Push al negocio (mejor esfuerzo). Reutiliza el tipo deposit_paid para no
  // romper integraciones existentes (el payload solo lleva business/appointment).
  try {
    const { data: cfg } = await supabaseAdmin
      .from("push_webhook_config")
      .select("webhook_secret")
      .limit(1)
      .maybeSingle();
    if (cfg?.webhook_secret) {
      await fetch(SEND_PUSH, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neudi-webhook-secret": cfg.webhook_secret,
        },
        body: JSON.stringify({
          business_id: businessId,
          type: "deposit_paid",
          appointment_id: appointmentId,
        }),
      });
    }
  } catch (err) {
    console.error("Error enviando push deposit_paid (total):", err instanceof Error ? err.message : err);
  }
}

async function confirmSubscription(
  businessId: string,
  productCode: string,
  payment: MpPayment,
): Promise<void> {
  // Monto esperado = price_ars del producto (nunca lo manda el cliente).
  const { data: product } = await supabaseAdmin
    .from("products")
    .select("code, name, price_ars")
    .eq("code", productCode)
    .maybeSingle();

  if (!product) {
    console.error("Producto inexistente en external_reference:", productCode);
    return;
  }

  const expected = Math.round(Number(product.price_ars) * 100) / 100;
  const paid = Number(payment.transaction_amount ?? 0);
  if (!(Math.abs(paid - expected) <= 1 || paid >= expected * 0.95)) {
    console.error(
      "Monto inesperado para", businessId, productCode, paid, "esperado", expected,
    );
    return;
  }

  // Extender el acceso 30 días ENCIMA de lo que quede (greatest con now():
  // si valid_until ya venció pero estamos en grace, la cuenta no pierde
  // tiempo; si nunca pagó, arranca desde ahora). Nunca acorta.
  const { data: access } = await supabaseAdmin
    .from("business_product_access")
    .select("trial_until, valid_until")
    .eq("business_id", businessId)
    .eq("product_code", productCode)
    .maybeSingle();

  const now = Date.now();
  const current = access?.valid_until ? new Date(access.valid_until).getTime() : 0;
  const base = Math.max(now, current);
  const newValidUntil = new Date(base + 30 * 24 * 3600_000).toISOString();

  const { error } = await supabaseAdmin
    .from("business_product_access")
    .upsert(
      {
        business_id: businessId,
        product_code: productCode,
        status: "active",
        valid_until: newValidUntil,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "business_id,product_code" },
    );

  if (error) {
    console.error("Error extendiendo acceso:", error.message);
    return;
  }

  // Push "plan activo" al negocio (mejor esfuerzo).
  try {
    const { data: cfg } = await supabaseAdmin
      .from("push_webhook_config")
      .select("webhook_secret")
      .limit(1)
      .maybeSingle();
    if (cfg?.webhook_secret) {
      await fetch(SEND_PUSH, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-neudi-webhook-secret": cfg.webhook_secret,
        },
        body: JSON.stringify({
          business_id: businessId,
          type: "subscription_activated",
          product_code: productCode,
          product_name: product.name,
          valid_until: newValidUntil,
        }),
      });
    }
  } catch (err) {
    console.error(
      "Error enviando push subscription_activated:",
      err instanceof Error ? err.message : err,
    );
  }
}

// Renueva un período una suscripción de cliente final (membresía MP) —
// external_reference `mem:{subscription_id}`. El cobro queda registrado
// en mp_payments kind='membership' (Economía lo suma ahí; NO se inserta
// fila en subscription_payments). Acá solo se mueve period_end, igual que
// renew_customer_subscription pero sin auth (service role).
async function confirmMembership(
  subscriptionId: string,
  payment: MpPayment,
): Promise<void> {
  const { data: sub } = await supabaseAdmin
    .from("customer_subscriptions")
    .select("id, business_id, plan_id, period_end, periods_renewed")
    .eq("id", subscriptionId)
    .maybeSingle();
  if (!sub) {
    console.error("Suscripción inexistente en external_reference:", subscriptionId);
    return;
  }
  const { data: plan } = await supabaseAdmin
    .from("subscription_plans")
    .select("price, period_type")
    .eq("id", sub.plan_id)
    .maybeSingle();
  if (!plan) {
    console.error("Plan inexistente para suscripción:", sub.plan_id);
    return;
  }

  // Monto esperado = precio del plan (misma tolerancia que el resto).
  const expected = Math.round(Number(plan.price) * 100) / 100;
  const paid = Number(payment.transaction_amount ?? 0);
  if (!(Math.abs(paid - expected) <= 1 || paid >= expected * 0.95)) {
    console.error("Monto inesperado para", subscriptionId, paid, "esperado", expected);
    return;
  }

  // Base = greatest(period_end, hoy): nunca acorta el período.
  const today = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Argentina/Buenos_Aires",
  }).format(new Date());
  const base = String(sub.period_end) > today ? String(sub.period_end) : today;

  const { data: newEnd, error: endError } = await supabaseAdmin.rpc(
    "subscription_add_periods",
    { p_date: base, p_periods: 1, p_period_type: plan.period_type },
  );
  if (endError || !newEnd) {
    console.error("Error calculando nuevo período:", endError?.message);
    return;
  }

  const { error } = await supabaseAdmin
    .from("customer_subscriptions")
    .update({
      period_end: newEnd,
      periods_renewed: (sub.periods_renewed ?? 0) + 1,
      status: "active",
      updated_at: new Date().toISOString(),
    })
    .eq("id", subscriptionId);
  if (error) {
    console.error("Error renovando suscripción:", error.message);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return ok({ ignored: true, reason: "method" });
  }

  const url = new URL(req.url);
  const bizParam = url.searchParams.get("biz");
  const platformToken = Deno.env.get("MP_ACCESS_TOKEN");

  let body: { type?: string; data?: { id?: number | string }; id?: number | string };
  try {
    body = await req.json();
  } catch {
    return ok({ ignored: true, reason: "invalid_json" });
  }

  // Topic de estado del preapproval (autorizado/cancelado por el cliente):
  // data.id es el preapproval, no un pago. El link se creó síncrono en
  // mp-create-membership y el cobro llega por subscription_authorized_payment;
  // acá no hay nada que conciliar.
  if (body.type === "subscription_preapproval") {
    return ok({ ignored: true, reason: "preapproval_state" });
  }

  const paymentId = body.data?.id ?? body.id;
  if (!paymentId) {
    return ok({ ignored: true, reason: "no_payment_id" });
  }

  // Token para re-consultar: con ?biz= es una seña (token del negocio);
  // sin ?biz= es una suscripción (token de plataforma de Neudi).
  let token: string;
  if (bizParam) {
    const { data: bizToken, error: tokenError } = await supabaseAdmin.rpc(
      "get_business_mp_token",
      { p_business_id: bizParam },
    );
    if (tokenError || !bizToken) {
      console.error("Error descifrando token en webhook:", tokenError?.message);
      return ok({ ignored: true, reason: "token_error" });
    }
    token = bizToken as string;
  } else {
    if (!platformToken) {
      console.error("Webhook de suscripción sin secret MP_ACCESS_TOKEN");
      return ok({ ignored: true, reason: "no_platform_token" });
    }
    token = platformToken;
  }

  // Re-consulta SIEMPRE (la fuente de verdad es la API de MP).
  // Ojo: con pagos de test users, GET /v1/payments/{id} puede responder 404
  // aunque el pago exista; en ese caso caemos en collections/search por id,
  // que devuelve el mismo shape (id/status/external_reference/transaction_amount).
  async function queryPayment(tok: string): Promise<MpPayment | null> {
    const headers = { Authorization: `Bearer ${tok}` };
    try {
      const res = await fetch(`${MP_API}/v1/payments/${paymentId}`, { headers });
      if (res.ok) return (await res.json()) as MpPayment;

      // Fallback 1: collections/{id} responde INMEDIATO (el índice de
      // collections/search puede tardar minutos y el pago recién pagado
      // todavía no está). Mismo shape (id/status/external_reference/
      // transaction_amount).
      const byId = await fetch(`${MP_API}/collections/${paymentId}`, { headers });
      if (byId.ok) {
        const j = (await byId.json()) as { id?: number | string; status?: string };
        if (j?.id != null) return j as unknown as MpPayment;
      }

      // Fallback 2: collections/search por id (índice con demora).
      const alt = await fetch(
        `${MP_API}/collections/search?official_payment_id=${paymentId}`,
        { headers },
      );
      if (!alt.ok) {
        console.error("MP payments respondió", res.status, "/ collections", alt.status);
        return null;
      }
      const altJson = (await alt.json()) as {
        results?: Array<{ collection?: MpPayment }>;
      };
      // IMPORTANTÍSIMO: official_payment_id NO filtra exacto — devuelve varias
      // colecciones del seller en orden indeterminado. Hay que buscar por id.
      const found =
        altJson.results?.find(
          (r) => Number(r.collection?.id) === Number(paymentId),
        )?.collection ?? null;
      if (!found) {
        console.error(
          "collections/search sin match exacto de id para",
          paymentId,
          "(results:",
          altJson.results?.length ?? 0,
          ")",
        );
      }
      return found;
    } catch (err) {
      console.error("Error consultando MP:", err instanceof Error ? err.message : err);
      return null;
    }
  }

  let payment = await queryPayment(token);

  // Salvavidas: una suscripción pagada con la cuenta de Neudi no es legible
  // con el token del negocio (ni al revés). Si el primer token no la vio y
  // hay el otro, reintentamos con ese antes de descartar el webhook.
  if (!payment && platformToken && token !== platformToken) {
    payment = await queryPayment(platformToken);
  }
  if (
    payment &&
    String(payment.external_reference ?? "").startsWith("sub:") &&
    bizParam &&
    platformToken &&
    token !== platformToken
  ) {
    // Llegó con ?biz= pero la referencia es de suscripción: el pago vivo es
    // el de la cuenta de plataforma (re-consulta para tener el monto real).
    const subPayment = await queryPayment(platformToken);
    if (subPayment) payment = subPayment;
  }

  if (!payment) {
    return ok({ ignored: true, reason: "mp_query_failed" });
  }

  const extRef = String(payment.external_reference ?? "");

  // business_id efectivo: las señas lo traen en ?biz=; las suscripciones,
  // en la propia external_reference (sub:{business_id}:{product}:{epoch}).
  let effectiveBizId = bizParam;
  let productCode: string | null = null;
  if (extRef.startsWith("sub:")) {
    const parts = extRef.split(":");
    if (parts.length >= 2 && parts[1]) effectiveBizId = parts[1];
    productCode = parts[2] ?? "agenda";
  }
  // Membresías de clientes (mem:{subscription_id}): el negocio sale de la
  // propia suscripción (el ?biz= ya viene en la notification_url, esto es
  // red de seguridad si faltara).
  if (extRef.startsWith("mem:")) {
    const { data: memSub } = await supabaseAdmin
      .from("customer_subscriptions")
      .select("business_id")
      .eq("id", extRef.slice(4))
      .maybeSingle();
    if (memSub?.business_id) effectiveBizId = memSub.business_id;
  }
  if (!effectiveBizId) {
    console.error("Webhook sin business identifiable para payment", paymentId);
    return ok({ ignored: true, reason: "no_business" });
  }

  // Upsert de conciliación en mp_payments.
  const mpPaymentId = Number(payment.id);
  const { data: existing } = await supabaseAdmin
    .from("mp_payments")
    .select("id, status")
    .eq("mp_payment_id", mpPaymentId)
    .maybeSingle();

  // Idempotencia: MP reintenta webhooks (y nosotros también podemos re-enviar
  // a mano). Si este pago YA está conciliado como approved, registramos pero
  // NO volvemos a extender el acceso (+30 días por cada reintento era un bug).
  const alreadyApproved = existing?.status === "approved";

  const row = {
    business_id: effectiveBizId,
    mp_payment_id: mpPaymentId,
    amount: payment.transaction_amount ?? null,
    status: payment.status ?? null,
    external_reference: extRef || null,
    raw_payload: payment,
    updated_at: new Date().toISOString(),
  };

  if (existing) {
    await supabaseAdmin.from("mp_payments").update(row).eq("id", existing.id);
  } else {
    await supabaseAdmin.from("mp_payments").insert({
      ...row,
      kind: extRef.startsWith("dep:")
        ? "deposit"
        : extRef.startsWith("tot:")
          ? "total"
          : extRef.startsWith("mem:")
            ? "membership"
            : "subscription",
    });
  }

  // ¿Es una seña, un total/resto o una suscripción nuestra, y está approved?
  if (payment.status === "approved" && !alreadyApproved) {
    if (extRef.startsWith("dep:")) {
      await confirmDeposit(effectiveBizId, extRef.slice(4), payment);
    } else if (extRef.startsWith("tot:")) {
      await confirmTotal(effectiveBizId, extRef.slice(4), payment);
    } else if (extRef.startsWith("sub:") && productCode) {
      await confirmSubscription(effectiveBizId, productCode, payment);
    } else if (extRef.startsWith("mem:")) {
      await confirmMembership(extRef.slice(4), payment);
    }
  }

  return ok({ received: true, payment_id: mpPaymentId, status: payment.status });
});
