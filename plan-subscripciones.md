# Plan: Sección "Subscripciones" (planes y suscriptores de clientes finales)

> Estado: **EN PROGRESO** — ir tildando cada paso al completarlo. Este archivo es la
> fuente de verdad del progreso; si la conversación se compacta, retomar desde el
> primer `- [ ]` sin tildar.
> Fecha de inicio: 2026-12-26. Predecesores: `plan-pagos.md`, `cobros.md`, `mp-pendientes.md`.

## Decisiones confirmadas con el usuario (2026-12-26)

1. **Datos**: tablas nuevas (`subscription_plans`, `customer_subscriptions`,
   `subscription_payments`) — NO se toca la tabla `services` (riesgo cero para reservas).
   En la página Servicios aparece una tarjeta "Planes de suscripción (N)" que enlaza a
   la pestaña nueva (misma UX, datos separados).
2. **Botón WSP por suscriptor**: acceso directo `wa.me` con el teléfono del cliente ya
   puesto y mensaje pre-cargado ("tu plan vence el {fecha}…"). Plantilla nueva
   `subscription_expiring` editable en Configuración → Mensajes de WhatsApp
   (clave nueva en `WSP_TEMPLATE_DEFS`, sin migración). Sin campo "capo".
3. **Cobro híbrido**: manual (efectivo/transferencia, pago inicial a Economía al
   instante) + MP automático (preapproval: link/QR, debita solo cada período,
   webhook renueva).
4. **Alcance**: solo dashboard. Página pública = fase 3 opcional.
5. **Colores de estado**: 🟢 al día (restan 2+ períodos) · 🟡 último mes/semana (resta
   exactamente 1) · 🔴 vencida (`period_end < hoy`) · gris pausada/cancelada.
6. UI: hereda el mundo `ed-*` existente (ed-card, ed-switch, ed-badge, Modal
   bottom-sheet, FloatingSearchBar, HelpButton). Ruta `/subscriptions`, ítem de
   sidebar en grupo secundario, permisos por sección (patrón 042).

---

## FASE 0 — Base de datos (migración 051)

- [x] 0.1 Inspección read-only del schema live. Proyecto activo: `ylpuhvwmtqjleyuaiglz`
      ("neudiweb"; el viejo `xqywzrdxqxawrpkwfpgw` fue removido). RPCs de economía
      copiados como base de las reescrituras.
- [x] 0.2 Escribir `supabase/migrations/051_subscripciones_clientes.sql`:
      - `subscription_plans`: id, business_id FK, name, description, price numeric(12,2)
        CHECK >=0, period_type ('week'|'month'), sessions_included int NULL,
        mp_enabled boolean default false, mp_preapproval_plan_id text,
        is_active boolean default true, is_deleted boolean default false,
        created_at, updated_at. UNIQUE no necesita.
      - `customer_subscriptions`: id, business_id FK, plan_id FK (ON DELETE RESTRICT),
        customer_id FK NULL + snapshot customer_name/customer_phone/customer_email,
        status ('active'|'paused'|'expired'|'cancelled') default 'active',
        start_date date, period_end date, total_periods int NULL (NULL=∞),
        periods_renewed int default 0, payment_method ('mp'|'cash'|'transfer'),
        mp_preapproval_id text, notes text, created_by uuid FK profiles, created_at,
        updated_at. CHECK period_end >= start_date. Índices business_id y period_end.
      - `subscription_payments`: id, business_id FK, subscription_id FK CASCADE,
        amount numeric(12,2), method ('cash'|'transfer'|'mp'), cycle_start date,
        cycle_end date, collected_by uuid FK profiles NULL, note, created_at.
      - `mp_payments`: extender check `kind` agregando 'membership'.
      - RLS: members SELECT (is_business_member); OWNER/ADMIN INSERT/UPDATE
        (has_business_role ARRAY['OWNER','ADMIN']); subscription_payments igual.
        Revocar de anon. Trigger updated_at (update_updated_at) donde aplique.
      - RPCs (security definer, search_path public):
        - `create_customer_subscription(p_business_id, p_plan_id, p_customer_id NULL,
          p_customer_name, p_customer_phone, p_customer_email, p_start_date,
          p_total_periods NULL, p_payment_method, p_notes)` → valida membresía
          OWNER/ADMIN + plan del negocio; calcula period_end = start + N períodos
          (o ∞ → period_end = start + 1 período y se renueva); inserta plan+sub y el
          pago inicial si method != 'mp' (fila en subscription_payments).
        - `renew_customer_subscription(p_subscription_id, p_periods, p_method,
          p_collected_by, p_note)` → period_end = greatest(period_end, hoy) + N
          períodos; periods_renewed += N; status 'active'; inserta payment.
        - `record_subscription_payment(...)` — mismo camino que renew para pagos
          manuales (renueva N=1 por defecto).
        - `cancel_customer_subscription(p_subscription_id, p_status)` → paused/expired/cancelled.
        - `update_customer_subscription(p_id, campos editables)` → nombre/tel/email,
          fechas, notas, método, status, total_periods.
        - `get_subscriptions_overview(p_business_id)` → json: planes (con contador de
          activos), suscripciones con estado COMPUTED por color
          ('green'|'amber'|'red'|'grey') + days_left + periods_left, y totales
          (activas, vencen_en_7_dias, vencidas, ingresos_mes).
      - Extender economía:
        - `get_business_revenue` y `get_business_revenue_report`: agregar suma de
          subscription_payments (y mp_payments kind='membership' approved) como
          `subscriptions_revenue` (no romper contrato existente: campo nuevo).
        - `get_business_cash_close(p_day)`: agregar categoría `subscriptions`
          (total + count de subscription_payments del día + mp membership approved).
