// mp-webhook — Recibe notificaciones (webhooks) de Mercado Pago y concilia
// los pagos de SEÑAS (plan-pagos.md v5 §5.3).
//
// Se despliega con --no-verify-jwt: MP no manda JWT nuestro.
// La URL de suscripción incluye ?biz={business_id} (lo setea
// mp-create-preference en notification_url), así sabemos con qué token
// re-consultar el pago.
//
// Reglas:
//   - SIEMPRE re-consultamos GET /v1/payments/:id con el token del negocio;
//     el body del webhook nunca se usa como fuente de verdad.
//   - external_reference `dep:{appointment_id}` + monto coherente con el
//     snapshot del turno → approve: CONFIRMED + payment_status 'paid' +
//     push deposit_paid al negocio.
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

  // Monto esperado = snapshot + recargos (mismo cálculo que mp-create-preference).
  const { data: biz } = await supabaseAdmin
    .from("businesses")
    .select("mp_fee_percent")
    .eq("id", businessId)
    .maybeSingle();
  const feePct = Number(biz?.mp_fee_percent ?? 8);

  let expected = 0;
  const snapshot = (appt.deposit_percent_snapshot ?? []) as Array<{
    amount: number;
    charge_fee: boolean;
  }>;
  for (const item of snapshot) {
    const base = Number(item.amount) || 0;
    expected += base;
    if (item.charge_fee) expected += base * (feePct / 100);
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

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return ok({ ignored: true, reason: "method" });
  }

  const url = new URL(req.url);
  const businessId = url.searchParams.get("biz");

  let body: { type?: string; data?: { id?: number | string }; id?: number | string };
  try {
    body = await req.json();
  } catch {
    return ok({ ignored: true, reason: "invalid_json" });
  }

  const paymentId = body.data?.id ?? body.id;
  if (!paymentId) {
    return ok({ ignored: true, reason: "no_payment_id" });
  }

  // Sin biz en la query no podemos saber con qué token consultar.
  if (!businessId) {
    console.error("Webhook sin parámetro biz para payment", paymentId);
    return ok({ ignored: true, reason: "no_business" });
  }

  // Token del negocio (service role).
  const { data: token, error: tokenError } = await supabaseAdmin.rpc(
    "get_business_mp_token",
    { p_business_id: businessId },
  );
  if (tokenError || !token) {
    console.error("Error descifrando token en webhook:", tokenError?.message);
    return ok({ ignored: true, reason: "token_error" });
  }

  // Re-consulta SIEMPRE (la fuente de verdad es la API de MP).
  let payment: MpPayment;
  try {
    const res = await fetch(`${MP_API}/v1/payments/${paymentId}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      console.error("MP payments respondió", res.status);
      return ok({ ignored: true, reason: "mp_query_failed" });
    }
    payment = (await res.json()) as MpPayment;
  } catch (err) {
    console.error("Error consultando MP:", err instanceof Error ? err.message : err);
    return ok({ ignored: true, reason: "mp_unreachable" });
  }

  // Upsert de conciliación en mp_payments.
  const mpPaymentId = Number(payment.id);
  const { data: existing } = await supabaseAdmin
    .from("mp_payments")
    .select("id")
    .eq("mp_payment_id", mpPaymentId)
    .maybeSingle();

  const row = {
    business_id: businessId,
    mp_payment_id: mpPaymentId,
    amount: payment.transaction_amount ?? null,
    status: payment.status ?? null,
    external_reference: payment.external_reference ?? null,
    raw_payload: payment,
    updated_at: new Date().toISOString(),
  };

  if (existing) {
    await supabaseAdmin.from("mp_payments").update(row).eq("id", existing.id);
  } else {
    await supabaseAdmin.from("mp_payments").insert({
      ...row,
      kind: String(payment.external_reference ?? "").startsWith("dep:")
        ? "deposit"
        : "subscription",
    });
  }

  // ¿Es una seña nuestra?
  const extRef = payment.external_reference ?? "";
  if (extRef.startsWith("dep:") && payment.status === "approved") {
    const appointmentId = extRef.slice(4);
    await confirmDeposit(businessId, appointmentId, payment);
  }

  return ok({ received: true, payment_id: mpPaymentId, status: payment.status });
});
