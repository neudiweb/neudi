# Plan: Pagos con Mercado Pago para Neudi (señas + suscripción)

> Estado: **PLAN — no implementado**. Nada de esto está codeado ni migrado todavía.
> Fecha: 2026-12-05
> Predecesor: `plan.md` (notificaciones push, implementado en commit `b442b82`).

## 0. Objetivos

1. **Señas en reservas**: el cliente paga una seña (porcentaje por servicio) al reservar desde la página pública, con el dinero yendo directo a la cuenta de Mercado Pago de cada negocio.
2. **Configuración MP por negocio**: cada negocio pega su credencial de MP en Configuración y los pagos le llegan a él ("solo pongan su clave para que los pagos le lleguen a ellos").
3. **Suscripción a Neudi**: $7999 ARS/mes, cobrada con la cuenta MP de Neudi, integrada con el gating de plan existente (`PlanGuard`).

## 1. Decisiones ya tomadas (acordadas con el usuario)

| # | Tema | Decisión |
|---|---|---|
| 1 | Monto de seña | **Porcentaje por servicio** (cada servicio tiene su % configurado) |
| 2 | Obligatoriedad | **Toggle por negocio**: "seña obligatoria" on/off. Si on: el turno queda **reservado 30 min** y expira si no se paga. Si off: el flujo sigue exactamente como hoy |
| 3 | Vías de pago | **Dos caminos**: (a) pago instantáneo vía MP, (b) el dueño/recepcionista marca manualmente **"seña pagada por transferencia"** (MP no puede rastrear transferencias directas CBU/alias) |
| 4 | Reembolsos | **Manual, sin automatizar en el MVP**: el cliente se queja/pide y el dueño o recepcionista reembolsa desde su propio panel de MP (o por banco, si fue transferencia) |
| 5 | Suscripción Neudi | **Link de pago mensual** de $7999 ARS con el token MP de Neudi → webhook extiende la validez del plan. El módulo oficial "Suscripciones" (Preapproval) queda como fase B |
| 6 | Integración MP | **Checkout Pro** (redirect a la página de MP) para el MVP. Bricks/Checkout API embebido queda como mejora futura |
| 7 | Reembolso automático | **Fuera de scope** del MVP |

## 2. Credencial de Mercado Pago: qué pega el negocio

MP maneja dos credenciales:

- **Public Key** → no secreta, se usa en el checkout del lado cliente.
- **Access Token** → la potente: desde ella se crean cobros **a nombre del negocio**, y la plata cae directo en su cuenta MP.

**Elección MVP**: el negocio copia su **Access Token** (panel de MP → "Tu información de cuentas" / desarrolladores) y lo pega en Configuración de Neudi. Cero intermediación, cero onboarding OAuth.

⚠️ El Access Token es un credential poderoso (permite más que cobrar). Mitigaciones obligatorias:

- **Cifrado en reposo con `pgcrypto`** (`pgp_sym_encrypt`); la clave simétrica va en Supabase secrets (mismo patrón que `NEUDI_WEBHOOK_SECRET`). Vault no es usable en este proyecto.
- **Tabla con RLS sin policies**: nadie la lee desde el frontend. Solo Edge Functions / RPCs SECURITY DEFINER acceden.
- **Nunca se loguea ni se expone** en responses, logs ni errores.
- El negocio puede **desconectar** en cualquier momento; rotar el token en el panel de MP invalida la conexión.
- **Fase futura**: reemplazar "pegar token" por OAuth ("Conectar con Mercado Pago") — más seguro, requiere registrar una app MP.

## 3. Arquitectura

```
[Configuración del negocio]
  pega Access Token → Edge fn mp-validate → GET /users/me → guarda cifrado
  toggle "seña obligatoria" + % por servicio

[Página pública — reserva]
  servicio con % de seña y negocio con MP configurado?
    ├─ NO obligatoria / sin seña configurada → flujo actual (igual que hoy)
    └─ SÍ → el turno se crea RESERVADO (PENDING, expira en 30 min)
        ├─ Opción A: "Pagar seña ahora" → Edge fn mp-create-preference
        │     → redirect Checkout Pro → cliente paga → vuelve a Neudi
        └─ Opción B: "Transferí por alias/CBU" → muestra instrucciones
              (alias/CBU del negocio) → el cliente transfiere y avisa

[MP notifica] → Edge fn mp-webhook (público, verify_jwt=false)
    → NUNCA confía en el body: re-consulta GET /payments/:id a la API de MP
    → aprobado: INSERT idempotente en mp_payments (unique mp_payment_id)
        → turno CONFIRMED + payment_status='paid'
        → push al negocio (reusa send-push): "🔔 Turno pago"

[Dueño/recepcionista] → botón "Seña pagada por transferencia" en el turno
    → RPC marca payment_status='manual_transfer' + CONFIRMED (si estaba PENDING)

[pg_cron */5 o similar] → expira turnos PENDING con seña obligatoria
    → start hold vencido (+30 min) → status EXPIRED, slot liberado
```

