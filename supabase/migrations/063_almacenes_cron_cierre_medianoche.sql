-- Almacenes: cierre automático de cajas a las 00:00 (hora argentina).
-- Cierra todos los turnos abiertos con el arqueo calculado por ventas y
-- movimientos; counted_cash queda null → los resúmenes lo marcan como
-- "cierre automático · sin conteo físico".

create or replace function public.alm_auto_close_shifts()
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_sh record;
  v_cash numeric;
  v_transfer numeric;
  v_card numeric;
  v_fiado numeric;
  v_count integer;
  v_in numeric;
  v_out numeric;
  v_expected numeric;
  v_n integer := 0;
begin
  for v_sh in
    select * from public.cash_shifts where closed_at is null
  loop
    select coalesce(sum(total), 0), count(*) into v_cash, v_count
      from public.sales
     where business_id = v_sh.business_id
       and status = 'completed'
       and payment_method = 'efectivo'
       and created_at >= v_sh.opened_at
       and created_at < now();

    select coalesce(sum(total), 0) into v_transfer
      from public.sales
     where business_id = v_sh.business_id
       and status = 'completed'
       and payment_method = 'transferencia'
       and created_at >= v_sh.opened_at
       and created_at < now();

    select coalesce(sum(total), 0) into v_card
      from public.sales
     where business_id = v_sh.business_id
       and status = 'completed'
       and payment_method = 'tarjeta'
       and created_at >= v_sh.opened_at
       and created_at < now();

    select coalesce(sum(total), 0) into v_fiado
      from public.sales
     where business_id = v_sh.business_id
       and status = 'completed'
       and payment_method = 'fiado'
       and created_at >= v_sh.opened_at
       and created_at < now();

    select coalesce(sum(amount) filter (where kind = 'in'), 0),
           coalesce(sum(amount) filter (where kind = 'out'), 0)
      into v_in, v_out
      from public.cash_movements
     where business_id = v_sh.business_id
       and created_at >= v_sh.opened_at
       and created_at < now();

    v_expected := v_sh.opening_float + v_in - v_out + v_cash;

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
     where id = v_sh.id;

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$function$;

revoke execute on function public.alm_auto_close_shifts() from public;

create extension if not exists pg_cron;

do $$
begin
  perform cron.unschedule('alm-auto-close-midnight');
exception when others then null;
end $$;

select cron.schedule(
  'alm-auto-close-midnight',
  '0 3 * * *',
  $$ select public.alm_auto_close_shifts() $$
);
-- 03:00 UTC = 00:00 America/Argentina/Buenos_Aires (sin DST); el pg_cron de
-- este proyecto no expone el argumento de timezone, por eso la conversión manual.