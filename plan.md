# Plan: Notificaciones push para Neudi (PWA Android + iOS)

> Estado: **PLAN — no implementado**. Nada de esto está codeado ni migrado todavía.
> Fecha: 2026-12-05

## 0. Verificación de acceso a Supabase (solo lectura, hecha hoy)

Proyecto activo del app: `xqywzrdxqxawrpkwfpgw` ("neudi", sa-east-1, PG 17, ACTIVE_HEALTHY).
Se hizo acceso de lectura vía MCP (no se modificó nada). Hallazgos que condicionan el diseño:

| Hallazgo | Implicancia |
|---|---|
| `pg_cron` **instalado** | Se puede programar el escaneo de recordatorios dentro de la BD (versionado en migración). |
| `pg_net` **NO instalado** | Los triggers de Postgres hoy no pueden llamar HTTP. Hay que habilitarlo (`create extension pg_net`) para que el trigger de "turno nuevo" dispare la push al instante. Está disponible en free tier. |
| `businesses` sin columnas de notificaciones | Se agregan los dos booleanos (ver §2). |
| `appointments` solo tiene trigger `updated_at` | No hay lógica de notificación previa; no hay que pisar nada. |
| `appointment_status`: PENDING, CONFIRMED, REQUIRES_DEPOSIT, REJECTED, EXPIRED, CANCELLED, COMPLETED, NO_SHOW | El recordatorio opera sobre `CONFIRMED`. |
| `business_members.role`: OWNER, ADMIN, STAFF | Los receptores son miembros del negocio (todos los que suscriban su dispositivo). |
| DashboardSettings hoy es **stub** (el form no persiste nada) | La página de Configuración necesita persistencia real para los toggles; es parte del trabajo. |
| 199 turnos existentes (63 CONFIRMED) | Escala de datos trivial para el free tier. |

## 1. Arquitectura (resumen)

```
[Página pública] --anon--> create_public_appointment (RPC existente)
        |
        v (INSERT en appointments)
[Trigger AFTER INSERT]  ¿rol anon? ¿toggle nuevo-encendido?
        |  pg_net.http_post (async, no bloquea)
        v
[Edge fn send-push]  filtra subscriptions SOLO del business_id -> web-push (VAPID)
        |
        v
[Service worker del PWA]  -> notificación nativa en Android/iOS

[pg_cron */30min] -> RPC dispatch_upcoming_notifications()
        |  SELECT CONFIRMED con start_at en (now, now+30min] sin flag
        |  pg_net.http_post por negocio (digest)
        v
[Edge fn send-push] -> 1 notificación resumen por negocio -> marca flag
```

- **Android**: Web Push funciona en Chrome con permiso (y mejor con PWA instalada).
- **iOS**: desde iOS 16.4 el push solo funciona con la **PWA instalada** en pantalla de inicio → la UI debe guiar la instalación.
- La **entrega** la hacen los servicios de push del navegador (FCM/Autopush): costo 0 y no pasa por Supabase.

## 2. Cambios de base de datos (1 migración nueva: `016_notificaciones_push.sql`)

### 2.1 Extensiones
```sql
create extension if not exists pg_net with schema extensions;
-- pg_cron ya existe
```

### 2.2 Toggles por negocio (booleanos en `businesses`)
```sql
alter table public.businesses
  add column notify_new_appointments boolean not null default true,
  add column notify_upcoming_appointments boolean not null default true;
```
**Por qué booleanos en la fila y no otra estructura:** es lo más eficiente posible — cero tabla extra, cero join; el trigger y el cron ya leen la fila del negocio. Una tabla key-value de preferencias solo agrega complejidad. (Alternativa descartada para v1: preferencias **por usuario**; tiene sentido si después cada staff quiere sus propios avisos — se puede agregar sin romper nada, pero la UI actual de Configuración es por negocio y los avisos son del negocio.)

### 2.3 Tabla `push_subscriptions`
```sql
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  last_error_at timestamptz  -- para marcar endpoints muertos (404/410) sin borrar de inmediato
);
create index idx_push_subs_business on public.push_subscriptions(business_id);
```
RLS:
- `SELECT/UPDATE/DELETE`: solo filas propias (`user_id = auth.uid()`).
- `INSERT`: `user_id = auth.uid()` **y** `is_business_member(business_id, user_id)` (reusa helper existente).
- El service role (edge functions) bypasea RLS y **siempre filtra por `business_id`** en código → aislamiento por negocio garantizado en servidor, no solo en RLS.