## 4. Cambios de base de datos

### 4.1 Tabla `business_mp_configs`

```sql
create table public.business_mp_configs (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  access_token_enc bytea not null,          -- pgp_sym_encrypt
  public_key text,                          -- opcional, no secreta
  environment text not null default 'live' check (environment in ('test','live')),
  mp_user_id text,                          -- id que devolvió GET /users/me al validar
  status text not null default 'connected', -- connected | error | disconnected
  last_validated_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.business_mp_configs enable row level security;
-- SIN policies: solo Edge Functions / SECURITY DEFINER leen
```

### 4.2 Toggles de seña

```sql
-- Por negocio (en businesses):
alter table public.businesses
  add column deposit_mandatory boolean not null default false;
-- alias/CBU para instrucciones de transferencia:
  add column payment_alias text,
  add column payment_cbu text;

-- Por servicio (en services):
alter table public.services
  add column deposit_percent numeric(5,2) check (deposit_percent between 0 and 100);
-- NULL o 0 = sin seña para ese servicio
```

**Asunción a confirmar**: el toggle de obligatoriedad es **por negocio** (no por servicio). Un servicio sin % configurado nunca exige seña aunque el toggle esté on.

### 4.3 Columnas en `appointments`

```sql
alter table public.appointments
  add column deposit_amount numeric(12,2),      -- monto calculado al reservar (snapshot)
  add column deposit_percent numeric(5,2),      -- snapshot del % del servicio
  add column payment_status text not null default 'none'
    check (payment_status in ('none','pending','paid','manual_transfer','refunded','expired')),
  add column deposit_paid_at timestamptz,
  add column hold_expires_at timestamptz;       -- creado_at + 30 min (solo seña obligatoria)
```

El estado `REQUIRES_DEPOSIT` ya existe en el enum `appointment_status` de la BD (ver plan.md §0) — se usa para los turnos con seña obligatoria aún no pagos; al aprobar pasan a `CONFIRMED`, al expirar a `EXPIRED`.

### 4.4 Tabla `mp_payments` (idempotencia + conciliación)

```sql
create table public.mp_payments (
  id uuid primary key default gen_random_uuid(),
  mp_payment_id bigint unique not null,         -- idempotencia: mismo pago 2 veces = 1 fila
  business_id uuid not null references public.businesses(id),
  appointment_id uuid references public.appointments(id),
  kind text not null check (kind in ('deposit','subscription')),
  amount numeric(12,2) not null,
  currency text not null default 'ARS',
  status text not null,                         -- approved | pending | rejected | refunded | ...
  preference_id text,
  external_reference text,                      -- lo que mandamos a MP (appointment_id o sub_id)
  raw_payload jsonb,                            -- último estado confirmado de la API de MP
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.mp_payments enable row level security;
-- sin policies (solo backend); el dueño puede leer agregados vía RPC si hace falta
```

El mismo patrón que `reminded_upcoming_at`: un pago notificado dos veces confirma el turno **una sola vez**.

### 4.5 Suscripción Neudi

```sql
-- En businesses:
alter table public.businesses
  add column plan_valid_until date;   -- NULL = sin plan activo (comportamiento actual manual)
```

**Asunción a confirmar**: mientras `plan_valid_until` sea NULL, se mantiene el comportamiento actual (el equipo activa cuentas manualmente). El webhook solo **extiende** (+30 días por pago aprobado); no acorta.

**Asunción a confirmar — grace period**: el push de "tu plan vence en X días" avisa antes del vencimiento; decidir si hay tolerancia de ~3 días de margen antes de bloquear el acceso.

### 4.6 RPC de configuración

`set_business_deposit_settings(p_business_id, p_mandatory, p_alias, p_cbu)` — mismo patrón que `set_business_notification_prefs`: permite OWNER/ADMIN/STAFF sin ser owner de la fila, con verificación de membresía adentro.

## 5. Edge Functions

### 5.1 `mp-validate` (o endpoint dentro de una fn existente)

- Input: business_id + access_token en crudo (solo en el request, jamás se loguea).
- Llama `GET https://api.mercadolibre.com/users/me` con el token.
- Si OK: guarda `access_token_enc`, `mp_user_id`, `last_validated_at`. Si no: devuelve error legible ("token inválido").
- **Secretos nuevos**: `MP_ENCRYPTION_KEY` (Supabase secret, `supabase secrets set`).

### 5.2 `mp-create-preference`

