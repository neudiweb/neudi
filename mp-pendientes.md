# Pendientes Mercado Pago (post-E2E test)

Pendientes acordados después del E2E con pagos de prueba (spa-cio y Neudiweb, dic 2026).
Estos ítems NO bloquean el paso a producción, pero conviene resolverlos antes o apenas se pase a live.

## Registro del E2E completo — dic 15 2026 (neudiweb test, MP test user 3916762105)

### Infraestructura verificada
- DB: 22 tablas, migraciones hasta 047, triggers y pg_net OK.
- Schedules (pg_cron): `neudi-upcoming-reminders` */30, `neudi-expire-deposits` */5, `neudi-subscriptions` 0 13 UTC — los 3 corren.
- 5 edge functions desplegadas; secrets `MP_ACCESS_TOKEN` (plataforma) y `NEUDI_WEBHOOK_SECRET` OK.
- `mp_encryption_config`: la tabla estaba VACÍA y `mp-validate` devolvía 500 `save_error`; se insertó la fila de cifrado (fix por dato, no código).
- `businesses.mp_enabled=false` aunque el negocio estaba conectado; se habilitó desde el front (switch "Acepto pagos con Mercado Pago" + "Guardar cambios de pagos"), no por DB directa.

### E2E suscripción ✅
- Pago Checkout Pro $29.273 (plan agenda, 1x) → approved `195523431792`.
- Webhook → `mp_payments.status=approved`; `business_product_access` `status=active`, `valid_until=2027-01-14` (+30 días). Trial `trial_until=2026-12-29` intacto.

### E2E seña ✅
- Turno `add8ffc1` (Coloración $15.000, seña opcional 30% = $4.500, jue 17 dic 09:15) → botón "Mercado Pago · Seña" → preferencia `dep:add8ffc1…` → checkout guest con Visa test (titular `APRO` + DNI 12345678) → approved `195525851660`.
- Webhook procesó **sin re-lanzar a mano** (gracias al fix) → `mp_payments` deposit approved; turno `CONFIRMED` + `payment_status=paid` + `deposit_paid_at` seteado; push `deposit_paid` enviado.

### Fix de webhook (commit `ddfffae`, pusheado y desplegado)
- `collections/search` tiene demora de minutos en el índice: un webhook de pago recién aprobado caía en `mp_query_failed` y había que re-lanzar a mano.
- Se agregó fallback `GET /collections/{id}` (respuesta inmediata, mismo shape) entre `/v1/payments/{id}` y `collections/search`. Verificado: seña E2E funcionó de punta a punta sin intervención.

### E2E "pago que no entra" (rechazo) ✅
- Cobro del resto del turno $10.500 (botón "Mercado Pago", referencia `tot:add8ffc1…`) con Visa test titular `OTHE` + DNI 12345678 → checkout `congrats/rejected`.
- Webhook registró `mp_payments.status=rejected` (pago `195526718894`) y **no tocó el turno**: sigue `CONFIRMED`/`paid` por la seña, sin `deposit_paid_at` nuevo. Comportamiento correcto: rejected/cancelled solo se registran, 200 siempre.

### Devoluciones — NO testeado E2E (queda pendiente)
- Intent de refund vía API (`POST /v1/payments/195525851660/refunds`) con el token del test user:
  - desde el runtime local → 403 (WAF de MP);
  - desde el browser (Playwright) → **401 "Unauthorized use of live credentials"** (MP bloquea ese uso de la credencial fuera del servidor; el GET de consulta sí pasa, 200).
- El stack no tiene función de refund: `mp-webhook` no maneja el topic refund y registra `status=refunded` en `mp_payments` sin tocar turnos (por diseño, el webhook solo confirma, nunca revierte).
- El flujo de devolución real es **manual**: el seller devuelve desde el dashboard de MP, y en la app se registra con "Ya reintegré" (Economía → cierre de caja → `app_refunds`, migración 040).
- [ ] Pendiente: probar una devolución end-to-end real (devolver desde panel del seller de prueba → verificar webhook `refunded` + registro en `app_refunds`).

