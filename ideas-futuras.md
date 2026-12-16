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

## 2. Informe mensual por email (CSV Google Sheets + PDF) — DISEÑO ACORDADO, falta proveedor de mail

Diseño acordado 15/12/2026: informe MES A MES (no trimestral), cron el día 1
a las 03:00 UTC (ANTES de la purga 04:00), cubre el mes inmediatamente
anterior. Lo de "+3 meses" se ve solo en la web (Economía/Clientes), no se
maila. Falta: proveedor de envío (el repo NO tiene ninguno configurado; el
auth mail de Supabase solo manda mails de login). Opciones free: Resend
(~3000/mes, requiere API key + dominio remitente verificado) o Brevo
(~300/día). Destinatario: OWNER del negocio (email de profiles/auth).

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