- Input: appointment_id (verificado contra la sesión/origen) o `kind='subscription'` (solo dueño).
- Descifra el token del negocio (deposit) o usa el token de Neudi (suscripción).
- Crea la preferencia vía `POST /checkout/preferences` con:
  - `external_reference` = `dep:{appointment_id}` o `sub:{business_id}:{timestamp}`
  - `notification_url` = la propia `mp-webhook`
  - `back_url` = página de vuelta en Neudi
  - `expires: true` + expiration_from para el hold de 30 min
- Devuelve `init_point` → el frontend redirige.
- `verify_jwt=false` + autenticación propia (como `send-push`), o JWT si el flujo va desde dashboard logueado; la página pública necesita auth propia.

### 5.3 `mp-webhook`

- Recibe notificación de MP (`type=payment`, `data.id`).
- **Re-consulta siempre** `GET /v1/payments/:id` (nunca confiar en el body del webhook — es solo un aviso).
- Mapea `external_reference`:
  - `dep:{appointment_id}` → si `approved`: insert en `mp_payments` (idempotente) + turno → `CONFIRMED` + `payment_status='paid'` + `deposit_paid_at=now()` + push al negocio (reusa `send-push`, evento nuevo "pago recibido").
  - `sub:{business_id}:...` → si `approved`: insert en `mp_payments` + `plan_valid_until = greatest(now()+30d, plan_valid_until+30d)` + push al negocio.
- Si `rejected`/`cancelled` en depósito: no tocar el turno (el cron lo expira igual); registrar en `mp_payments`.
- Responder 200 siempre que el payload sea parseable (MP reintenta si falla).

### 5.4 Reembolsos (MVP: manual)

**No se construye nada de refunds automáticos.** El flujo documentado es: el cliente pide → el dueño entra a su panel de MP → reembolsa. Neudi solo da soporte para que el dueño encuentre el pago (búsqueda por external_reference en `mp_payments`). El botón "Devolver" en la UI es fase post-MVP (llamar `PUT /v1/payments/:id/refunds` con el token del negocio).

## 6. Frontend

### 6.1 `DashboardSettings.tsx` — secciones nuevas

1. **"Mercado Pago"**: pegar Access Token → validar → badge "Conectado ✓" / error / "Desconectar". Mini-guía paso a paso para conseguir el token (la fricción real está acá). Modo test/live con badge visible.
2. **"Señas"**: toggle "Seña obligatoria" + campos alias/CBU para instrucciones de transferencia. El % se configura en cada servicio (modal de servicio existente).
3. **"Plan / Suscripción"**: estado actual (`plan_valid_until`, "Activo hasta…" o "Sin activar") + botón "Pagar plan ($7999/mes)" → redirect a Checkout Pro de Neudi.

### 6.2 `BusinessPage.tsx` — flujo de reserva pública

- Al elegir servicio: si el negocio tiene MP configurado y el servicio tiene %, calcular y mostrar "Seña: $X (Y%)".
- Si `deposit_mandatory`:
  - El turno se crea con `hold_expires_at = now() + 30min`.
  - Pantalla: dos opciones — **"Pagar seña ahora"** (redirect MP) o **"Transferir por alias/CBU"** (muestra alias/CBU + monto + "avisame cuando transfers" → el negocio lo confirma manualmente desde el turno).
  - Volver a la página muestra countdown de 30 min ("turno reservado, pagá antes de…").
- Si no obligatoria: comportamiento actual intacto (el seña/transferencia queda como opción visible opcional — **asunción**: se ofrece el botón de pagar seña igual pero no bloquea; confirmar).

### 6.3 Vista del turno (dashboard) — botones del negocio

- Turno con seña pendiente: botón **"Seña pagada por transferencia"** (solo si el negocio tiene alias/CBU configurados o siempre) → RPC que confirma manualmente.
- Registro de pagos del turno visible (cuánto, cuándo, vía MP o transferencia) — consulta a `mp_payments` vía RPC SECURITY DEFINER (sin policies, el frontend no lee la tabla directo).

### 6.4 `AuthGuard.tsx` / `AuthContext.tsx` — PlanGuard

- Hoy `hasProAccess` es binario/manual (`FreeAccessScreen`: "Tu cuenta todavía no está activada").
- Cambio: `hasProAccess = plan_valid_until is null ? (acceso manual actual) : plan_valid_until >= today`. Mientras no se pague nada, el comportamiento actual no se rompe.
- El texto de `FreeAccessScreen` agrega el link de pago cuando exista (`/settings?section=plan`).

## 7. Expiración y cron

