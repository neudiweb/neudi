# Pendientes Mercado Pago (post-E2E test)

Pendientes acordados después del E2E con pagos de prueba (spa-cio y Neudiweb, dic 2026).
Estos ítems NO bloquean el paso a producción, pero conviene resolverlos antes o apenas se pase a live.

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
grace 3 días, recordatorio push 3 días antes, vencimientos, paywall.