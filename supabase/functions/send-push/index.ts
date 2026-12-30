// send-push — Envío de notificaciones web push (VAPID) a los dispositivos
// suscritos de UN único negocio. Solo se invoca desde la base de datos
// (trigger de turno nuevo / cron de recordatorios) con el secreto compartido
// en el header x-neudi-webhook-secret. Ver plan.md.
//
// Secrets requeridos (supabase secrets set):
//   NEUDI_WEBHOOK_SECRET, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT
// SUPABASE_URL y SUPABASE_SERVICE_ROLE_KEY los inyecta Supabase automáticamente.

import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const WEBHOOK_SECRET = Deno.env.get("NEUDI_WEBHOOK_SECRET");

const VAPID_PUBLIC = Deno.env.get("VAPID_PUBLIC_KEY");
const VAPID_PRIVATE = Deno.env.get("VAPID_PRIVATE_KEY");
const VAPID_SUBJECT = Deno.env.get("VAPID_SUBJECT") ?? "mailto:soporte@neudiweb.com";

if (!VAPID_PUBLIC || !VAPID_PRIVATE) {
  console.error("Faltan VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY");
} else {
  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
}

const supabase = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const TIME_FMT = new Intl.DateTimeFormat("es-AR", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function formatInTz(iso: string, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("es-AR", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone,
    }).format(new Date(iso));
  } catch {
    return TIME_FMT.format(new Date(iso));
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") {
    return new Response("Method Not Allowed", { status: 405 });
  }

  // Autenticación propia (la función se despliega con verify_jwt=false
  // porque la llaman funciones de la BD, no un usuario con JWT).
  const secret = req.headers.get("x-neudi-webhook-secret");
  if (!WEBHOOK_SECRET || !secret || secret !== WEBHOOK_SECRET) {
    return new Response("Unauthorized", { status: 401 });
  }

  let payload: {
    business_id?: string;
    type?: string;
    appointment_id?: string;
    customer_name?: string;
    product_code?: string;
    product_name?: string;
    remind_kind?: string;
    days_left?: number;
    valid_until?: string;
    appointments?: Array<{ id: string; customer_name: string; start_at: string }>;
    names?: string[];
    count?: number;
    user_id?: string;
    invitation_id?: string;
    business_name?: string;
    todo_id?: string;
    todo_title?: string;
  };
  try {
    payload = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const businessId = payload.business_id;
  const type = payload.type;
  if (!businessId || !type) {
    return Response.json({ error: "Missing business_id or type" }, { status: 400 });
  }

  // Aislamiento por negocio: nunca se consultan subscriptions ajenas.
  // Excepción team_invite: va al USUARIO invitado (aún no es miembro,
  // así que su fila puede estar apuntando a cualquier negocio suyo).
  let subsQuery = supabase
    .from("push_subscriptions")
    .select("id, endpoint, p256dh, auth");
  if ((type === "team_invite" || type === "todo_assigned") && payload.user_id) {
    subsQuery = subsQuery.eq("user_id", payload.user_id);
  } else {
    subsQuery = subsQuery.eq("business_id", businessId);
  }
  const { data: subs, error: subsError } = await subsQuery;

  if (subsError) {
    console.error("Error leyendo subscriptions:", subsError.message);
    return Response.json({ error: subsError.message }, { status: 500 });
  }
  if (!subs || subs.length === 0) {
    return Response.json({ sent: 0, subscriptions: 0, reason: "no_subscriptions" });
  }

  const { data: biz } = await supabase
    .from("businesses")
    .select("name, timezone")
    .eq("id", businessId)
    .maybeSingle();
  const tz = biz?.timezone ?? "America/Argentina/Buenos_Aires";

  let title = "Neudi";
  let body = "";
  let tag = "neudi";
  let url = "/agenda";

  if (type === "new_appointment") {
    const { data: appt } = await supabase
      .from("appointments")
      .select("customer_name, start_at, services(name)")
      .eq("id", payload.appointment_id ?? "")
      .maybeSingle();

    const serviceName = (appt as { services?: { name?: string } | null } | null)?.services?.name;
    const when = appt?.start_at ? formatInTz(appt.start_at, tz) : "";
    title = "🆕 Nuevo turno";
    body = [appt?.customer_name, serviceName, when && `${when} hs`]
      .filter(Boolean)
      .join(" · ");
    tag = `new-${payload.appointment_id ?? businessId}`;
  } else if (type === "upcoming") {
    const list = Array.isArray(payload.appointments) ? payload.appointments : [];
    if (list.length === 0) {
      return Response.json({ sent: 0, reason: "empty" });
    }
    title = list.length === 1
      ? "⏰ Tenés un turno por comenzar"
      : `⏰ Tenés ${list.length} turnos por comenzar`;
    body = list
      .map((a) => `${formatInTz(a.start_at, tz)} · ${a.customer_name}`)
      .join("  •  ")
      .slice(0, 250);
    tag = `upcoming-${businessId}`;
  } else if (type === "deposit_paid") {
    const { data: appt } = await supabase
      .from("appointments")
      .select("customer_name, start_at, deposit_amount")
      .eq("id", payload.appointment_id ?? "")
      .maybeSingle();

    const when = appt?.start_at ? formatInTz(appt.start_at, tz) : "";
    const amount = appt?.deposit_amount
      ? `$${Number(appt.deposit_amount).toLocaleString("es-AR")}`
      : "";
    title = "💰 Seña pagada";
    body = [appt?.customer_name ?? payload.customer_name, amount, when && `${when} hs`]
      .filter(Boolean)
      .join(" · ");
    tag = `deposit-paid-${payload.appointment_id ?? businessId}`;
  } else if (type === "deposit_expired") {
    title = "⌛ Seña no paga";
    body = [
      payload.customer_name ?? "Un cliente",
      "no pago la seña a tiempo — el turno expiró, podés reactivarlo",
    ].join(" · ");
    tag = `deposit-expired-${payload.appointment_id ?? businessId}`;
  } else if (type === "subscription_reminder") {
    // Lo agenda el cron diario (3 días antes del vencimiento).
    const productName = payload.product_name ?? "Neudi";
    const days = Number(payload.days_left ?? 0);
    const daysWord = days === 1 ? "día" : "días";
    if (payload.remind_kind === "trial") {
      title = `⏳ Tu prueba de ${productName} termina en ${days} ${daysWord}`;
    } else {
      title = `⏳ Tu plan ${productName} vence en ${days} ${daysWord}`;
    }
    body = "Activá tu suscripción para seguir usando Neudi sin cortes.";
    tag = `sub-reminder-${businessId}-${payload.product_code ?? ""}`;
    url = "/settings";
  } else if (type === "subscription_activated") {
    // Lo manda mp-webhook cuando un pago de suscripción queda approved.
    const productName = payload.product_name ?? "Neudi";
    title = "✅ Plan activo";
    body = `Tu suscripción a ${productName} se pagó. ¡Gracias por confiar en Neudi!`;
    tag = `sub-activated-${businessId}-${payload.product_code ?? ""}`;
  } else if (type === "subscriptions_expiring") {
    // Lo agenda el cron diario neudi-subscriptions-expiry (052): suscripciones
    // de clientes que vencen HOY. Va a todos los dispositivos del negocio
    // (dueño y empleados que hayan activado avisos).
    const names = Array.isArray(payload.names) ? payload.names : [];
    const count = Number(payload.count ?? names.length);
    title = count === 1
      ? "🔔 Una suscripción vence hoy"
      : `🔔 ${count} suscripciones vencen hoy`;
    body = names.join(" · ").slice(0, 250);
    tag = `sub-expiry-${businessId}`;
    url = "/subscriptions";
  } else if (type === "team_invite") {
    // Lo dispara invite_team_member (065). El invitado todavía no es
    // miembro: el banner in-app es el canal principal; esto es extra.
    const bizName = payload.business_name ?? "un negocio";
    title = "👥 Invitación al equipo";
    body = `${bizName} te invita. Entrá a Neudi para aceptar o rechazar.`;
    tag = `team-inv-${payload.invitation_id ?? businessId}`;
    url = "/";
  } else if (type === "todo_assigned") {
    // Lo dispara el trigger de todos (068) al asignar una tarea.
    title = "📋 Nueva tarea asignada";
    body = [payload.todo_title, payload.business_name ? `en ${payload.business_name}` : null]
      .filter(Boolean)
      .join(" · ");
    tag = `todo-${payload.todo_id ?? businessId}`;
    url = "/tareas";
  } else {
    return Response.json({ error: `Unknown type: ${type}` }, { status: 400 });
  }

  const notification = JSON.stringify({ title, body, url, tag });

  let sent = 0;
  let failed = 0;
  const deadIds: string[] = [];

  await Promise.all(
    subs.map(async (sub) => {
      try {
        await webpush.sendNotification(
          {
            endpoint: sub.endpoint,
            keys: { p256dh: sub.p256dh, auth: sub.auth },
          },
          notification,
        );
        sent++;
      } catch (err) {
        const statusCode = (err as { statusCode?: number })?.statusCode;
        if (statusCode === 404 || statusCode === 410) {
          // La suscripción ya no existe en el navegador: limpiar la fila.
          deadIds.push(sub.id);
        } else {
          failed++;
          console.error("Error enviando push:", statusCode, err instanceof Error ? err.message : err);
        }
      }
    }),
  );

  if (deadIds.length > 0) {
    const { error: delError } = await supabase
      .from("push_subscriptions")
      .delete()
      .in("id", deadIds);
    if (delError) console.error("Error limpiando subscriptions muertas:", delError.message);
  }

  return Response.json({ sent, failed, dead: deadIds.length, subscriptions: subs.length });
});