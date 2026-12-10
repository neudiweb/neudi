-- 030 — mp_payments.kind admite 'total'
--
-- Nueva capacidad: el dueño puede generar un link de pago del TOTAL del turno
-- (o del resto, si la seña ya está paga). Esos pagos se registran en
-- mp_payments con kind = 'total' y external_reference `tot:{appointment_id}`.
--
-- El CHECK original (025_senas.sql) solo permitía 'deposit' y 'subscription'.
-- Acá se amplía la lista de valores permitidos. No hay cambios de estructura:
-- mismas columnas, mismas filas; solo se relaja la restricción.
--
-- Idempotente: se puede re-ejecutar sin error.

alter table public.mp_payments
  drop constraint if exists mp_payments_kind_check;

alter table public.mp_payments
  add constraint mp_payments_kind_check
  check (kind = any (array['deposit', 'total', 'subscription']));