### Tarjetas de prueba (test user 3916762105, todas venc 11/30 CVV 123)
| Tarjeta | Número | Titular | Resultado |
|---|---|---|---|
| Visa | 4509 9535 6623 3704 | `APRO` + DNI 12345678 | approved |
| Visa | 4509 9535 6623 3704 | `OTHE` + DNI 12345678 | rejected |
| Mastercard | 5031 7557 3453 0604 | — | no probada |
| Visa débito | 4002 7686 9439 5619 | — | no probada |
| (cualquiera) | — | titular `CONT` | queda `in_process` |

### Datos de prueba creados (para limpiar o mantener)
- Turnos: `db7125eb` (CANCELLED, click equivocado), `add8ffc1` (CONFIRMED/paid, seña $4.500 pagada), `3b9b6c01` (COMPLETED) — cliente "Cliente Prueba MP", jue 17 dic.
- `mp_payments`: `195523431792` (subscription approved), `195525851660` (deposit approved), `195526718894` (total rejected).
- `business_product_access` (neudiweb-test/agenda): active hasta 2027-01-14.

### Pendiente de producción
- [ ] Pasar el **token de producción real** (cuenta MP del negocio/Neudi live) — el actual es del test user 3916762105; al conectar la cuenta real, `mp-validate` + un pago de seña real de verificación.
- [ ] Verificar `x-signature` (ítem 4 abajo).

## 4. Verificar la firma `x-signature` del webhook de MP

Hoy `mp-webhook` se despliega con `--no-verify-jwt` y no valida la firma
`x-signature` que Mercado Pago manda en cada notificación. El riesgo actual es
bajo porque el webhook **siempre re-consulta la API de MP** como fuente de
verdad (monto + external_reference + status) y tiene idempotencia por
`mp_payment_id`, pero un tercero podría gatillar re-consultas con ids
inventados.

Tareas:
- [ ] Leer el secreto de webhook configurado en la app de MP (panel → webhooks).
- [ ] Validar `x-signature` (schema: `ts=` + `v1=` HMAC-SHA256 del body con el
      secreto) en `mp-webhook` antes de procesar; responder 200 igualmente
      (MP reintenta con 2xx/3xx nomás) pero loguear el rechazo.
- [ ] Probar con firma inválida y con firma válida en modo test.

## 5. Fase B — Renovación automática con preapproval (suscripción recurrente)

Hoy (Fase A) la suscripción se cobra con **Checkout Pro mensual manual**: el
cliente vuelve a pagar cada mes y el webhook extiende 30 días. La renovación
automática "de verdad" (cobro recurrente sin acción del cliente) queda para
Fase B.

Tareas:
- [ ] Crear **preapproval** (suscripción recurrente) en MP con
      `external_reference` = `sub:{business_id}:{product}` (sin epoch, o con
      epoch de renovación) y amount = price_ars del producto.
- [ ] Webhook del topic `preapproval` / `authorized_payment`: al cobrarse cada
      mes, extender `business_product_access` +30 días (reusar
      `confirmSubscription` con la idempotencia actual).
- [ ] Manejo de estados: paused / cancelled por el cliente → acceso vence y
      entra grace 3 días → expired (cron ya existe, migración 027).
- [ ] UI: botón "Suscribirme" (preapproval) vs "Pagar este mes" (Checkout Pro)
      y estado de la suscripción en Configuración → Plan.
- [ ] Decidir si el reemplazo es total o convivencia (mientras tanto sigue
      vigente el pago manual).

---

Contexto E2E ya validado (dic 2026): seña por servicio, suscripción
Checkout Pro, webhook con atribución exacta + idempotencia, trial 14 días,
grace 3 días, recordatorio push 3 días antes, vencimientos, paywall,
rechazo de pago registrado sin efecto en el turno.

---

## Auditoría de seguridad pre-producción (15/12/2026)

