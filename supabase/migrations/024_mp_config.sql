-- 024_mp_config.sql
-- Fase A1 — Config Mercado Pago (plan-pagos.md v5 §4.1, §4.2, §4.7).
-- Tabla de credenciales cifradas + columnas de canales/recargo en businesses
-- + RPCs de configuración. El token NUNCA se guarda en claro ni se expone:
-- se cifra con pgp_sym_encrypt usando una clave que vive en una tabla bloqueada
-- (mismo patrón que push_webhook_config, migración 019).

-- 0. pgcrypto ---------------------------------------------------------------
create extension if not exists pgcrypto with schema extensions;

-- 1. Clave de cifrado (el valor se inserta fuera del repo, ver 019) ---------
create table if not exists public.mp_encryption_config (
  id boolean primary key default true unique,
  encryption_key text not null
);

alter table public.mp_encryption_config enable row level security;

revoke all on public.mp_encryption_config from anon, authenticated;

-- 2. Credenciales MP por negocio (§4.1) -------------------------------------
create table if not exists public.business_mp_configs (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  access_token_enc bytea not null,          -- pgp_sym_encrypt(token, clave)
  public_key text,
  environment text not null default 'live' check (environment in ('test','live')),
  mp_user_id text,
  status text not null default 'connected',
  last_validated_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.business_mp_configs enable row level security;
-- SIN policies: solo la leen/escriben funciones SECURITY DEFINER y el
-- service role de las Edge Functions (mp-validate, mp-create-preference).

-- 3. Canales y recargo en businesses (§4.2) ----------------------------------
alter table public.businesses
  add column if not exists mp_enabled boolean not null default false,
  add column if not exists mp_fee_percent numeric(5,2) not null default 8,
  add column if not exists deposit_transfer_enabled boolean not null default false,
  add column if not exists deposit_transfer_discount_enabled boolean not null default false,
  add column if not exists deposit_transfer_discount_percent numeric(5,2) not null default 8,
  add column if not exists payment_alias text,
  add column if not exists payment_cbu text;

-- 4. Guardar token cifrado — solo service_role (lo llama mp-validate) -------
create or replace function public.save_business_mp_token(
  p_business_id uuid,
  p_token text,
  p_environment text,
  p_mp_user_id text,
  p_public_key text default null
) returns void
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_key text;
begin
  -- Solo se llama desde Edge Functions con service role.
  if nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
     is distinct from 'service_role' then
    raise exception 'No autorizado';
  end if;

  if p_token is null or length(trim(p_token)) < 10 then
    raise exception 'Token inválido';
  end if;

  select encryption_key into v_key
  from public.mp_encryption_config
  limit 1;

  if v_key is null then
    raise exception 'Falta configurar la clave de cifrado MP';
  end if;

  insert into public.business_mp_configs
    (business_id, access_token_enc, public_key, environment, mp_user_id,
     status, last_validated_at, updated_at)
  values (
    p_business_id,
    pgp_sym_encrypt(trim(p_token), v_key),
    p_public_key,
    coalesce(p_environment, 'live'),
    p_mp_user_id,
    'connected',
    now(),
    now()
  )
  on conflict (business_id) do update
    set access_token_enc = excluded.access_token_enc,
        public_key = coalesce(excluded.public_key, public.business_mp_configs.public_key),
        environment = excluded.environment,
        mp_user_id = excluded.mp_user_id,
        status = 'connected',
        last_validated_at = now(),
        updated_at = now();
end;
$$;

revoke all on function public.save_business_mp_token(uuid, text, text, text, text) from public;
grant execute on function public.save_business_mp_token(uuid, text, text, text, text) to service_role;

-- 5. Estado de conexión (sin exponer el token) — OWNER/ADMIN/STAFF ven,
--   OWNER/ADMIN gestionan. ---------------------------------------------------
create or replace function public.get_business_mp_status(p_business_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_row public.business_mp_configs%rowtype;
begin
  if not is_business_member(p_business_id) then
    raise exception 'No sos miembro de este negocio';
  end if;

  select * into v_row
  from public.business_mp_configs
  where business_id = p_business_id;

  if not found then
    return jsonb_build_object('connected', false);
  end if;

  return jsonb_build_object(
    'connected', true,
    'status', v_row.status,
    'environment', v_row.environment,
    'mp_user_id', v_row.mp_user_id,
    'last_validated_at', v_row.last_validated_at
  );
end;
$$;

revoke all on function public.get_business_mp_status(uuid) from public;
grant execute on function public.get_business_mp_status(uuid) to authenticated;

-- 6. Desconectar — OWNER/ADMIN -----------------------------------------------
create or replace function public.disconnect_business_mp(p_business_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not has_business_role(p_business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'Solo el dueño o un administrador puede desconectar Mercado Pago';
  end if;

  delete from public.business_mp_configs
  where business_id = p_business_id;
end;
$$;

revoke all on function public.disconnect_business_mp(uuid) from public;
grant execute on function public.disconnect_business_mp(uuid) to authenticated;

-- 7. RPC de configuración de pagos (§4.7) — OWNER/ADMIN ----------------------
create or replace function public.set_business_payment_settings(
  p_business_id uuid,
  p_mp_enabled boolean,
  p_mp_fee_percent numeric,
  p_transfer_enabled boolean,
  p_alias text,
  p_cbu text,
  p_transfer_discount_enabled boolean,
  p_transfer_discount_percent numeric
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

  -- Validaciones
  if p_mp_fee_percent is null or p_mp_fee_percent <= 0 or p_mp_fee_percent > 50 then
    raise exception 'El %% de comisión debe estar entre 0,1 y 50';
  end if;

  if p_transfer_enabled
     and coalesce(nullif(trim(p_alias), ''), nullif(trim(p_cbu), '')) is null then
    raise exception 'Para aceptar transferencia cargá al menos un alias o un CBU';
  end if;

  if p_transfer_discount_percent is not null
     and (p_transfer_discount_percent <= 0 or p_transfer_discount_percent > 100) then
    raise exception 'El %% de descuento debe estar entre 0 y 100';
  end if;

  -- MP no se puede activar sin cuenta conectada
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
      mp_fee_percent = p_mp_fee_percent,
      deposit_transfer_enabled = coalesce(p_transfer_enabled, false),
      deposit_transfer_discount_enabled = coalesce(p_transfer_discount_enabled, false),
      deposit_transfer_discount_percent = coalesce(
        p_transfer_discount_percent,
        p_mp_fee_percent,  -- default: la comisión MP (decisión v4 #15)
        8
      ),
      payment_alias = nullif(trim(coalesce(p_alias, '')), ''),
      payment_cbu = nullif(trim(coalesce(p_cbu, '')), ''),
      updated_at = now()
  where id = p_business_id;
end;
$$;

revoke all on function public.set_business_payment_settings(uuid, boolean, numeric, boolean, text, text, boolean, numeric) from public;
grant execute on function public.set_business_payment_settings(uuid, boolean, numeric, boolean, text, text, boolean, numeric) to authenticated;