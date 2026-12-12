-- 038: Postnet externo — nuevo método de pago manual con tarjeta débito/crédito.
--
-- El negocio también cobra por Postnet (procesador externo): el dueño
-- registra el pago desde la agenda indicando cuánto pagó el cliente y si
-- la tarjeta fue DÉBITO o CRÉDITO. En el cierre de caja el débito de
-- Postnet entra a la categoría "Débito" y el crédito a "Crédito".
--
-- Todo aditivo:
--  1. manual_payments.card_type (null en efectivo/transferencia).
--  2. El check de method pasa a permitir 'postnet'.
--  3. record_manual_payment: parámetro opcional p_card_type; p_method
--     acepta 'postnet' (exige card_type; el vuelto es siempre 0). Sin
--     p_card_type el comportamiento es idéntico al anterior.
--  4. get_business_cash_close: suma los pagos Postnet débito/crédito en
--     sus categorías.
--  5. get_appointment_payment_history: el kind de los pagos manuales pasa a
--     ser el método real ('cash' | 'transfer' | 'postnet') y los pagos
--     Postnet traen su card_type. Antes todo lo que no era efectivo se
--     reportaba como 'transfer'.

alter table public.manual_payments
  add column if not exists card_type text;

alter table public.manual_payments
  add constraint manual_payments_card_type_check
  check (card_type is null or card_type in ('debit','credit'));

alter table public.manual_payments
  drop constraint manual_payments_method_check;

alter table public.manual_payments
  add constraint manual_payments_method_check
  check (method = any (array['cash','transfer','postnet']::text[]));

drop function if exists public.record_manual_payment(uuid, text, numeric, boolean, text, numeric);

create or replace function public.record_manual_payment(
  p_appointment_id uuid,
  p_method text,
  p_amount_paid numeric,
  p_settle_full boolean default false,
  p_note text default null,
  p_amount_due numeric default null,
  p_card_type text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_appt public.appointments%rowtype;
  v_total numeric;
  v_mp_deposit numeric;
  v_mp_total numeric;
  v_manual numeric;
  v_deposit_paid numeric;
  v_paid numeric;
  v_owed numeric;
  v_due numeric;
  v_change numeric;
  v_fully_paid boolean;
  v_remaining numeric;
  v_card_type text;
begin
  if p_method is null or p_method not in ('cash','transfer','postnet') then
    return jsonb_build_object('success', false, 'error', 'INVALID_METHOD', 'message', 'Método de pago inválido');
  end if;
  -- Postnet va siempre con tarjeta identificada (débito o crédito): el
  -- cierre de caja discrimina el monto en una u otra categoría.
  if p_method = 'postnet' and (p_card_type is null or p_card_type not in ('debit','credit')) then
    return jsonb_build_object('success', false, 'error', 'INVALID_CARD_TYPE', 'message', 'Indicá si la tarjeta fue de débito o de crédito');
  end if;
  v_card_type := case when p_method = 'postnet' then p_card_type else null end;

  if p_amount_paid is null or p_amount_paid <= 0 then
    return jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'El monto pagado debe ser mayor a cero');
  end if;

  select * into v_appt from public.appointments where id = p_appointment_id;
  if not found then
    return jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Turno no encontrado');
  end if;

  if not has_business_role(v_appt.business_id, array['OWNER','ADMIN']::business_role[]) then
    return jsonb_build_object('success', false, 'error', 'FORBIDDEN', 'message', 'Solo el dueño o un administrador puede registrar pagos');
  end if;

  if v_appt.status not in ('PENDING','REQUIRES_DEPOSIT','DEPOSIT_EXPIRED','CONFIRMED','COMPLETED') then
    return jsonb_build_object('success', false, 'error', 'INVALID_STATUS', 'message', 'Este turno no admite registrar pagos');
  end if;

  -- Turno ya saldado a mano (p. ej. transferencia con descuento): no debe
  -- nada más, aunque la suma de pagos recibidos sea menor al total.
  if exists (
    select 1 from public.manual_payments m
    where m.appointment_id = p_appointment_id and m.settled
  ) then
    return jsonb_build_object('success', false, 'error', 'NOTHING_OWED', 'message', 'Este turno ya está pago');
  end if;

  select coalesce(sum(price), 0) into v_total
  from public.appointment_services
  where appointment_id = p_appointment_id;

  if v_total <= 0 then
    return jsonb_build_object('success', false, 'error', 'NO_PRICE', 'message', 'El turno no tiene precio cargado');
  end if;

  select
    coalesce(sum(amount) filter (where kind = 'deposit' and status = 'approved'), 0),
    coalesce(sum(amount) filter (where kind = 'total' and status = 'approved'), 0)
  into v_mp_deposit, v_mp_total
  from public.mp_payments
  where appointment_id = p_appointment_id;

  select coalesce(sum(amount_paid), 0) into v_manual
  from public.manual_payments
  where appointment_id = p_appointment_id;

  v_deposit_paid := case
    when v_mp_deposit > 0 then v_mp_deposit
    when v_appt.payment_status in ('paid','manual_transfer') then coalesce(v_appt.deposit_amount, 0)
    else 0
  end;

  v_paid := v_deposit_paid + v_mp_total + v_manual;
  v_owed := greatest(0, v_total - v_paid);

  if v_owed <= 0 then
    return jsonb_build_object('success', false, 'error', 'NOTHING_OWED', 'message', 'Este turno ya está pago');
  end if;

  -- Monto que realmente se debe en este cobro: con descuento configurado
  -- el front manda el monto con descuento (p_amount_due); sin él, lo que
  -- debe el turno. Nunca puede superar lo que se debe.
  v_due := case
    when p_amount_due is null or p_amount_due <= 0 then v_owed
    else least(p_amount_due, v_owed)
  end;

  -- El vuelto solo aplica en efectivo; se calcula contra el monto con
  -- descuento (si lo hay). En transferencia y Postnet el dueño confirma
  -- que recibió el monto.
  v_change := case when p_method = 'cash' then greatest(0, p_amount_paid - v_due) else 0 end;
  v_fully_paid := p_settle_full or p_amount_paid >= v_due;
  v_remaining := case when v_fully_paid then 0 else greatest(0, v_total - v_paid - p_amount_paid) end;

  insert into public.manual_payments (business_id, appointment_id, method, amount_paid, change_amount, note, collected_by, settled, card_type)
  values (v_appt.business_id, p_appointment_id, p_method, p_amount_paid, v_change, p_note, auth.uid(), p_settle_full, v_card_type);

  if v_fully_paid then
    if v_appt.payment_status not in ('paid','manual_transfer') then
      if p_method = 'transfer' then
        -- Equivale a mark_deposit_paid_by_transfer: seña por transferencia +
        -- reactivación del turno (PENDING/REQUIRES_DEPOSIT/DEPOSIT_EXPIRED).
        update public.appointments
        set payment_status = 'manual_transfer',
            deposit_channel = 'transfer',
            deposit_paid_at = now(),
            status = case when v_appt.status in ('PENDING','REQUIRES_DEPOSIT','DEPOSIT_EXPIRED')
                          then 'CONFIRMED'::appointment_status
                          else v_appt.status end,
            updated_at = now()
        where id = p_appointment_id;
      else
        update public.appointments
        set payment_status = 'paid',
            deposit_paid_at = now(),
            status = case when v_appt.status in ('PENDING','REQUIRES_DEPOSIT','DEPOSIT_EXPIRED')
                          then 'CONFIRMED'::appointment_status
                          else v_appt.status end,
            updated_at = now()
        where id = p_appointment_id;
      end if;
    else
      -- La seña ya estaba paga: el pago queda registrado contra el resto/total.
      update public.appointments set updated_at = now() where id = p_appointment_id;
    end if;
  end if;

  return jsonb_build_object(
    'success', true,
    'amount_paid', p_amount_paid,
    'change', v_change,
    'owed', v_owed,
    'fully_paid', v_fully_paid,
    'remaining', v_remaining,
    'card_type', v_card_type,
    'message', case when v_fully_paid then 'Pago registrado' else 'Pago parcial registrado' end
  );
