-- 043_fix_overpay_pending.sql
-- FIX: el bloque "A devolver" de get_business_cash_close calculaba mal lo
-- que falta devolver, en dos casos.
--
-- BUG 1 (sobrepago): pending se armaba como
--   greatest(0, paid - refunded - greatest(0, paid - services_total))
-- es decir (pagado - reintegrado) - sobrepago, que para el caso típico
-- (sin reintegros) devuelve services_total en vez del sobrante.
-- Ejemplo reportado: turno de $75.000 pagado con Posnet externo por
-- $80.000 → el cierre "A devolver" mostraba $75.000 en vez de $5.000.
-- FIX 1: el pendiente es el SOBRANTE menos lo ya reintegrado:
--   greatest(0, greatest(0, paid - services_total) - refunded)
-- y el filtro pasa a exigir que ese sobrante pendiente sea > 0.
--
-- BUG 2 (efectivo): el "pagado" sumaba amount_paid crudo del efectivo, que
-- incluye el vuelto ya entregado en el momento. Ejemplo: turno de $75.000
-- con $100.000 en efectivo y $25.000 de vuelto → el cierre contaba $25.000
-- "a devolver" aunque el vuelto ya se lo dieron al cliente.
-- FIX 2: el pagado pasa a ser NETO: en efectivo se resta change_amount
-- (amount_paid - change_amount); MP/transferencia/postnet no tienen vuelto
-- (change_amount es 0/null). Aplica a los dos bloques (cancelled_paid y
-- overpay).
--
-- Solo create or replace de la función (aditivo, no destructivo).

