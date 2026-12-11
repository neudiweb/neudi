# Plan — Integración con Google (Login + Google Calendar)

> **Estado:** Fases 1 y 2 **implementadas en código** (2026-12-11). Falta la configuración externa (Google Cloud Console + Supabase Dashboard, ver §2.2) para que el login con Google funcione. La Fase 3 queda diferida.
> **Ruta aprobada:** login con Google + botón manual "Agregar a Google Calendar". La sync automática queda diferida como fase futura opcional.

---

## 0. Ruta aprobada (resumen)

| # | Qué | Costo | Esfuerzo | ¿Verificación Google? | Estado |
|---|-----|-------|----------|----------------------|--------|
| 1 | Login/registro con cuenta Google | $0 | 1–2 días | **NO** (scopes básicos) | ✅ A hacer |
| 2 | Botón "Agregar a Google Calendar" por turno (manual) | $0 | ~1 día | **NO** (sin OAuth) | ✅ A hacer |
| 3 | Sync automática con Google Calendar | $0, pero revisión + mantenimiento | 5–8 días + semanas de revisión de Google | **SÍ** (scope sensitivo) | 🕐 Diferida / opcional |

**Por qué este orden:**
- Las fases 1 y 2 no requieren verificación de Google, no guardan tokens y no tienen mantenimiento.
- El login con Google solo usa scopes básicos (`openid`, `email`, `profile`) → **non-sensitive**: pasar la app a "In production" en Google Cloud Console es un botón, sin revisión de Google.
- La fase 3 necesita el scope sensitivo `calendar.events` → revisión de Google (semanas) + mantenimiento de tokens permanente. Solo se hace si los usuarios la piden.

---

## 1. Estado actual del proyecto (lo que condiciona el diseño)

### 1.1 Autenticación
- `src/contexts/AuthContext.tsx`: login/registro con `signInWithPassword` / `signUp`; perfiles vía trigger `handle_new_user`; negocios vía RPC `get_user_businesses`.
- `src/lib/supabase.ts`: cliente con **`detectSessionInUrl: false`** ← ⚠️ punto crítico para el login OAuth (ver §2.3).
- Rutas `/login` y `/register`; deploy en GitHub Pages (carpeta `docs/`, base `/neudi/`, repo `neudiweb/neudi`).

### 1.2 Turnos
- Creación: RPC `create_public_appointment` (público y "Agregar turno" del dashboard).
- Estados: `PENDING → CONFIRMED → COMPLETED/NO_SHOW/CANCELLED`, más `REQUIRES_DEPOSIT`, `EXPIRED`, etc.
- Cambios de estado también server-side (`mp-webhook` confirma al pagarse la seña) → relevante solo para la fase 3.
- `businesses.timezone` (hoy `America/Argentina/Buenos_Aires`) y turnos en `timestamptz` (UTC).

---

## 2. Fase 1 — Login y registro con Google (gratis, SIN verificación)

### 2.1 Por qué no necesita verificación de Google
Supabase pide al loguear con Google solo los scopes básicos `openid`, `email` y `profile`, que Google clasifica como **non-sensitive**. Para esos scopes no hace falta el proceso de verificación: alcanza con que la pantalla de consentimiento esté publicada en **"In production"** (un botón en Google Cloud Console). Los límites del modo *Testing* (100 usuarios de prueba, refresh tokens de 7 días, pantalla de warning) solo afectan a scopes sensitivos o a apps que quedan en Testing — no es el caso del login.

### 2.2 Pasos

**Google Cloud Console:**
1. Crear/proyecto OAuth → *Google Auth Platform* → *OAuth consent screen* (External): nombre, emails de contacto, privacy policy (Neudi ya tiene la suya en la app).
2. Credenciales → *Client ID* → tipo **Web application**.
3. **Authorized redirect URI:** `https://xqywzrdxqxawrpkwfpgw.supabase.co/auth/v1/callback`
4. Durante el desarrollo: dejar la app en *Testing* y agregar los emails del equipo como test users. Al lanzar: **Publish app → In production** (sin revisión, ver §2.1).