### 2.4 Flag de recordatorio en `appointments`
```sql
alter table public.appointments
  add column reminded_upcoming_at timestamptz;  -- NULL = aún no se recordó
```
Garantiza *exactly-once* aunque el cron se solape o falle un ciclo.

### 2.5 Trigger "turno nuevo solo desde afuera"
```sql
create or replace function public.notify_new_appointment() returns trigger
language plpgsql security definer set search_path = public, extensions as $$
declare v_notify boolean;
begin
  -- Solo avisa si el insert vino de ANÓNIMO (página pública).
  -- El dashboard (logueado) crea con rol authenticated -> no molesta al dueño.
  if coalesce(current_setting('request.jwt.claims', true)::json->>'role', '') <> 'anon'
     or coalesce(current_setting('request.jwt.claims', true)::json->>'sub', '') <> '' then
    return null;
  end if;
  select notify_new_appointments into v_notify from public.businesses where id = new.business_id;
  if not v_notify then return null; end if;
  perform net.http_post(
    url := '<SUPABASE_URL>/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type','application/json','Authorization', 'Bearer ' || current_setting('app.service_role_key', true)),
    body := jsonb_build_object('business_id', new.business_id, 'type', 'new_appointment', 'appointment_id', new.id)
  );
  return null;
end; $$;

create trigger appointments_notify_new
  after insert on public.appointments
  for each row execute function public.notify_new_appointment();
```
Notas:
- Hoy **dashboard y página pública usan el mismo RPC** `create_public_appointment`; la única diferencia es el rol de la sesión (`anon` vs `authenticated`), así que el trigger discrimina sin tocar la RPC ni agregar columnas.
- Edge case conocido: si al dueño se le expira la sesión en el dashboard, su propio alta se contaría como "anónima" y recibiría el aviso. Aceptable (y el dashboard ya reloguea en la práctica). Si más adelante aparecen otros canales (WhatsApp, recepcionista), agregar una columna `created_via` será el paso siguiente — no ahora.
- La service role key viaja como GUC `app.service_role_key` (secret en Supabase), nunca en el cliente.

### 2.6 Cron de recordatorios (cada 30 min)
```sql
create or replace function public.dispatch_upcoming_notifications() returns void ...
-- 1) candidatos: status='CONFIRMED' y start_at > now() y start_at <= now()+30min y reminded_upcoming_at is null
-- 2) grupo por business_id con notify_upcoming_appointments = true
-- 3) por cada negocio: net.http_post(send-push, {business_id, type:'upcoming', appointments:[{id,client_name,start_at}...]})
-- 4) update appointments set reminded_upcoming_at = now() where id in (ids enviados)
-- 5) pg_cron: select cron.schedule('neudi-upcoming-reminders', '*/30 * * * *', $$select public.dispatch_upcoming_notifications()$$);
```

## 3. Edge Functions

### 3.1 `send-push` (la único que habla con los servicios de push)
- Solo invocable con la service role key (la que usan trigger/cron vía pg_net).
- Recibe `{business_id, type, appointment_id? | appointments?}`.
- **Aislamiento**: `select * from push_subscriptions where business_id = $1` — nada más. Un negocio nunca recibe filas de otro.
- Arma el mensaje:
  - `new_appointment`: "🆕 Turno nuevo: {cliente} — {hora}" + tap abre agenda del negocio.
  - `upcoming`: **digest** "⏰ Tenés {n} turno(s) en los próximos 30 min: 15:00 Ana · 15:30 Luján" (una sola notificación por ciclo → no satura).
- Envío con `web-push` (VAPID). Si 404/410 → marca `last_error_at` / borra la fila (limpieza automática).
- Claves VAPID: pública en `VITE_VAPID_PUBLIC_KEY` (client), privada como secret del proyecto (`VAPID_PRIVATE_KEY`). Se generan una vez con `npx web-push generate-vapid-keys`.

**Riesgo técnico conocido:** `web-push` (npm) en runtime Deno de Supabase debería funcionar vía npm-compat, pero si diera problemas, fallbacks en orden: (a) implementación mínima VAPID+AES128GCM con WebCrypto nativo de Deno (~100 líneas), (b) relay tipo OneSignal. Decidir en la implementación; el resto del diseño no cambia.

