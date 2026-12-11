# Suite de regresión — Pagos Mercado Pago (E2E)

Battery completa de pruebas E2E del flujo de cobros con Mercado Pago de Neudi.
Última corrida completa: **2026-12-11** con credenciales **TEST** (todo verde,
menos el escenario "pendiente CONT", bloqueado por el sandbox — ver §8).

## Dónde están las credenciales (NUNCA commitear)

| Cosa | Dónde |
|---|---|
| Access Token TEST del vendedor + usuarios test de MP (buyer/seller) + tarjetas de test | `C:\Users\USER\Desktop\mercadopago-test.md` (fuera del repo, a propósito) |
| Login del owner de la app | `nneejjii1996@gmail.com` / `123123` (cuenta demo, ya está en el repo/READMEs) |

IDs fijos del proyecto Supabase usados en las pruebas:

- Project ref: `xqywzrdxqxawrpkwfpgw`
- Negocio **Neudiweb**: `869211d7-88fb-4bf2-bedf-4f3d391b358b` (MP conectado con token TEST)
- Negocio **spa-cio**: `8ab06363-9730-4f8c-85f2-3f77900bea80` (mp_enabled=false, revertido)
- Turnos de test (Neudiweb):
  - `33a75e72-f446-470a-a5ac-9d7fffca893c` — seña OK (pagado → reembolsado, sigue CONFIRMED)
  - `2f105c15-dd1c-4de2-b173-89401f8ca945` — total OK (rechazado primero, después aprobado)
  - `bfa69b2e-…` — escenario `already_paid`
  - `0970f53d-…` — escenario `hold_expired`
  - spa-cio: `532d61e2-…`
- Cliente de test: "TEST E2E MP" `41f56d55-…`
- Servicio de test (Neudiweb): "Yoga y meditación" `47b57b01-…` ($28.000, seña 10% obligatoria)

## Cómo correr cada prueba

Las credenciales y el token se leen de `mercadopago-test.md` (rutas locales).
En PowerShell: `$tok = (Get-Content "$env:USERPROFILE\Desktop\mercadopago-test.md" | Select-String 'APP_USR-').Matches...` — o simplemente abrir el archivo y copiar el token.

> En cada bloque se usa `$tok` = Access Token (TEST o live, según la corrida).

---

## 1. Matriz de errores de `mp-create-preference` (12 casos)

Call (siempre con JWT de un usuario miembro del negocio):

```powershell
$key = "sb_publishable_XZkjj4RQ5_lkKVlJZS9SYg_UCtp_TIT"
$base = "https://xqywzrdxqxawrpkwfpgw.supabase.co"
$login = Invoke-RestMethod -Method Post -Uri "$base/auth/v1/token?grant_type=password" `
  -Headers @{ apikey = $key } `
  -ContentType "application/json" `
  -Body (@{ email = "nneejjii1996@gmail.com"; password = "123123" } | ConvertTo-Json)
$h = @{ Authorization = "Bearer $($login.access_token)"; apikey = $key }