**Supabase Dashboard:**
5. Authentication → Providers → **Google**: activar, pegar Client ID + Client Secret.
6. Authentication → URL Configuration: agregar `https://neudiweb.github.io/neudi/**` (y `http://localhost:*` para dev) a *Redirect URLs*.

**Frontend:**
7. `AuthContext`: agregar `loginWithGoogle()` → `supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin + '/neudi/login' } })`.
8. Botón "Continuar con Google" en `LoginPage.tsx` y `RegisterPage.tsx`.
9. Resolver el redirect de vuelta (§2.3).

### 2.3 ⚠️ `detectSessionInUrl: false`
`src/lib/supabase.ts` lo tiene en `false`. Con OAuth, el redirect vuelve a la app con la sesión en el hash de la URL y el cliente necesita procesarla. Opciones:
- **(a)** Cambiar a `true` globalmente → testear que no rompa `ResetPasswordPage` (hoy parsea el hash a mano y llama `setSession`; probablemente compatible).
- **(b)** Dejarlo en `false` y procesar el hash del login Google a mano en una ruta/callback (mismo patrón que ResetPasswordPage).

Recomendación: probar (a); si interfiere, (b).

### 2.4 Cuentas existentes
- Mismo email con contraseña + Google → Supabase enlaza identidades, misma cuenta. Sin conflicto.
- Usuario Google nuevo → el trigger `handle_new_user` crea el perfil → cae en `/onboarding` y crea su negocio como hoy. ✅

**Esfuerzo: 1–2 días** (casi todo configuración).

---

## 3. Fase 2 — Botón "Agregar a Google Calendar" (manual)

### 3.1 Cómo funciona
Link plantilla de Google Calendar, sin OAuth ni backend:

```
https://calendar.google.com/calendar/render?action=TEMPLATE
  &text={cliente} — {servicio}
  &dates=YYYYMMDDTHHMMSS/YYYYMMDDTHHMMSS   (hora local del negocio)
  &ctz=America/Argentina/Buenos_Aires      (timezone del negocio)
  &details=Tel: {teléfono} · Reserva Neudi ({slug}) · Estado: {estado}
```

- `ctz` fija la timezone del negocio → el evento se crea a la hora correcta aunque la cuenta de Google del usuario esté en otra zona.
- El usuario ya tiene su cuenta de Google en el navegador → no hace falta autenticación de nuestro lado.
- Se abre el calendario con el evento precargado; el usuario aprieta **Guardar**.

### 3.2 Dónde va el botón
1. **Dashboard (dueño):** en el detalle de cada turno de la Agenda → "Agregar a Google Calendar".
2. **Página pública (cliente final):** en la pantalla de confirmación de la reserva → el cliente también puede agregar su turno a SU calendario. Bonus gratis.
3. *(Opcional 2b)* Link en el email de confirmación.

### 3.3 Qué NO hace (dejarlo claro en la UI)
- Es una **copia** del turno: si se reagenda o cancela en Neudi, el evento sigue en el Google del usuario hasta que lo borre a mano.
- Un clic por evento; no hay sync masiva ni backfill.

### 3.4 Opcional: archivo `.ics`
Para usuarios de Outlook/Apple Calendar: mismo turno como archivo `.ics` descargable (Google también lo importa). Decidir si entra en fase 2 o después.

### 3.5 Implementación (~1 día)
- `src/utils/googleCalendar.ts`: `buildGoogleCalendarUrl(appointment, services, businessTimezone)` con `encodeURIComponent` en text/details.
- Botón en el drawer/detalle de turno del dashboard y en la confirmación pública.
- Test manual: clic → Google abre precargado → guardar → evento existe con hora correcta.

---

## 4. Fase 3 (futura, opcional) — Sync automática con Google Calendar

> Se documenta aquí para que la decisión futura esté informada. **No se implementa hasta que los usuarios la pidan.**

