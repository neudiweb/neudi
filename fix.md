# Agenda — limpieza y renombrado (era AgendaPrueba → Agenda)

> Documento vivo: se agrega en cada etapa. Fecha de inicio: 28/11/2026.
> Rol: diagnóstico + corrección + renombrado. Sin cambios en la lógica de negocio de fuera de la sección.

## Contexto

La app tenía la sección `/dashboard/agenda-prueba` (4 variantes de diseño A/B/C/D, CSS propio `agenda-prueba.css`, storage key `agenda-prueba-variant`). El objetivo: dejarla en buen estado, **eliminar la vieja sección Agenda** (DashboardAgenda + componentes), y renombrar AgendaPrueba → Agenda.

Reglas cumplidas:
- No se tocaron `.ed-*` / estilos globales ni otras secciones (salvedad mínima: `DashboardLayout` y `App.tsx` solo para el renombrado, `dashboard.css` solo un comentario).
- La paleta `.ap-*` y la variante se mantienen (reinvención mínima); la key de storage migra a `agenda-variant` con fallback de la vieja.
- No se commitea/pushea nada salvo el push final autorizado.
- Archivos basura sin rastrear (`nul`, `snap*.txt`, `scripts/fill-*.js`, `test-results/`, `verify-hours.*`, `test_login.py`) se conservan intactos.

## Estado final (28/11/2026)

### 1. Calendario (variante B) se estiraba — HECHO ✅
- **Causa**: en `variantB.tsx` el layout usa `lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]`; los items de grid heredan `align-items: stretch`, así el `<aside>` (calendario) tomaba la altura de la columna derecha (lista de turnos) → el calendario se alargaba.
- **Fix**: `alignSelf: 'start'` + `position: 'sticky'` + `top: '1.25rem'` en el `<aside>`. Verificado en navegador: el aside queda al tope y la lista sigue siendo scrolleable.

### 2. Feriados próximos (todas las vistas) — HECHO ✅
- Era: `HolidaysNotice` (3 próx.) solo en `DashboardHours`; el viejo `MonthlyCalendar` mostraba `slice(0,2)` en su pie.
- **Fix**: nuevo componente `HolidaysStrip` (máx. 2 próximos, chips con fecha + nombre, kicker "Feriados próximos"), colocado en la página compartida entre la navegación de fecha y la variante (visible en A, B, C y D, todos los contextos/estados). Usa `useUpcomingHoliday()` (sin tocar `holidayService`).

### 3. Colores de turnos (SOLO opinión — sin cambios de código)
- Estado actual: pastilla/borde = colores semánticos **pero conpendientes del acento de tema** (`--color-accent-500`). Con pastel, "confirmado/completado" se ve rosa; con armonioso, verde.
- **Opinión (para debatir)**: separar identidad de marca (acento del tema) de semántica de estado. Proposición:
  - Completado → verde semántico (`--color-success-*`).
  - Pendiente / requiere depósito → ámbar (`--color-warning-*`).
  - Confirmado → acento del tema (chrome) o azul semántico; la distinción confirmado/completado quedaría semántica.
  - Expirado / cancelado → gris (`--ap-muted`).
  - No asistió / rechazado → rojo (`--color-danger-*`).
- Lo que NO debería cambiar: el CTA "Agregar turno", el fondo de Hoy, el sello de selección, la hora/now-line → chrome, pueden seguir usando `--color-accent-*`.

### 4. Día seleccionado / hoy más marcados — HECHO ✅
- **Vertical (D)**: hoy header = 13% acento + name/num en accent-600; selección = 18% + underline inset 2px + name/num accent-600; ambos = 24%. Celdas: hoy 7%, selección 11%, ambos 14%.
- **Horizontal (D)**: row = today 10% / selected 12% / ambos 16%; daylabel selected = 18% + inset -2px borde + name/num accent-600; ambos = 26%; today sigue con `--ap-accent-tint` + borde izquierdo inset.
- Verificado en navegador en pastel y armonioso (claro y oscuro).