- [x] 0.3 Aplicada como 3 partes vía apply_migration (tablas / RPCs / economía) y
      verificada: 3 tablas existen, `mp_payments_kind_check` incluye 'membership',
      `subscription_add_periods` OK (2 meses → 2027-02-26; 3 semanas → 2027-01-16),
      4 RPCs presentes.
- [x] 0.4 Prueba funcional end-to-end vía UI (neudiweb test, 26/12/2026): crear
      plan "Gym mensual TEST" ($12.000/mensual, 4 sesiones) → crear sub
      "Cliente Prueba Sub" (efectivo, 2 períodos) → badge verde "Al día", vence
      26/02/2027, ingresos mes $12.000 → "Marcar paga" → $24.000, vence
      26/03/2027, badge ámbar "Último mes" → WSP wa.me 549 con plantilla →
      cancelar → gris "Cancelada" → editar → reactiva. Todo OK.

## FASE 1 — Front: pestaña Subscripciones (flujo manual, sin MP)

- [x] 1.1 `src/lib/permissions.ts`: agregar `subscriptions` a MANAGEABLE_SECTIONS.
- [x] 1.2 `src/components/layout/DashboardLayout.tsx`: ítem "Subscripciones" (ícono
      recurrente) en grupo secundario (team/economy), ruta `/subscriptions`.
- [x] 1.3 `src/App.tsx`: ruta `/subscriptions` → `SubscriptionsPage` (ProtectedDashboard).
- [x] 1.4 `src/services/subscriptionClientsService.ts` (nuevo; NO tocar el existente
      subscriptionService.ts que es el SaaS de Neudi): tipos + llamadas a los RPCs +
      carga de planes/suscripciones/overview + helpers de período
      (addPeriods(date, n, periodType), computeStatus → color).
- [x] 1.5 `src/pages/dashboard/SubscriptionsPage.tsx`: página completa:
      - Header + HelpButton (modal de ayuda con HelpItem/HelpShot como las otras).
      - 4 cards de resumen (Activas / Vencen en 7 días / Vencidas / Ingresos del mes).
      - Tabs "Planes" | "Suscriptores" (role=tablist como Economía).
      - Tab Planes: grid/list toggle (localStorage), búsqueda, cards con nombre,
        precio+chip período, sesiones incluidas, toggle activo inline (ed-switch),
        chip "MP" si mp_enabled, contador de suscriptores, editar/eliminar
        (ConfirmDialog). Empty state con CTA "Crear primer plan".
      - Tab Suscriptores: filtros por estado (todas/activas/próximas/vencidas) +
        búsqueda; filas con avatar+nombre, plan, inicio, vence, badge de color,
        días restantes; acciones: WSP (wa.me 549 + plantilla), "Marcar paga"
        (modal pequeño: método + monto → RPC renew), editar, cancelar/pausar.
      - Modal "Nuevo plan" y modal "Nueva suscripción" (patrón Modal ui +
        useModalBackGesture + ed-input/ed-cta; validaciones; Toast success).
      - Permisos: access.canSee('subscriptions') → NoAccess; canEdit oculta controles
        (banner modo solo lectura como Servicios).