create or replace function public.get_business_cash_close(p_business_id uuid, p_day date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tz text;
  v_day date;
  v_billed numeric := 0;
  v_verified_total numeric := 0;
  v_credit numeric := 0; v_credit_count int := 0;
  v_debit numeric := 0; v_debit_count int := 0;
  v_mp_other numeric := 0; v_mp_other_count int := 0;
  v_cash_handed numeric := 0; v_cash_change numeric := 0; v_cash_count int := 0;
  v_transfer numeric := 0; v_transfer_count int := 0;
  v_unverified_total numeric := 0; v_unverified_count int := 0;
  v_unverified_list jsonb := '[]'::jsonb;
  v_cash_net numeric;
  v_pending numeric := 0;
  v_to_refund jsonb := '[]'::jsonb;
  v_refund_total numeric := 0;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if not public.has_business_role(p_business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'NOT_AUTHORIZED';
  end if;

  select coalesce(timezone, 'America/Argentina/Buenos_Aires') into v_tz
  from public.businesses where id = p_business_id;

  v_day := coalesce(p_day, (now() at time zone v_tz)::date);

  with day_appts as (
    select a.id, a.customer_name, a.start_at, a.end_at,
           a.payment_status, a.deposit_amount, a.auto_completed_at,
           coalesce((select sum(svc.price) from public.appointment_services svc
                     where svc.appointment_id = a.id), 0) as billed
    from public.appointments a
    where a.business_id = p_business_id
      and (a.start_at at time zone v_tz)::date = v_day
      and a.status not in ('CANCELLED','REJECTED','EXPIRED')
  ),
  mp as (
    select p.appointment_id,
           coalesce(sum(p.amount) filter (where p.raw_payload->>'payment_type' = 'credit_card'), 0) as credit,
           coalesce(sum(p.amount) filter (where p.raw_payload->>'payment_type' = 'debit_card'), 0) as debit,
           coalesce(sum(p.amount) filter (where coalesce(p.raw_payload->>'payment_type','')
                                                 not in ('credit_card','debit_card')), 0) as mp_other
    from public.mp_payments p
    where p.status = 'approved'
      and p.kind in ('deposit','total')
      and p.appointment_id is not null
    group by p.appointment_id
  ),
  manual as (
    select m.appointment_id,
           coalesce(sum(m.amount_paid) filter (where m.method = 'cash'), 0) as cash_handed,
           coalesce(sum(m.change_amount) filter (where m.method = 'cash'), 0) as cash_change,
           coalesce(sum(m.amount_paid) filter (where m.method = 'transfer'), 0) as transfer_manual,
           coalesce(sum(m.amount_paid) filter (where m.method = 'postnet' and m.card_type = 'credit'), 0) as postnet_credit,
           coalesce(sum(m.amount_paid) filter (where m.method = 'postnet' and m.card_type = 'debit'), 0) as postnet_debit
    from public.manual_payments m
    group by m.appointment_id
  ),
  legacy_transfer as (
    select a.id as appointment_id, coalesce(a.deposit_amount, 0) as transfer_legacy
    from day_appts a
    where a.payment_status = 'manual_transfer'
      and coalesce(a.deposit_amount, 0) > 0
      and not exists (select 1 from public.mp_payments p
                      where p.appointment_id = a.id
                        and p.status = 'approved' and p.kind = 'deposit')
      and not exists (select 1 from public.manual_payments m
                      where m.appointment_id = a.id)
  ),
  per_appt as (
    select a.id, a.customer_name, a.start_at, a.end_at, a.billed, a.auto_completed_at,
           coalesce(mp.credit, 0) + coalesce(manual.postnet_credit, 0) as credit,
           coalesce(mp.debit, 0) + coalesce(manual.postnet_debit, 0) as debit,
           coalesce(mp.mp_other, 0) as mp_other,
           coalesce(manual.cash_handed, 0) as cash_handed,
           coalesce(manual.cash_change, 0) as cash_change,
           coalesce(manual.transfer_manual, 0) + coalesce(lt.transfer_legacy, 0) as transfer_total,
           ( coalesce(mp.credit, 0) + coalesce(manual.postnet_credit, 0)
             + coalesce(mp.debit, 0) + coalesce(manual.postnet_debit, 0)
             + coalesce(mp.mp_other, 0)
             + (coalesce(manual.cash_handed, 0) - coalesce(manual.cash_change, 0))
             + coalesce(manual.transfer_manual, 0) + coalesce(lt.transfer_legacy, 0)
           ) as verified
    from day_appts a
    left join mp on mp.appointment_id = a.id
    left join manual on manual.appointment_id = a.id
    left join legacy_transfer lt on lt.appointment_id = a.id
  ),
  flagged as (
    select *,
           (auto_completed_at is not null and verified = 0) as unverified,
           (verified = 0) as no_method
    from per_appt
  )
  select
    coalesce(sum(billed), 0),
    coalesce(sum(verified), 0),
    coalesce(sum(credit), 0),
    count(*) filter (where credit > 0),
    coalesce(sum(debit), 0),
    count(*) filter (where debit > 0),
    coalesce(sum(mp_other), 0),
    count(*) filter (where mp_other > 0),
    coalesce(sum(cash_handed), 0),
    coalesce(sum(cash_change), 0),
    count(*) filter (where cash_handed > 0 or cash_change > 0),
    coalesce(sum(transfer_total), 0),
    count(*) filter (where transfer_total > 0),
    coalesce(sum(billed) filter (where unverified), 0),
    count(*) filter (where unverified),
    coalesce(jsonb_agg(jsonb_build_object(
               'id', id,
               'customer_name', customer_name,
               'start_at', start_at,
               'end_at', end_at,
               'total', billed
             ) order by start_at) filter (where unverified), '[]'::jsonb),
    -- "Por cobrar": solo turnos sin ningún pago registrado (los que se
    -- completaron solos por el cron). Los pagos parciales ya cuentan como
    -- verificados: el dueño completó el turno y registró cómo le pagaron.
    coalesce(sum(billed) filter (where no_method), 0)
  into v_billed, v_verified_total,
       v_credit, v_credit_count,
       v_debit, v_debit_count,
       v_mp_other, v_mp_other_count,
       v_cash_handed, v_cash_change, v_cash_count,
       v_transfer, v_transfer_count,
       v_unverified_total, v_unverified_count,
       v_unverified_list,
       v_pending
  from flagged;

  v_cash_net := v_cash_handed - v_cash_change;

  -- A DEVOLVER: dinero que entró y hay que reintegrar.
  --  a) Turnos CANCELLED del día con pagos (MP approved + manuales).
  select coalesce(jsonb_agg(r order by r ->> 'customer_name'), '[]'::jsonb),
         coalesce(sum((r ->> 'pending')::numeric), 0)
  into v_to_refund, v_refund_total
  from (
    select jsonb_build_object(
      'appointment_id', a.id,
      'kind', 'cancelled_paid',
      'customer_name', a.customer_name,
      'start_at', a.start_at,
      'paid', r.paid,
      'refunded', coalesce(rf.total, 0),
      'pending', greatest(0, r.paid - coalesce(rf.total, 0)),
      'reason', 'Turno cancelado con pago recibido'
    ) as r
    from public.appointments a
    join lateral (
      select
        coalesce((select sum(mp.amount) from public.mp_payments mp
                  where mp.appointment_id = a.id and mp.status = 'approved'
                    and mp.kind in ('deposit','total')), 0)
      + coalesce((select sum(m.amount_paid - coalesce(m.change_amount, 0))
                  from public.manual_payments m
                  where m.appointment_id = a.id), 0)
      as paid
    ) r on true
    left join lateral (
      select sum(amount) as total from public.app_refunds ar
      where ar.appointment_id = a.id
    ) rf on true
    where a.business_id = p_business_id
      and a.status = 'CANCELLED'
      and (a.start_at at time zone v_tz)::date = v_day
      and r.paid > 0
      and r.paid - coalesce(rf.total, 0) > 0
  ) sub;

  --  b) Sobrepagos de turnos VIVOS del día (pagado > servicios actuales).
  --     FIX (043): el pendiente es el SOBRANTE menos lo ya reintegrado.
  --     Antes era (pagado - reintegrado) - sobrante, que devolvía el total
  --     de los servicios en vez del sobrante (turno 75k pagado 80k →
  --     mostraba 75k a devolver en vez de 5k).
  select coalesce(v_to_refund, '[]'::jsonb) || coalesce(jsonb_agg(r order by r ->> 'customer_name'), '[]'::jsonb),
         coalesce(v_refund_total, 0) + coalesce(sum((r ->> 'pending')::numeric), 0)
  into v_to_refund, v_refund_total
  from (
    select jsonb_build_object(
      'appointment_id', a.id,
      'kind', 'overpay',
      'customer_name', a.customer_name,
      'start_at', a.start_at,
      'paid', r.paid,
      'services_total', s.total,
      'pending', greatest(0, greatest(0, r.paid - s.total) - coalesce(rf.total, 0)),
      'reason', 'Modificación a servicio más barato (saldo a favor)'
    ) as r
    from public.appointments a
    join lateral (
      select
        coalesce((select sum(mp.amount) from public.mp_payments mp
                  where mp.appointment_id = a.id and mp.status = 'approved'
                    and mp.kind in ('deposit','total')), 0)
      + coalesce((select sum(m.amount_paid - coalesce(m.change_amount, 0))
                  from public.manual_payments m
                  where m.appointment_id = a.id), 0)
      as paid
    ) r on true
    join lateral (
      select coalesce(sum(as3.price), 0) as total
      from public.appointment_services as3
      where as3.appointment_id = a.id
    ) s on true
    left join lateral (
      select sum(amount) as total from public.app_refunds ar
      where ar.appointment_id = a.id
    ) rf on true
    where a.business_id = p_business_id
      and a.status not in ('CANCELLED','REJECTED','EXPIRED','NO_SHOW')
      and (a.start_at at time zone v_tz)::date = v_day
      and r.paid > s.total
      and greatest(0, r.paid - s.total) - coalesce(rf.total, 0) > 0
  ) sub;

  v_result := jsonb_build_object(
    'day', v_day,
    'billed', v_billed,
    'verified_total', v_verified_total,
    'credit', jsonb_build_object('total', v_credit, 'count', v_credit_count),
    'debit', jsonb_build_object('total', v_debit, 'count', v_debit_count),
    'mp_other', jsonb_build_object('total', v_mp_other, 'count', v_mp_other_count),
    'cash', jsonb_build_object('net', v_cash_net, 'handed', v_cash_handed,
                               'change', v_cash_change, 'count', v_cash_count),
    'transfer', jsonb_build_object('total', v_transfer, 'count', v_transfer_count),
    'unverified_total', v_unverified_total,
    'unverified_count', v_unverified_count,
    'unverified_appointments', v_unverified_list,
    'pending', v_pending,
    'total_sin_no_verificados', v_billed - v_unverified_total,
    'to_refund', coalesce(v_to_refund, '[]'::jsonb),
    'to_refund_total', coalesce(v_refund_total, 0)
  );

  return v_result;
end;
$$;

grant execute on function public.get_business_cash_close(uuid, date) to authenticated;