### 4.1 Qué es el "trabajo de verificación" de Google
- El scope necesario (`https://www.googleapis.com/auth/calendar.events`) es **sensitivo** según Google → para uso en producción sin warnings hace falta **verificación de la app**.
- Qué pide Google:
  - Branding: nombre, logo, homepage del proyecto y **dominio verificado** (registro DNS o archivo HTML).
  - Privacy policy y términos de servicio (Neudi ya los tiene).
  - **Justificación por scope** + **video demo** (screencast) del flujo de consentimiento y del uso de los datos.
  - Cuestionario de tratamiento de datos (qué se guarda, cómo, cómo se elimina).
- Revisión por Google (Trust & Safety): reportes recientes de **semanas de espera** (casos de 6 semanas). Puede rechazarse → corregir y reenviar.
- Mientras no esté verificada: los usuarios ven la pantalla "Google no verificó esta aplicación" (pueden continuar por "Configuración avanzada"), y con la enforcement actual algunos flujos quedan **bloqueados antes del consentimiento**.
- **Costo en dinero: $0.** El costo es tiempo, video demo y reenvíos.
- (No requiere auditoría anual CASA — eso es solo para scopes *restricted*; `calendar.events` es *sensitive*.)

### 4.2 Qué es el "mantenimiento" (ongoing, solo fase 3)
- Los access tokens de Google vencen (~1 hora): la función debe refrescarlos con el refresh token y persistir el nuevo.
- `invalid_grant`: el usuario revocó el acceso o cambió su contraseña de Google → marcar la conexión como desconectada y avisar (reutilizar el push `send-push` existente).
- Google expira refresh tokens **sin uso durante 6 meses**.
- Cuotas y errores de la API (429/5xx): backoff, reintentos, log de errores.
- Edge cases: evento borrado a mano en Google (recrear vía tabla de mapeo), duplicados, cambio de timezone del negocio, borrado del negocio.
- Monitoreo: `last_synced_at` / `last_error` por conexión + vista para OWNER/ADMIN.
- QA cada vez que cambie la lógica de turnos (todo estado nuevo debe mapearse a evento).

### 4.3 Cómo son las "pruebas" de Google (modo Testing)
Mientras la app OAuth esté en estado **Testing**:
- Solo entran hasta **100 usuarios de prueba** cargados en la pantalla de consentimiento.
- Pantalla de warning "Google no verificó esta aplicación".
- Los refresh tokens **vencen a los 7 días** → el usuario tendría que reconectar semanalmente.
Al pasar a **In production** (un botón): desaparecen el tope de usuarios y la expiración de 7 días. Para la fase 1 eso alcanza (scopes básicos). Para la fase 3 el warning sigue hasta completar la verificación (§4.1).

### 4.4 Diseño técnico (si algún día se decide implementar)

**Flujo OAuth propio (recomendado sobre reusar el token del login):**
```
Settings → Edge Function google-oauth-start (URL de consentimiento + state firmado)
        → Google consent (scope calendar.events, access_type=offline, prompt=consent)
        → redirect a Edge Function google-oauth-callback (code → tokens)
        → tokens cifrados en tabla google_connections
        → redirect a /dashboard/settings
```
Ventajas: funciona también para usuarios email/password; el redirect URI es la propia Edge Function (no toca la allowlist de Supabase ni `detectSessionInUrl`); consentimiento separado del login.

**Schema (migración nueva):**
```sql
create table google_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_id uuid references businesses(id) on delete cascade,  -- null = todos
  google_email text,
  access_token text,                    -- cifrado (pgcrypto), solo backend
  refresh_token text,                   -- cifrado, NUNCA al frontend
  token_expiry timestamptz,
  calendar_id text not null default 'primary',
  is_active boolean not null default true,
  sync_status text not null default 'active',  -- active | disconnected | error
  last_synced_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, business_id)
);

create table google_calendar_events (
  appointment_id uuid primary key references appointments(id) on delete cascade,
  connection_id uuid not null references google_connections(id) on delete cascade,
  google_event_id text not null,
  last_synced_status text,
  synced_at timestamptz not null default now()
);
```
- RLS: sin SELECT para `authenticated` (los tokens no salen del backend). El frontend ve un estado resumido vía RPC `get_google_connection_status()` (sin tokens).