- [x] 1.6 Plantilla WSP: agregar `subscription_expiring` a WSP_TEMPLATE_DEFS
      (vars {nombre} {servicio} {fecha} {negocio}) + aparece sola en WspSettings.
- [x] 1.7 Economía: mostrar categoría "Suscripciones" en Contabilidad (línea por día
      con subscriptions_revenue) y en Cierre de caja (categoría subscriptions).
      Ajustar economyService.ts (tipos) + DashboardEconomy.tsx (render).
- [x] 1.8 Tarjeta "Planes de suscripción (N)" en DashboardServices.tsx que enlaza a
      /subscriptions (contador de planes del negocio).
- [x] 1.9 Verificación: `npm run build` (exit 0) + lint (solo warnings del patrón
      existente) + prueba manual en dev server (ver 0.4): plan, sub, colores,
      WSP, economía (contabilidad día a día "suscripciones $24.000" + cierre
      categoría "Suscripciones 2 turnos $24.000") + tarjeta en Servicios.

## FASE 2 — Mercado Pago automático (preapproval)

- [x] 2.1 Edge function `mp-create-membership` (verify_jwt normal): valida sesión +
      rol OWNER/ADMIN + businesses.mp_enabled + token del negocio
      (get_business_mp_token); crea preapproval por SUSCRIPCIÓN (no por plan —
      decisión de diseño: monto/periódico del plan, external_reference
      `mem:{subscription_id}`, notification_url con ?biz= como las señas,
      back_url a /subscriptions); guarda mp_preapproval_id en
      customer_subscriptions y setea payment_method='mp'; devuelve
      { init_point, amount }.
- [x] 2.2 Webhook: `mp-webhook` extendido — topic `subscription_preapproval` se
      ignora (el link se creó síncrono); `subscription_authorized_payment` con
      extRef `mem:` → confirmMembership: re-consulta GET /v1/payments/:id como
      fuente de verdad, monto = precio del plan (tolerancia ±1/95%), renueva
      period_end desde greatest(period_end, hoy) vía subscription_add_periods,
      status='active', periods_renewed+1; mp_payments kind 'membership' (Economía
      lo suma desde ahí; NO se inserta fila en subscription_payments).
      Idempotencia por mp_payment_id (alreadyApproved); siempre 200.
- [x] 2.3 UI: botón "Activar cobro automático" por suscriptor (sin
      mp_preapproval_id) → modal QR (qrcode.react, patrón señas) + link +
      "Copiar link"; chip "Auto MP" en suscriptores mp (sin Marcar paga manual).
- [~] 2.4 Desplegar edge functions (mp-create-membership + mp-webhook con
      --no-verify-jwt → "Deployed Functions" ✅). Probado vía UI: botón
      "Activar cobro automático" generó el preapproval y el modal QR/link con
      monto del plan ✅. **Falta**: autorizar con tarjeta test (mp-pendientes.md)
      para verificar el ciclo completo del webhook.

## FASE 3 — Extras (opcional, futuro)

