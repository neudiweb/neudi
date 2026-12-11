-- 031 — Modelo v6 "precio real": funciones de pagos sin recargo de comisión
--
-- Contexto (plan-pagos.md v6): el precio del servicio ES el precio real que
-- paga el cliente. El dueño proyecta impuestos y comisiones con la calculadora
-- de precios de la pestaña Servicios y ajusta el precio él mismo. La única
-- comisión que existe es la de Mercado Pago, y la descuenta MP sola de lo que
-- recibe el negocio — no se suma al cobro.
--
-- Cambios:
--   1. set_business_payment_settings: se elimina la validación de
--      p_mp_fee_percent y de dejar de escribir businesses.mp_fee_percent.
--      El parámetro se MANTIENE en la firma (con default) para que el
--      frontend viejo (aún desplegado) no se rompa al llamarla; se ignora.
--      Todos los parámetros posteriores al primero con default también llevan
--      default (Postgres exige: error 42P13 si no).
--   2. create_public_appointment: el snapshot de seña
--      (deposit_percent_snapshot) deja de escribir la clave 'charge_fee'.
--      Snapshot nuevo: { service_id, percent, amount } — importes exactos.
--      Se aplica con regexp_replace sobre la definición en vivo para no
--      transcribir los ~9KB de la función (idempotente: si 'charge_fee' ya
--      no está, la definición queda igual y el re-check no falla).
--
-- Orden de despliegue: esta migración se aplica ANTES de desplegar el
-- frontend nuevo y las edge functions nuevas, para que el frontend viejo
-- siga funcionando (la firma vieja sigue aceptando el parámetro de comisión).
--
-- Las columnas muertas (businesses.mp_fee_percent,
-- services.deposit_charge_mp_fee) se dropean en la migración 032, recién
-- después de que el frontend nuevo esté desplegado (el frontend viejo hace
-- insert con deposit_charge_mp_fee y fallaría si la columna no existiera).
--
-- Ya aplicada en vivo en xqywzrdxqxawrpkwfpgw (2026-07-07). Idempotente.

-- ── 1. set_business_payment_settings ───────────────────────────────────────
create or replace function public.set_business_payment_settings(
  p_business_id uuid,
  p_mp_enabled boolean,
  p_mp_fee_percent numeric default null,  -- DEPRECADA: se ignora (modelo v6: el precio del servicio ya es precio real; no hay recargo). Se mantiene para no romper clientes viejos.
  p_transfer_enabled boolean default false,
  p_alias text default null,
  p_cbu text default null,
  p_transfer_discount_enabled boolean default false,
  p_transfer_discount_percent numeric default null
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_has_mp boolean;
begin
  if not has_business_role(p_business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'Solo el dueño o un administrador puede configurar los pagos';
  end if;

  if p_transfer_enabled
     and coalesce(nullif(trim(p_alias), ''), nullif(trim(p_cbu), '')) is null then
    raise exception 'Para aceptar transferencia cargá al menos un alias o un CBU';
  end if;

  if p_transfer_discount_percent is not null
     and (p_transfer_discount_percent <= 0 or p_transfer_discount_percent > 100) then
    raise exception 'El %% de descuento debe estar entre 0 y 100';
  end if;

  if coalesce(p_mp_enabled, false) then
    select exists (
      select 1 from public.business_mp_configs where business_id = p_business_id
    ) into v_has_mp;
    if not v_has_mp then
      raise exception 'Conectá tu cuenta de Mercado Pago antes de activar los pagos';
    end if;
  end if;

  update public.businesses
  set mp_enabled = coalesce(p_mp_enabled, false),
      deposit_transfer_enabled = coalesce(p_transfer_enabled, false),
      deposit_transfer_discount_enabled = coalesce(p_transfer_discount_enabled, false),
      deposit_transfer_discount_percent = coalesce(p_transfer_discount_percent, 8),
      payment_alias = nullif(trim(coalesce(p_alias, '')), ''),
      payment_cbu = nullif(trim(coalesce(p_cbu, '')), ''),
      updated_at = now()
  where id = p_business_id;
end;
$$;

-- ── 2. create_public_appointment: snapshot sin 'charge_fee' ────────────────
do $do$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proname = 'create_public_appointment';

  if v_def is null then
    raise exception 'create_public_appointment no encontrada';
  end if;

  -- Quitar la clave 'charge_fee' del snapshot de seña (modelo v6: sin recargo).
  v_def := regexp_replace(
    v_def,
    ',\s*''charge_fee'',\s*s\.deposit_charge_mp_fee',
    '',
    'g'
  );

  if v_def ilike '%deposit_charge_mp_fee%' then
    raise exception 'No se pudo quitar la referencia a deposit_charge_mp_fee';
  end if;

  execute v_def;
end
$do$;