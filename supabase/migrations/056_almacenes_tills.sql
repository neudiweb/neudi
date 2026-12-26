-- ============================================================
-- 056: Almacenes F6 — cajas paralelas (till)
-- cash_shifts gana columna till; alm_open_shift / alm_add_movement
-- aceptan p_till y permiten UN turno abierto POR CAJA (varias
-- cajas abiertas a la vez en el mismo negocio).
-- ============================================================

alter table public.cash_shifts add column if not exists till integer not null default 1;

create index if not exists idx_cash_shifts_till on public.cash_shifts (business_id, till, opened_at desc);

-- ------------------------------------------------------------
-- 1. Abrir turno por caja
-- ------------------------------------------------------------
drop function if exists public.alm_open_shift(uuid, numeric);
drop function if exists public.alm_open_shift(uuid, numeric, integer);

create function public.alm_open_shift(
  p_business_id uuid,
  p_opening_float numeric default 0,
  p_till integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if coalesce(p_opening_float, 0) < 0 then
    raise exception 'FLOAT_INVALIDO';
  end if;
  if p_till < 1 or p_till > 20 then
    raise exception 'TILL_INVALIDO';
  end if;

  if exists (
    select 1 from public.cash_shifts
     where business_id = p_business_id
       and closed_at is null
       and till = p_till
  ) then
    raise exception 'CAJA_ABIERTA';
  end if;

  insert into public.cash_shifts (business_id, user_id, opening_float, till)
  values (p_business_id, auth.uid(), coalesce(p_opening_float, 0), p_till)
  returning id into v_id;

  return jsonb_build_object('shift_id', v_id, 'till', p_till);
end;
$function$;

revoke execute on function public.alm_open_shift(uuid, numeric, integer) from public;
grant execute on function public.alm_open_shift(uuid, numeric, integer) to authenticated;

-- ------------------------------------------------------------
-- 2. Movimiento sobre la caja (till) indicada
-- ------------------------------------------------------------
drop function if exists public.alm_add_movement(uuid, text, numeric, text);
drop function if exists public.alm_add_movement(uuid, text, numeric, text, integer);

create function public.alm_add_movement(
  p_business_id uuid,
  p_kind text,
  p_amount numeric,
  p_reason text default '',
  p_till integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_shift uuid;
  v_user text := '';
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if p_kind not in ('in', 'out') then
    raise exception 'KIND_INVALIDO';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'MONTO_INVALIDO';
  end if;

  select id into v_shift
    from public.cash_shifts
   where business_id = p_business_id
     and closed_at is null
     and till = p_till
   order by opened_at desc
   limit 1;

  if v_shift is null then
    raise exception 'CAJA_CERRADA';
  end if;

  select coalesce(trim(p.full_name), '') into v_user
    from public.profiles p where p.id = auth.uid();

  insert into public.cash_movements
    (business_id, shift_id, kind, amount, reason, user_name)
  values
    (p_business_id, v_shift, p_kind, p_amount, coalesce(trim(p_reason), ''), v_user);

  return jsonb_build_object('ok', true);
end;
$function$;

revoke execute on function public.alm_add_movement(uuid, text, numeric, text, integer) from public;
grant execute on function public.alm_add_movement(uuid, text, numeric, text, integer) to authenticated;