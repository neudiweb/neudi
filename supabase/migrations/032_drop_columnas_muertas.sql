-- 032 — Drop de columnas muertas (modelo v6 "precio real")
--
-- Columnas que el modelo v6 dejó sin uso (ningún lector ni escritor queda
-- después de desplegar el frontend + edge functions nuevos):
--   - businesses.mp_fee_percent: ya no se suma recargo al cobro; la comisión
--     de MP la descuenta MP sola. La función
--     set_business_payment_settings (031) dejó de escribirla.
--   - services.deposit_charge_mp_fee: el toggle "cobrar comisión de MP al
--     cliente" desapareció de la UI; create_public_appointment (031) dejó de
--     escribirla en el snapshot.
--
-- ⚠ NO APLICAR ANTES DE DESPLEGAR EL FRONTEND NUEVO: el frontend viejo hace
--   insert/update de servicios con deposit_charge_mp_fee en el payload y
--   fallaría si la columna no existiera.
--
-- Verificación previa hecha en vivo (2026-07-07): no hay vistas, políticas,
-- triggers ni otras funciones que referencien estas columnas; las únicas
-- referencias eran las dos funciones actualizadas en 031 y los selectores de
-- las edge functions mp-create-preference / mp-webhook (ya editadas).
--
-- Idempotente (if exists).

alter table public.businesses
  drop column if exists mp_fee_percent;

alter table public.services
  drop column if exists deposit_charge_mp_fee;