-- Almacenes: turno pendiente de un día anterior se cierra solo al abrir la caja.
-- Mismo día pendiente: sigue bloqueado (CAJA_ABIERTA). Devuelve auto_closed/auto_opened_at.

create or replace function public.alm_open_shift(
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
  v_old uuid;
  v_opened timestamptz;
  v_old_float numeric := 0;
  v_cash numeric := 0;
  v_transfer numeric := 0;
  v_card numeric := 0;
  v_fiado numeric := 0;
  v_count integer := 0;
  v_in numeric := 0;
  v_out numeric := 0;
  v_expected numeric;
  v_float numeric := coalesce(p_opening_float, 0);
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if v_float < 0 then
    raise exception 'FLOAT_INVALIDO';
  end if;
  if p_till < 1 or p_till > 20 then
    raise exception 'TILL_INVALIDO';
  end if;

  select id, opened_at into v_old, v_opened
    from public.cash_shifts
   where business_id = p_business_id
     and closed_at is null
     and till = p_till
   order by opened_at desc
   limit 1;

  if v_old is not null then
    if v_opened::date >= current_date then
      raise exception 'CAJA_ABIERTA';
    end if;
    -- pendiente de días anteriores: cierre automático con arqueo calculado (sin conteo físico)
    select opening_float into v_old_float from public.cash_shifts where id = v_old;

    select coalesce(sum(total), 0), count(*) into v_cash, v_count
      from public.sales
     where business_id = p_business_id
       and status = 'completed'
       and payment_method = 'efectivo'
       and created_at >= v_opened
       and created_at < now();

    select coalesce(sum(total), 0) into v_transfer
      from public.sales
     where business_id = p_business_id
       and status = 'completed'
       and payment_method = 'transferencia'
       and created_at >= v_opened
       and created_at < now();

    select coalesce(sum(total), 0) into v_card
      from public.sales
     where business_id = p_business_id
       and status = 'completed'
       and payment_method = 'tarjeta'
       and created_at >= v_opened
       and created_at < now();

    select coalesce(sum(total), 0) into v_fiado
      from public.sales
     where business_id = p_business_id
       and status = 'completed'
       and payment_method = 'fiado'
       and created_at >= v_opened
       and created_at < now();

    select coalesce(sum(amount) filter (where kind = 'in'), 0),
           coalesce(sum(amount) filter (where kind = 'out'), 0)
      into v_in, v_out
      from public.cash_movements
     where business_id = p_business_id
       and created_at >= v_opened
       and created_at < now();

    v_expected := v_old_float + v_in - v_out + v_cash;

    update public.cash_shifts
       set closed_at = now(),
           expected_cash = v_expected,
           counted_cash = null,
           difference = null,
           cash_sales = v_cash,
           transfer_sales = v_transfer,
           card_sales = v_card,
           fiado_sales = v_fiado,
           total_sales = v_cash + v_transfer + v_card + v_fiado,
           sales_count = v_count
     where id = v_old;
  end if;

  insert into public.cash_shifts (business_id, user_id, opening_float, till)
  values (p_business_id, auth.uid(), v_float, p_till)
  returning id into v_id;

  return jsonb_build_object(
    'shift_id', v_id,
    'till', p_till,
    'auto_closed', v_old is not null,
    'auto_opened_at', v_opened
  );
end;
$function$;

revoke execute on function public.alm_open_shift(uuid, numeric, integer) from public;
grant execute on function public.alm_open_shift(uuid, numeric, integer) to authenticated;