### 5. Hora posición (now-line) — HECHO ✅
- Medición real: lineTop 311.13px para 05:59 — `(359/60)*52 = 311.13` ✓ **matemágica correcta** (vertical). Corner clock vertical está ~9px por arriba del centro del header; horizontal ~8px — no es un defecto real (el bloque clock+label queda centrado). Gutter "HH:00" (3px bajo el borde del row) es convención deliberada.
- **Bug real**: en la grilla horizontal el `now-bubble` y el dot estaban anclados al top del body (`top: 6px`/`top: -5px`) y al auto-scrollear la grilla se alejaban de la now-line → la hora desaparecía.
- **Fix**: se eliminó el bubble y el dot de la grilla horizontal (el corner clock "AHORA" es sticky con el header y sigue siendo la referencia de hora en vivo; la now-line rosa se mantiene). Se quitó la regla `.ap-now-dot-v` y el `data-flip` de la grilla horizontal. La grilla vertical conserva su bubble y su dot.

### 6. Renombrado + limpieza — HECHO ✅
- **Borrados**: `DashboardAgenda.tsx`; `components/dashboard/{MonthlyCalendar,WeeklyView,HorizontalView,AgendaSummary,AgendaFilters,AppointmentDrawer}.tsx` (viejo drawer). KEEP: `HolidaysNotice.tsx` (lo usa DashboardHours) + `useUpcomingHoliday` + `holidayService`.
- **Movido**: `src/pages/dashboard/agenda-prueba/` → `src/pages/dashboard/agenda/`; `AgendaPruebaPage.tsx` → `AgendaPage.tsx`; `src/agenda-prueba.css` → `src/agenda.css` (1 import en la página).
- **Rutas** (`App.tsx`): `/dashboard/agenda` → nueva `AgendaPage` (ProtectedDashboard); `/dashboard/agenda-prueba` → redirect `<Navigate to="/dashboard/agenda" replace />` (bookmarks).
- **Storage**: key `agenda-prueba-variant` → `agenda-variant`; primera lectura migra la vieja (lee fallback, escribe la nueva, borra la vieja).
- **Kicker/shell**: "AgendaPrueba" → "Agenda", aria-label del shell → "Agenda".
- **Sidebar** (`DashboardLayout.tsx`): tab "Agenda Prueba" eliminado; tab "Agenda" (`/dashboard/agenda`) activo vía `currentTab="agenda"`.
- Mantenidas: variantes A/B/C/D, toggle vertical/horizontal en D, `.ap-*` paleta y storage de variante, filtro/past/status/search, drawer, modales, toast/errores.

### 7. Turnos de prueba
- **No se crearon**: el fix 1 se verificó visualmente (aside al tope, lista scrolleable) sin necesidad de datos de prueba. No se toca la base/producción.

## Verificación visual

- Pastel claro: variantes A/B/C/D, grilla vertical/horizontal, drawer (abrir/cerrar), mobile 390px — ✅
- Armonioso oscuro: variantes A/B/C/D + seleccionado JUE 26 + hoy SÁB 28 ambos visibles — ✅
- Ruta legacy `/dashboard/agenda-prueba` redirige a `/dashboard/agenda` — ✅
- Storage key migrada (`agenda-variant` = variante actual; vieja eliminada) — ✅
- Build (`npm run build`) — ✅ (tsc --noEmit limpio)
- Default final: pastel claro + variante D (vertical) — sesión restaurada al estado inicial.

## Checklist

- [x] Lógica 1: aside calendario — `align-self: start` + sticky
- [x] Lógica 4: vertical + horizontal — hoy/seleccionado más visibles
- [x] Lógica 5: horizontal — bubble/dot huérfanos eliminados (corner clock sigue sticky); vertical — now-line correcta
- [x] Lógica 2: franja de feriados (máx. 2) visible en todas las variantes
- [x] Renombrado (6) + verificación
- [x] Build + verificación visual (pastel/armonioso × claro/oscuro)
- [x] Commit + push final (autorizado por el usuario)