- [x] 3.1 Aviso "vence HOY" (alcance ajustado por el usuario: solo vence hoy,
      campanita = push web a dueño + empleados). Migración 052 aplicada:
      cron `neudi-subscriptions-expiry` diario 11:00 UTC (08:00 BA) →
      dispatch_subscription_expiry_notifications() agrupa por negocio y llama
      send-push tipo `subscriptions_expiring` (título "🔔 N suscripciones vencen
      hoy" + nombres, tap → /subscriptions). Idempotencia por día via
      subscription_expiry_log(business_id, day). send-push desplegada ✅.
- [ ] 3.2 Stats: MRR, churn, gráfico (Economía → Estadísticas). (opcional)
- [ ] 3.3 Página pública: sección "Suscripciones" en /:slug con link de suscripción. (opcional)

## REDESIGN UX (pedido 26/12, post Fase 2)

- [x] R.1 Menú: "Subscripciones" pasa al grupo PRINCIPAL, debajo de Agenda
      (MAIN_TAB_IDS incluye 'subscriptions').
- [x] R.2 La gestión de planes vive en Servicios: segmentado de 2 botones
      "Servicios | Suscripciones" (persistido en localStorage
      `services-catalog-tab`). Nuevo componente
      `src/components/dashboard/SubscriptionPlansPanel.tsx` (CRUD de planes
      extraído de SubscriptionsPage). Se quitó la tarjeta de acceso directo.
- [x] R.3 SubscriptionsPage reinventada (referencias: madegooddesigns/frontkit
      — lista agrupada con filtros; GymFlow — renewal watch; screensdesign —
      estado en lenguaje plano; anti-slop frontend-design — nada de grilla de
      tarjetas idénticas): lista de filas en UN panel con barra de color de
      estado lateral, agrupada por plan con header "N activos · mensual/
      semanal"; vencimiento grande + "vence en X días" con color por urgencia;
      cards de resumen clicables (filtran por estado); filtro de período
      "Todos | Mensuales | Semanales" (responde de un golpe cuánta gente es
      mensual); botón MP ahora es ícono (QR modal igual).
- [x] R.4 Verificado en browser: menú ordenado, panel de planes en Servicios
      (crear/editar/toggle/eliminar), filtro Mensuales muestra el grupo,
      Semanales vacío correcto, build exit 0, sin errores de consola nuevos.

- [x] R.5 VISTAS reales (pedido 26/12: "quiero vistas, no filtros") — selector
      de 4 botones persistido en `subscriptions-view`, inspirado en GymMaster
      (calendario de vencimientos), kanban de estado y "subscribers per plan"
      (frontkit/better-design):
      · **Lista** — la agrupada por plan con barra de estado (R.3).
      · **Calendario** — grilla mensual con puntos de color por vencimiento,
        hoy ringeado, click en día → quién vence + panel "Próximos vencimientos"
        (renewal watch, top 6).
      · **Tablero** — columnas Vencidas / Vence en 7 días / Al día / Inactivas
        con contador y cards por suscriptor.
      · **Planes** — card por plan: contador grande de activos, próximo
        vencimiento y avatares de miembros.
      Mensuales/Semanales sigue siendo filtro (aplica a todas las vistas).
      Build exit 0; las 4 vistas verificadas en browser.

- [x] R.6 Pulido post-carga (pedido 26/12): lista restructurada (vencimiento
      pasa a la línea de meta, nada de columnas truncadas), puntos del
      calendario agrandados. RPC `create_customer_subscription` actualizada
      (migración sub_crea_cliente_en_customers): cliente nuevo se inserta
      también en `customers` → aparece en Clientes y en el dropdown.
      Sembradas 40 suscripciones de prueba (3 planes: Gym mensual TEST,
      Estética — semanal, Premium mensual) con fechas/estados aleatorios.
      Verificado en browser: cliente nuevo visible en Clientes; 28 activos,
      9 vencidas, 2 por vencer.

## TESTS

- [x] T.1 vitest: helpers puros de subscriptionClientsService (formatISODate /
      periodWord / STATUS_COLORS) en src/services/__tests__ — 7 tests OK. La
      aritmética de períodos y el color se verificaron en la DB (0.4).
- [~] T.2 E2E del flujo manual: recorrido completo hecho a mano en el browser
      (26/12/2026, ver 0.4/1.9). Falta automatizarlo con Playwright si se quiere
      en CI (specs en tests/ ya existen como patrón).

## NOTAS DE IMPLEMENTACIÓN

- El "subscriptionService.ts" existente es del SaaS Neudi — el nuevo servicio se llama
  `subscriptionClientsService.ts` para no confundir.
- Edición de suscripción = UPDATE real (no hay snapshots colgados como en services).
- El monto de MP lo decide SIEMPRE el server (price del plan), nunca el cliente.
- economía: no romper contratos RPC existentes; solo campos/líneas nuevas.
- Commits/push solo con aprobación explícita del usuario.