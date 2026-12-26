# PLAN — Rediseño total Subscripciones (26/12/2026)

Pedido del usuario: rehacer la página desde 0 con otra UI/UX. Se quitan los
4 carteles de resumen, el calendario (roto/confuso: click sin efecto, bloque
rosa feo) y el tablero (lista interminable sin buscador). Todo en una sola
vista de tabla, estilo consola de miembros.

Skills instalados desde skills.sh (4): `web-design-guidelines` (vercel-labs,
1M installs), `design` + `design-system` (ui-ux-pro-max), `build-design`
(jakubkrehel). Referencias web: stealthis.dev gym-admin-members (búsqueda +
chips de estado + tabla ordenable + drawer), brush carry Memberships (fila
con dot de estado + fecha de renovación, chips con conteo), GymFlow (renewal
queue por vencimiento más próximo), Repflow (MRR + vencen en 14 días).

## TAREAS

- [x] N.1 Una sola vista (muere el selector Lista/Calendario/Tablero/Planes
      y su localStorage `subscriptions-view`).
- [x] N.2 Fuera los 4 carteles de resumen. Los conteos viven en los chips de
      filtro (Todos / Activos / Por vencer / Vencidas / Inactivas + Mensuales
      / Semanales), estilo brush carry: chip con número adentro.
- [x] N.3 Tabla de suscriptores (patrón stealthis): columnas Cliente
      (avatar iniciales + nombre + tel), Plan (+badge mensual/semanal),
      Estado (pill con dot), Vence (fecha + "en X días" coloreado), Acciones
      (WSP, Marcar paga, MP, Editar, Cancelar). Orden por defecto: vence
      primero (más urgente arriba); toggle de orden vencimiento/nombre.
- [x] N.4 Buscador siempre visible filtra por nombre, teléfono y plan.
- [x] N.5 Scroll horizontal del panel en mobile (min-width tabla), chips
      wrappable, CTA "Nueva suscripción" en el header.
- [x] N.6 Modales existentes se conservan (crear, marcar paga, editar,
      QR MP, cancelar, ayuda) — solo cambia cómo se llega a ellos.
- [x] N.7 Build exit 0 + prueba en browser con los 41 registros sembrados:
      chips filtran, orden funciona, search funciona, acciones abren modales.
- [x] N.8 Responsive hasta 450px: en <768px la tabla se reemplaza por filas
      apiladas (avatar + nombre/plan + pill de estado + vencimiento + acciones
      en fila propia). Verificado a 450px de ancho en browser.

## FUERA (decisión)
- Calendario mensual (bug click + estética).
- Tablero kanban (sin buscador, lista interminable).
- Vista Planes como layout alternativo → su idea ("cuánta gente por plan")
  queda como columna/contador dentro de los chips y el orden; la gestión de
  planes vive en Servicios → Suscripciones (R.2, no se toca).