end;
$$;

revoke all on function public.record_manual_payment(uuid, text, numeric, boolean, text, numeric, text) from public;
grant execute on function public.record_manual_payment(uuid, text, numeric, boolean, text, numeric, text) to authenticated;

-- Cierre de caja: los pagos Postnet débito/crédito entran a sus categorías
-- (la plata de tarjeta es tarjeta, venga de MP o de Postnet).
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
  v_pending numeric;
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
           (auto_completed_at is not null and verified = 0) as unverified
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
             ) order by start_at) filter (where unverified), '[]'::jsonb)
  into v_billed, v_verified_total,
       v_credit, v_credit_count,
       v_debit, v_debit_count,
       v_mp_other, v_mp_other_count,
       v_cash_handed, v_cash_change, v_cash_count,
       v_transfer, v_transfer_count,
       v_unverified_total, v_unverified_count,
       v_unverified_list
  from flagged;

  v_cash_net := v_cash_handed - v_cash_change;
  v_pending := greatest(0, v_billed - v_verified_total - v_unverified_total);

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
    'total_sin_no_verificados', v_billed - v_unverified_total
  );

  return v_result;
end;
$$;

revoke all on function public.get_business_cash_close(uuid, date) from public;
grant execute on function public.get_business_cash_close(uuid, date) to authenticated;

-- Historial de pagos del turno: el kind de los pagos manuales ahora es el
-- método real (cash | transfer | postnet) y los Postnet llevan su card_type.
-- El front usa esto para el saldo pendiente y para rotular los pagos.
create or replace function public.get_appointment_payment_history(p_appointment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_business_id uuid;
begin
  select business_id into v_business_id from public.appointments where id = p_appointment_id;
  if v_business_id is null then
    return '[]'::jsonb;
  end if;

  if not is_business_member(v_business_id) then
    raise exception 'No sos miembro de este negocio';
  end if;

  return coalesce((
    select jsonb_agg(u.row order by u.created_at)
    from (
      select
        jsonb_build_object(
          'mp_payment_id', p.mp_payment_id,
          'kind', p.kind,
          'amount', p.amount,
          'status', p.status,
          'external_reference', p.external_reference,
          'created_at', p.created_at
        ) as row,
        p.created_at
      from public.mp_payments p
      where p.appointment_id = p_appointment_id
      union all
      select
        jsonb_build_object(
          'mp_payment_id', null,
          'kind', m.method,
          'amount', m.amount_paid,
          'status', 'approved',
          'external_reference', null,
          'change', m.change_amount,
          'settled', m.settled,
          'card_type', m.card_type,
          'created_at', m.created_at
        ) as row,
        m.created_at
      from public.manual_payments m
      where m.appointment_id = p_appointment_id
    ) u
  ), '[]'::jsonb);
end;
$$;