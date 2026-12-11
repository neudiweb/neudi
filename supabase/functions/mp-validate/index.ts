// mp-validate — Valida el Access Token de Mercado Pago que pega el dueño
// del negocio en Configuración y lo guarda CIFRADO (plan-pagos.md v5 §5.1).
//
// Se invoca con el JWT del usuario (verify_jwt = true, default). Solo
// OWNER/ADMIN del negocio pueden conectar/desconectar.
//
// Flujo:
//   1. Identifica al usuario con su propio JWT.
//   2. Verifica rol OWNER/ADMIN en business_members.
//   3. Valida el token contra GET https://api.mercadolibre.com/users/me.
//   4. Guarda cifrado vía RPC save_business_mp_token (service role).
//
// El token NUNCA se loguea ni se devuelve al cliente.
//
// Secrets: ninguno propio (usa SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY,
// inyectados por Supabase).

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const MP_USERS_ME = "https://api.mercadolibre.com/users/me";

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
    // Preflight CORS (el gateway no lo resuelve solo).
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (req.method !== "POST") {
    return json({ error: "method_not_allowed" }, 405, req);
  }

  // 1. Usuario desde su JWT (verify_jwt ya valida la firma en el gateway).
  const authHeader = req.headers.get("Authorization") ?? "";
  if (!authHeader.startsWith("Bearer ")) {
    return json({ error: "missing_authorization" }, 401, req);
  }
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: authHeader } },
  }, req);
  const { data: userData, error: userError } = await userClient.auth.getUser();
  if (userError || !userData.user) {
    return json({ error: "unauthorized" }, 401, req);
  }
  const userId = userData.user.id;

  // 2. Rol OWNER/ADMIN en el negocio.
  let payload: { business_id?: string; token?: string; environment?: string };
  try {
    payload = await req.json();
  } catch {
    return json({ error: "invalid_json" }, 400, req);
  }
  const businessId = payload.business_id;
  const token = (payload.token ?? "").trim();
  const environment = payload.environment === "test" ? "test" : "live";
  if (!businessId) {
    return json({ error: "missing_business_id" }, 400, req);
  }

  const { data: member, error: memberError } = await supabaseAdmin
    .from("business_members")
    .select("role")
    .eq("business_id", businessId)
    .eq("user_id", userId)
    .maybeSingle();
  if (memberError) {
    console.error("Error comprobando membresía:", memberError.message);
    return json({ error: "internal_error" }, 500, req);
  }
  if (!member || (member.role !== "OWNER" && member.role !== "ADMIN")) {
    return json({ error: "forbidden" }, 403, req);
  }

  // 3. Validar el token contra la API de MP.
  if (!token || token.length < 10) {
    return json({ error: "invalid_token", message: "El token parece vacío o muy corto." }, 400, req);
  }

  let mpUser: { id?: number; nickname?: string; public_key?: string; status?: string };
  try {
    const mpRes = await fetch(MP_USERS_ME, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!mpRes.ok) {
      if (mpRes.status === 401 || mpRes.status === 403) {
        return json({
          error: "invalid_token",
          message: "Mercado Pago rechazó el token. Copialo de nuevo desde el panel de desarrolladores (Integraciones → tu app → Credenciales, con el selector de entorno en Prueba o Producción; empieza con APP_USR-).",
        }, 400, req);
      }
      console.error("MP users/me respondió", mpRes.status);
      return json({ error: "mp_error", message: "Mercado Pago no respondió bien. Intentá de nuevo en unos minutos." }, 502, req);
    }
    mpUser = await mpRes.json();
  } catch (err) {
    console.error("Error llamando a MP:", err instanceof Error ? err.message : err);
    return json({ error: "mp_error", message: "No pudimos hablar con Mercado Pago. Intentá de nuevo." }, 502, req);
  }

  if (!mpUser?.id) {
    return json({ error: "invalid_token", message: "Respuesta inesperada de Mercado Pago." }, 400, req);
  }

  // 4. Guardar cifrado (RPC service-role; la tabla no tiene policies).
  const { error: saveError } = await supabaseAdmin.rpc("save_business_mp_token", {
    p_business_id: businessId,
    p_token: token,
    p_environment: environment,
    p_mp_user_id: String(mpUser.id),
    p_public_key: mpUser.public_key ?? null,
  });
  if (saveError) {
    console.error("Error guardando token:", saveError.message);
    return json({ error: "save_error" }, 500, req);
  }

  return json({
    ok: true,
    mp_user_id: String(mpUser.id),
    nickname: mpUser.nickname ?? null,
  }, 200, req);
});