### 3.2 Despliegue
`supabase functions deploy send-push` (o vía MCP `deploy_edge_function`). Secrets: `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, y la service role key para pg_net.

## 4. Cliente (front)

### 4.1 Service worker con push — `src/sw.ts`
Migrar `vite-plugin-pwa` de `generateSW` (actual) a `strategies: 'injectManifest'` con `filename: 'sw.ts'`:
- `addEventListener('push')` → `showNotification(title, {body, icon, data:{url}})`.
- `addEventListener('notificationclick')` → focus/open en `/neudi/dashboard/agenda` del negocio.
- `skipWaiting/clientsClaim` para autoUpdate existente.
Es el cambio más "quirúrgico" del front; el resto del PWA (manifest, cache) queda igual.

### 4.2 `src/lib/push.ts` + hook `usePushNotifications`
- `ensurePermission()` (pedir permiso; detectar `denied`).
- `subscribeDevice(businessId, userId)` → `registration.pushManager.subscribe({applicationServerKey: vapid})` → upsert en `push_subscriptions` (endpoint + keys).
- `unsubscribeDevice()` → pushManager.unsubscribe + delete de la fila.
- Detección iOS-no-instalada (`navigator.standalone === false` en iOS) → mostrar hint "Instalá la app desde Compartir → Agregar a pantalla de inicio para recibir avisos".
- Sincronización al iniciar sesión: si ya hay permiso granted, re-suscribir (los endpoints expiran).

### 4.3 UI en Configuración (`DashboardSettings.tsx`, que además pasa a persistir de verdad)
Sección "Notificaciones" con:
1. Switch **"Avisar turnos nuevos (reservas online)"** → `businesses.notify_new_appointments`.
2. Switch **"Recordar turnos próximos (30 min antes)"** → `businesses.notify_upcoming_appointments`.
3. Tarjeta de dispositivo: estado del permiso (otorgado/denegado/no pedido), botón "Activar en este dispositivo" / "Desactivar en este dispositivo", hint de iOS si corresponde.
Los dos switches son **independientes** (requisito explícito). Persistencia real: update al `businesses` de la sesión actual (hoy la página no guarda nada — se conecta al mismo patrón de updates que usan otras páginas del dashboard).

### 4.4 Env
- `.env`: `VITE_VAPID_PUBLIC_KEY=...` (pública, va en el bundle — es normal en web push).

## 5. Respuestas a las preguntas abiertas (con recomendación)

1. **¿Booleano u otra forma?** Booleano en `businesses` (default true). Más eficiente no hay: misma fila, cero joins. Por-usuario queda como evolución natural.
2. **¿30 min u 1 hora?** El consumo de BD es casi idéntico (miles de invocaciones/mes << 500k del free tier). Lo que decide es la **saturación**: con cron de 30 min + **digest por negocio** (una notificación que lista los turnos próximos) nunca molesta, y el aviso llega ~30 min antes. Recomendación: **30 min + digest**. Si después se prefiere ping por turno individual, se cambia el lead a 60 min sin tocar estructura.
3. **¿Solo turnos externos?** Sí: el trigger discrimina `anon` vs `authenticated` (hoy ambos usan el mismo RPC). El dueño que crea desde Neudi no se molesta a sí mismo.
4. **Aislamiento por negocio:** triple capa — trigger/cron filtran por `business_id`, la tabla tiene RLS por usuario, y `send-push` solo consulta subscriptions del negocio recibido.
5. **Consumo free tier:** trigger = 1 función microsegundos por turno externo; cron = 48 ejecuciones/día; push delivery = 0 (servicios del navegador). Estaría usando <1% de cuota.

## 6. Orden de implementación (cuando des luz verde)

1. Migración `016_notificaciones_push.sql` (extensiones, columnas, tabla+RLS, trigger, cron) — vía `apply_migration` o archivo local + deploy.
2. Generar claves VAPID; secrets en Supabase.
3. Edge function `send-push` + despliegue.
4. Front: migrar SW a injectManifest + `sw.ts`; `push.ts`/hook.
5. Front: sección Notificaciones en Configuración (con persistencia real de los 2 booleanos).
6. Prueba end-to-end manual: reservar desde la página pública con una PWA suscrita → debe llegar "Turno nuevo" al negocio; esperar ciclo de cron (o forzar el RPC a mano) → digest de próximos.
7. Commit/push solo con aprobación explícita.

## 7. Fuera de alcance (por ahora)
- App nativa / TWA / FCM.
- Recordatorios al **cliente** final (requería que el cliente suscriba su dispositivo desde la página pública; es extensible después: la tabla ya tiene business_id, faltaría un tipo de suscriptor).
- Preferencias por usuario/staff.
- Columna `created_via` para canales futuros.