Simulación de atacante **externo**: solo se usó lo público (repo, bundle
live, key publishable) — ningún dato ni credencial de esta PC. Sin
modificaciones: todos los probes fueron de lectura o rechazos verificados.

### Resultado general: ✅ APTO para producción (sin hallazgos críticos)

### 1. Secretos en el repo / código
- **Historial de git**: sin secretos reales. `service_role` y `APP_USR-`
  aparecen solo como referencias en código/docs (nombres de env vars,
  placeholders), nunca valores.
- `.env.example` viejo (borrado en `047b894`) quedó en el history con la
  key anon de un **proyecto anterior** (`hvafniqbmwwdcrlxymir`) — inocuo:
  es la key pública de otro proyecto, no del actual.
- El token de MP **nunca** se commiteó (el README de tests lo referencia
  desde un archivo externo).

### 2. Bundle live (agenda.neudiweb.com)
- Scan de `index-1x1mY6sg.js` (1 MB): sin tokens MP, sin `sb_secret`,
  sin JWT de service_role, sin secretos de webhook, sin passwords.
  Solo la publishable key (**pública por diseño**) y la URL del proyecto.

### 3. RLS / PostgREST (probes con key anon)
- Las 22 tablas tienen RLS activo; sin tablas huérfanas.
- Solo `businesses`, `business_exceptions` y `products` son legibles por
  anon (páginas públicas de reserva) — esperado.
- `clients`, `profiles` (ajenos), `appointments`: sin filas visibles.
- `mp_payments`, `mp_encryption_config`, `manual_payments`: 401 (privilegios
  revocados a anon/authenticated).
- Inyección: filtros PostgREST con payloads clásicos → rechazados/errores
  de columna; sin embedding cruzado a tablas prohibidas.

### 4. RPCs sensibles como anon (todas rechazadas ✅)
| RPC | Respuesta |
| --- | --- |
| `add_business_member_by_email` | NOT_AUTHENTICATED |
| `update_appointment_services` | NOT_AUTHENTICATED |
| `mark_deposit_paid_by_transfer` | FORBIDDEN (chequeo interno de rol) |
| `record_manual_payment` | FORBIDDEN (chequeo interno, antes de escribir) |
| `disconnect_business_mp` | FORBIDDEN |
| `get_appointment_payment_history` | "No sos miembro de este negocio" |

### 5. Edge functions
- Todas exigen `Authorization` → 401 sin header.
- `send-push`: además exige el secreto del webhook → 401.
- `mp-create-subscription`: valida sesión + rol OWNER (referencia correcta).
- `mp-create-preference`: acepta JWT anon **por diseño** (reserva pública);
  el monto se calcula server-side y valida el estado del turno
  (`invalid_status` sobre un turno ya pago). Impacto bajo.

### 6. Switch a producción de suscripciones (15/12/2026)
- Token de producción de la cuenta MP de la plataforma (user `143513240`)
  validado contra la API de MP y seteado como secret `MP_ACCESS_TOKEN`
  (Supabase project `ylpuhvwmtqjleyuaiglz`). El valor NO se escribe en el repo.
- Verificado: `mp-create-subscription` responde 401 sin auth (el secret está,
  antes devolvía 503 `mp_not_configured`).
- Efecto: las suscripciones a Neudi cobran plata REAL en la cuenta de
  plataforma. Los tokens de negocios (señas) siguen siendo independientes
  (DB cifrada, conectados por cada negocio desde el front).
- Pendiente: primera suscripción real de prueba cuando el dueño quiera.

### 7. Pendientes de seguridad (no bloquean)
- `mp-webhook` no valida `x-signature` (ver sección anterior) — hoy solo
  puede re-procesar pagos existentes, no forjar montos (viene de la API MP).
- Repo privado en GitHub: Actions deploya igual ✅; **Pages en repo privado
  requiere plan Pro** — alternativa: dejar el repo público (no hay secretos)
  o usar otro hosting para el front.