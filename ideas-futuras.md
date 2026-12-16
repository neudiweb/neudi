# Ideas futuras (para pensar — NO implementadas)

Anotadas 15/12/2026. Nada de esto es urgente; son mejoras a evaluar.

## 1. Limpieza de turnos antiguos (cron mensual o bimestral)

Borrar de `appointments` los turnos con más de 2 meses de antigüedad para
no engrosar la base. **A evaluar antes de hacerlo:**
- Qué depende del histórico: cierre de caja (economía), estadísticas de
  clientes (`DashboardClients`), `app_refunds`, `mp_payments`, fidelidad/
  cumpleaños (045), WhatsApp.
- Alternativa menos destructiva: **archivar** (columna `archived_at`) o
  mover a una tabla `appointments_archive` en vez de DELETE.
- Decidir retención real con el usuario (¿2 meses basta? ¿algún negocio
  necesita más historial?).

## 2. Informe mensual por email (CSV Google Sheets + PDF)

Generar por negocio, cada mes, un archivo de todos los turnos del mes
formato Google Sheets (CSV) + PDF y enviarlo al dueño (o al email que se
configura como destinatario).

**A evaluar:**
- Origen del email: el usuario menciona "mail gratis" — confirmar cuál se
  va a usar (¿Resend free tier? ¿SMTP propio?) y su cuota (ej. Resend free
  ≈ 100 mails/día / 3000 mes — sobra para N negocios con 1 mail mensual).
- Costo de cómputo: una edge function mensual por negocio es trivial en el
  free tier de Supabase (se puede iterar los negocios en una sola run con
  pg_cron). El PDF es la parte más cara (generar HTML→PDF); alternativa:
  CSV + HTML simple, o PDF solo si el dueño lo pide.
- Quién recibe: ¿OWNER? ¿un email configurable por negocio (tabla nueva)?
- Contenido propuesto: turnos del mes (fecha, cliente, servicio, estado,
  forma de pago, monto), totales cobrados vs facturados, no-shows.

## 3. Login Google en página pública de reserva — DESCARTADO

Decidido 15/12/2026: el cliente final NO se loguea (es engorroso). No se
implementa. Login Google queda solo para login/registro de Dueños
(LoginPage/RegisterPage) — ya funciona.