- Nuevo job pg_cron (cada 5 min, patrón reminder): turnos `REQUIRES_DEPOSIT` con `hold_expires_at < now()` → `EXPIRED` + `payment_status='expired'`.
- El push "turno nuevo" **no** dispara para turnos con seña obligatoria no pagada (el negocio se entera cuando se paga o cuando el dueño confirma transferencia). **Asunción a confirmar.**

## 8. Seguridad — checklist

- [ ] Access tokens cifrados (pgcrypto), clave en Supabase secrets, nunca en repo/logs.
- [ ] Tablas `business_mp_configs` y `mp_payments`: RLS sin policies.
- [ ] `mp-webhook`: valida que el `external_reference` apunte a un registro real y que el monto coincida con `deposit_amount` antes de confirmar (nunca marcar paid por un webhook huérfano).
- [ ] Idempotencia por `unique(mp_payment_id)`.
- [ ] Re-consulta a la API de MP en cada webhook (source of truth = API, no el body).
- [ ] `mp-create-preference` para depósitos: verificar que el appointment pertenezca al negocio de la preference y el monto = snapshot de `deposit_amount` (el cliente no puede editar el precio en el request).
- [ ] Suscripción: `external_reference` firmado/atado al business_id; el webhook solo extiende.
- [ ] Sandbox de MP (cuentas de test) para todo el desarrollo antes de tocar producción.

## 9. Fases y estimaciones

| Fase | Alcance | Estimación |
|---|---|---|
| **A1** — Config MP | Migración 4.1, Edge fn validate, UI Settings (pegar/validar/desconectar), secretos | 2-3 días |
| **A2** — Señas | Migraciones 4.2/4.3/4.4, RPC settings, UI % por servicio + toggle + alias/CBU, `mp-create-preference`, `mp-webhook`, confirmación manual por transferencia, cron de expiración, UI página pública, push "pago recibido" | ~1 semana |
| **A3** — Suscripción Neudi | Migración 4.5, preferencia de suscripción (token Neudi), extensión de `plan_valid_until`, PlanGuard nuevo criterio, UI "Pagar plan", recordatorio push de vencimiento | 2-3 días |
| **B1** — Refunds en UI | Botón "Devolver seña" → API de refund con token del negocio | 3-4 días (post-MVP) |
| **B2** — OAuth MP | App MP registrada, flujo "Conectar con Mercado Pago" | post-MVP |
| **B3** — Preapproval oficial | Módulo Suscripciones de MP (recurrencia automática, reintentos) | 1-2 semanas (post-MVP) |
| **B4** — Bricks | Checkout embebido, sin redirect | 1-2 semanas (post-MVP) |

**Orden sugerido: A1 → A2 → A3.** A2 es el corazón y depende de A1.

## 10. Lo que ya tenemos resuelto (ahorra ~50% del trabajo)

- Edge Functions desplegadas + patrón `verify_jwt=false` con secreto propio ✅ (`send-push`)
- Gestión de secretos (`supabase secrets set`) ✅
- Webhook → reconsulta → estado idempotente ✅ (patrón `reminded_upcoming_at`)
- pg_cron para expiraciones/recordatorios ✅
- Push al negocio ✅ (`send-push` + suscripciones ya en la DB)
- UI de Settings con toggles y RPC de config para no-owner ✅ (`set_business_notification_prefs`)
- PlanGuard + `FreeAccessScreen` como punto de enganche ✅
- Migraciones versionadas numeradas (próxima: 021+) ✅

## 11. Supuestos a confirmar antes de codear

1. **Toggle de obligatoriedad por negocio** (no por servicio). Servicio sin % = sin seña siempre.
2. **Transferencia tardía**: si el cliente transfiere y el turno ya expiró (pasaron los 30 min), ¿el dueño puede reactivar/re-marcar pagado igual, o se pierde el turno? Propuesta: el dueño puede marcarlo como pagado y reconfirmar manualmente el turno (no se reabre automático).
3. **Grace period de suscripción**: ¿tolerancia de ~3 días antes de bloquear el acceso cuando vence `plan_valid_until`?
4. **Seña en turnos multi-servicio**: propuesto = suma de los importes de cada servicio (cada uno con su %).
5. **Seña opcional visible**: si el negocio tiene seña configurada pero NO obligatoria, ¿se ofrece igualmente el botón "pagar seña" (sin bloquear) o no se muestra?
6. **Push de "turno nuevo"**: los turnos con seña obligatoria no pagada NO avisan al negocio (recién avisan al confirmarse). OK.

## 12. Fuera de scope (explícito)

- Reembolsos automáticos / parciales.
- Marketplace con split de pagos (MP no paga al negocio por nosotros — cada negocio cobra con SU token).
- Pagos fuera de Argentina / otras monedas.
- Cobros recurrentes oficiales (fase B3).
- Checkout embebido Bricks (fase B4).