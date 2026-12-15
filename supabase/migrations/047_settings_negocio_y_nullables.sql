-- 047: Datos del negocio en Settings + emails opcionales.
--
-- Aditiva: agrega businesses.address (el form de Configuración la guarda)
-- y quita NOT NULL de customers.email y appointments.customer_email
-- (el front guarda null cuando el campo viene vacío; era la causa de
-- los errores 23502 al editar cliente/turno sin email).
-- No destructiva: nada se borra, solo se relaja una restricción.

alter table public.businesses
  add column if not exists address text;

alter table public.customers
  alter column email drop not null;

alter table public.appointments
  alter column customer_email drop not null;