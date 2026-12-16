# Ideas futuras (para pensar — NO implementadas)

Anotadas 15/12/2026. Nada de esto es urgente; son mejoras a evaluar.

## 1. Limpieza de turnos antiguos — IMPLEMENTADO (049) ✅

Decidido 15/12/2026: borrado SECO, retención máxima 3 meses (90 días).
Cron `neudi-purge-old-appointments` (día 1, 04:00 UTC) borra turnos
terminales (COMPLETED/CANCELLED/EXPIRED/REJECTED/NO_SHOW) con `end_at`
>+90 días; en cascada borra sus servicios/pagos/refunds (aceptado: a los
90 días venció la ventana de refunds de MP y economía solo muestra el
período reciente). El histórico de 3 meses se consulta en la web.
Función probada a mano: 0 filas (no hay turnos tan viejos). Pendiente
realizado en la DB live 15/12/2026.

## 2. Informe mensual por email (CSV Google Sheets + PDF) — IMPLEMENTADO ✅

Hecho 15/12/2026: edge function `send-monthly-report` + cron
`neudi-monthly-reports` (día 1, 03:00 UTC, ANTES de la purga 04:00) +
RPC `get_monthly_report_data` (050). Envía por Resend (remitente
`informes@neudiweb.com`, key como secret `RESEND_API_KEY`) al OWNER de
cada negocio activo (email de auth.users; fallback businesses.email) con
CSV (UTF-8 BOM, abre en Google Sheets) + PDF (writer propio, sin deps)
del mes que cerró: turnos, estados, facturado vs cobrado (MP aprobado +
manuales), devoluciones. Probado end-to-end 15/12: mail con 7 turnos de
diciembre (neudiweb test) → nneejjii1996@gmail.com, ok.
Parámetros de prueba: `business_id`, `period {start,end}`, `test_email`,
`dry_run`.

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