**Motor de sync (Edge Function `calendar-sync`):**
- Disparadores: trigger `AFTER INSERT/UPDATE` en `appointments` → `pg_net` → function (cubre incluidos los cambios de `mp-webhook`), + `pg_cron` cada 5–15 min como reconciliación.
- Mapeo de estados (decisiones pendientes, ver §6):

| Estado Neudi | Acción en Google |
|---|---|
| PENDING / REQUIRES_DEPOSIT | Evento `tentative` (o solo CONFIRMED — decidir) |
| CONFIRMED | Evento `confirmed` |
| CANCELLED / REJECTED / EXPIRED / DEPOSIT_EXPIRED | Borrar evento (o marcar cancelled — decidir) |
| COMPLETED | Dejar histórico |

- Campos: `summary` = "Cliente — Servicio(s)", `start`/`end` con `timeZone` del negocio, `extendedProperties.private.neudi_appointment_id` para idempotencia.
- Nunca hacer fallar un turno en Neudi por un error de Calendar (log + `last_error`).
- Backfill inicial al conectar ("Sincronizar turnos existentes").

**UI:** sección "Google Calendar" en `DashboardSettings.tsx` (conectar/desconectar/estado/toggle por negocio/"Sincronizar ahora").

---

## 5. Riesgos generales

| Riesgo | Mitigación |
|---|---|
| `detectSessionInUrl: false` rompe el redirect OAuth de Fase 1 | §2.3: probar opción (a), fallback (b) |
| Redirect URLs de Supabase no incluyen el dominio de Pages | Agregar `https://neudiweb.github.io/neudi/**` en el dashboard |
| Fase 3: cambios server-side (mp-webhook) no se sincronizan | Trigger en DB + cron, no solo frontend |
| Fase 3: timezones | Siempre enviar `timeZone` del negocio en eventos |
| Fase 2: usuario reagenda y queda evento viejo en Google | Aclaración en UI; a futuro, fase 3 lo resuelve |

---

## 6. Decisiones pendientes

1. **Fase 2:** ¿el botón también va en el email de confirmación? ¿incluimos `.ics` o solo el link de Google?
2. **Fase 2:** texto del evento: "Neudi — {cliente} ({servicio})" vs solo "{cliente}".
3. **Fase 3 (cuando aplique):** ¿PENDING se sincroniza como tentative o solo se sincroniza al confirmarse?
4. **Fase 3:** ¿cancelar borra el evento o lo deja como "cancelled"?
5. **Fase 3:** multinegocio: ¿conexión por usuario con toggle por negocio (recomendado) o por negocio?
6. **Fase 3:** ¿sync también para el cliente final (invitarlo a SU calendario)? Feature aparte, fuera de alcance.

---

## 7. Archivos a tocar (fases aprobadas)

| Archivo | Cambio | Fase |
|---|---|---|
| `src/contexts/AuthContext.tsx` | `loginWithGoogle()` | 1 |
| `src/pages/auth/LoginPage.tsx` / `RegisterPage.tsx` | Botón "Continuar con Google" | 1 |
| `src/lib/supabase.ts` | `detectSessionInUrl` (§2.3) | 1 |
| `src/utils/googleCalendar.ts` (nuevo) | `buildGoogleCalendarUrl()` | 2 |
| Dashboard Agenda (detalle de turno) | Botón "Agregar a Google Calendar" | 2 |
| Confirmación de reserva pública | Botón para el cliente | 2 |
| Google Cloud Console + Supabase Dashboard | Configuración OAuth (§2.2) | 1 |
| `supabase/functions/google-*`, `calendar-sync`, migración 031+ | Solo si se activa la fase 3 | 3 (diferida) |

---

*Documento de planificación. Fases 1 y 2 implementadas en el código (ver §7); el botón del cliente final (página pública) quedó pendiente porque esa página todavía no tiene flujo de reserva.*