# cuerpo base (ajustar appointment_id por escenario)
$body = @{ appointment_id = "<id>"; scope = "deposit" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$base/functions/v1/mp-create-preference" -Headers $h -ContentType "application/json" -Body $body
```

Casos y resultado esperado (todos **verificados 2026-12-11**):

| # | Escenario | Esperado |
|---|---|---|
| 1 | JSON inválido | 400 `invalid_json` |
| 2 | Sin `appointment_id` | 400 `missing_appointment_id` |
| 3 | `scope` inválido (ej. `todo`) | 400 `invalid_scope` |
| 4 | Turno inexistente | 404 `not_found` |
| 5 | Turno sin seña configurada (`scope=deposit`, servicios sin deposit) | 400 `no_deposit` |
| 6 | Turno en estado que no permite cobro (ej. CANCELLED) | 400 `invalid_status` |
| 7 | Turno ya pagado (seña o total) | 409 `already_paid` |
| 8 | Hold vencido (seña REQUIRES_DEPOSIT con hold expirado) | 410 `hold_expired` |
| 9 | Negocio con `mp_enabled=false` | 400 `mp_disabled` |
| 10 | Negocio sin conexión MP (`business_mp_configs` inexistente) | 400 `mp_not_connected` |
| 11 | Seña OK (turno requiere seña, hold vigente) | 200 + `init_point`, monto = seña exacta |
| 12 | Total/resto OK | 200 + `init_point`, monto correcto |

## 2. Matemática de cobro (modelo v6 "precio real")

Reglas de negocio (verificadas en `mp-create-preference/index.ts`):

- **No existe recargo de comisión.** El precio del servicio ES el precio real
  que paga el cliente. La comisión de MP la descuenta MP sola de lo que recibe
  el negocio; Neudi nunca la suma al cobro. El dueño proyecta impuestos y
  comisiones con la calculadora de precios (pestaña Servicios) y ajusta el
  precio él mismo.
- Los montos se toman **exactos** del snapshot del turno
  (`deposit_percent_snapshot` = `{ service_id, percent, amount }`, ya sin la
  clave `charge_fee` desde la migración 031) y de `appointment_services.price`.
- La **suscripción** a Neudi tampoco lleva recargo (precio fijo del producto,
  hoy $29.273 ARS).
- Ejemplo real: servicio $28.000, seña 10% = $2.800 →
  - Pagar seña: **$2.800** (exacta)
  - Pagar total (seña impaga): $2.800 + $25.200 = **$28.000**
  - Pagar resto (seña ya paga): **$25.200**

> Los turnos creados ANTES del modelo v6 pueden tener `charge_fee: true` en el
> snapshot viejo: los lectores lo toleran e ignoran (el monto esperado se
> calcula igual con los importes exactos).

Cómo verificar: llamar `mp-create-preference` y revisar el `transaction_amount`
de la preferencia devuelta / el monto que muestra el checkout. Debe coincidir
con el importe EXACTO del snapshot (sin ningún recargo).

## 3. Pago de seña (checkout real)

1. Login browser como **buyer** de MP test (`TESTUSER…` buyer, ver md local).
   **Nunca pagar como seller** (`TESTUSER4393281024191932342`).
2. Dashboard owner → abrir el turno de seña → "Cobrar seña" → copy del `init_point`.
3. Abrir init_point, elegir tarjeta de crédito test (Visa `4509 9535 6623 3704`,
   exp 11/30, holder **APRO** anything, CVV 1234 en iframe `#iframe-sf-securityCode`).
4. Esperar `congrats/approved`. Anotar el **# de operación** (payment id).
5. Simular webhook (los webhooks TEST de MP no llegan solos de forma confiable):

```powershell
$biz = "869211d7-88fb-4bf2-bedf-4f3d391b358b"
$body = @{ type = "payment"; data = @{ id = <PAYMENT_ID> } } | ConvertTo-Json -Depth 5
Invoke-WebRequest -Method Post -Uri "https://xqywzrdxqxawrpkwfpgw.supabase.co/functions/v1/mp-webhook?biz=$biz" `
  -ContentType "application/json" -Body $body -UseBasicParsing
```

6. Verificar en DB:
   - turno → `status=CONFIRMED`, `payment_status=paid`, `deposit_channel=mp`, `deposit_paid_at` populated
   - `mp_payments` → fila `kind=deposit`, `status=approved`, `mp_payment_id` = id
7. **Idempotencia**: reenviar el mismo webhook → debe responder 200 **sin duplicar** filas ni reextender nada.

## 4. Pago de total / resto (checkout real)

Igual que §3 pero "Cobrar total" / "Cobrar resto". Verificar:
- turno → CONFIRMED + paid (o resto → sigue CONFIRMED, pago registrado)
- `mp_payments` → `kind=total`, approved.

## 5. Tarjeta rechazada

- Con tarjeta guardada de débito MC `5287 3383 1025 3304` (holder OTHE en los
  pagos de test → rechazada) pagar cualquier preferencia.
- El checkout muestra "Tu tarjeta rechazó el pago" + operación.
- Simular webhook igual que §3.
- Verificar: `mp_payments` → `status=rejected`; el turno **NO** se confirma
  (`payment_status` queda como estaba).

## 6. Reembolso

Los refunds de pagos de test van por `api.mercadolibre.com/collections` (NO
`/v1/payments`, que da 404; `api.mercadopago.com` rechaza tokens test con 401):

```powershell
$key = [guid]::NewGuid().ToString()
curl.exe -s -X POST "https://api.mercadolibre.com/collections/<PAYMENT_ID>/refunds" `
  -H "Authorization: Bearer $tok" -H "X-Idempotency-Key: $key"
# → 201 con id de refund
```

Luego simular el webhook del pago (pasa a `refunded`) y verificar:
- `mp_payments` → `status=refunded`
- el turno **NO se revierte** (queda CONFIRMED/paid) — comportamiento esperado.

> Para consultar el estado de pagos test: `GET https://api.mercadolibre.com/collections/search?official_payment_id=<id>`
> (el `/v1/payments/{id}` directo da 404). Para buscar por preferencia:
> `collections/search?preference_id=<pref_id>` (devuelve TODAS las preferencias
> de la cuenta, no filtrar; buscar el pref_id en los resultados… en realidad el
> filtro `preference_id` sí trae el set de la pref; confirmar en la corrida).

## 7. Suscripción a Neudi (pago de la app, por negocio)

- Se crea con el **secret de plataforma** `MP_ACCESS_TOKEN` (el dueño no
  necesita MP conectado):

```powershell
$body = @{ business_id = $biz; product_code = "agenda" } | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "$base/functions/v1/mp-create-subscription" -Headers $h -ContentType "application/json" -Body $body
```

- ext_reference = `sub:{business_id}:{product}:{epoch}` → la extensión de
  acceso se aplica **solo a ese negocio** (verificado: Neudiweb +30 días, spa-cio
  intacto). El `business_id` viaja en la propia ext_ref, no hace falta `?biz=`
  en el webhook.
- Verificar webhook (SIN `?biz=`):
  - `business_product_access` del negocio → `valid_until` +30 días (nunca acorta,
    `greatest(now, current)`).
  - `mp_payments` → `kind=subscription`, approved.
  - Reenvío → idempotente.

## 8. Escenario pendiente (in_process) — NO testeado

El formulario de **tarjeta nueva** del checkout no envía en el sandbox de
automatización (`requestStorageAccessFor: Permission denied` en los iframes de
`secure-fields.mercadopago.com`; el botón "Continuar" no dispara ningún request).
**No es bug de Neudi.** Para cubrirlo en una corrida futura: hacer a mano con
holder `CONT` (tarjeta nueva, resultado pendiente) y verificar que el webhook
`in_process` NO confirma el turno y que un segundo webhook `approved` sí lo
confirma después.

## 9. Connection MP por UI (nunca por SQL)

- Owner → Configuración → Pagos → pegar token → Conectar.
- Verificar: `business_mp_configs` (token cifrado, `status=connected`) y RPC
  `get_business_mp_status(p_business_id)` → `{connected: true}`.
- La UI del modal de agenda muestra "Comprobando Mercado Pago…" mientras resuelve;
  el aviso rojo "sin Mercado Pago" solo si realmente no hay conexión (fix f683ad2).

## 10. Switch a PRODUCCIÓN

1. Actualizar el secret de Supabase `MP_ACCESS_TOKEN` con el token **live**.
2. Por cada negocio: owner → Configuración → Pagos → pegar token live → Conectar.
3. Smoke test en live: crear preferencia real, verificar que el webhook **llega
   solo** (en live sí disparan), pagar una seña chica con tarjeta real si se quiere.
4. Los datos de test (turnos/pagos) viven en el proyecto real — no borrar sin OK explícito.

## Notas de quirks (aprendidos 2026-12-11)

- Webhooks TEST de MP: no llegan de forma confiable → siempre simular con POST manual (la función re-consulta MP como fuente de verdad, así que simular es seguro).
- Pagos de usuarios test (`TESTUSER…`): `GET /v1/payments/{id}` → 404. Usar `collections/search?official_payment_id=`.
- Refunds: solo `api.mercadolibre.com/collections/{id}/refunds` + header `X-Idempotency-Key`.
- `api.mercadopago.com` rechaza tokens TEST con 401 "Unauthorized use of live credentials" — usar siempre `api.mercadolibre.com` en TEST.
- Checkout automatizado: los ítems de la lista de medios de pago se clickean con `li:has-text("…")`; el CVV vive en iframe cross-origin `#iframe-sf-securityCode` (`input#securityCode`).
- El back_url de la suscripción redirige al dashboard de Neudi; el pago igual queda registrado (buscar por `preference_id`, no por ext_ref incompleta).