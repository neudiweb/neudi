-- 040_edicion_servicios_devoluciones.sql
-- Edición de SERVICIOS de un turno ya creado (RPC SECURITY DEFINER porque
-- appointment_services es READ-ONLY por RLS) + sección "A DEVOLVER" en el
-- cierre de caja.
--
-- ESQUEMA REAL (verificado en la BD, no en docs):
--   * appointments: start_at / end_at (NO start_time), deposit_amount,
--     deposit_percent_snapshot, payment_status, hold_expires_at. NO existe
--     deposit_required (se deduce de deposit_percent_snapshot).
--   * mp_payments: id, business_id, appointment_id, kind (deposit|total|
--     subscription), mp_payment_id, amount, status, external_reference,
--     raw_payload, created_at, updated_at. NO hay method/verified_at/
--     payment_type/manual_amount/approved_at.
--   * manual_payments: id, business_id, appointment_id, method (cash|
--     transfer|postnet), amount_paid, change_amount, note, collected_by,
--     created_at, settled, card_type.
--   * services: price NUMERIC, duration_minutes, deposit_mode, deposit_percent.
--   * businesses: timezone (NO tz).
--
-- DECISIONES de producto (con el usuario):
-- * Editar servicios se permite SIEMPRE que haya pagos: los pagos quedan como
--   historial INALTERADO; el saldo se recalcula solo (total servicios nuevos −
--   pagos registrados).
-- * Si el total nuevo queda POR DEBAJO de lo ya pagado (sobrepago), se permite:
--   el turno muestra "Saldo a favor" como INFORMACIÓN (NO se descuenta de
--   futuros turnos automáticamente).
-- * "A DEVOLVER" se cuenta en el DÍA DEL TURNO (el día que la plata está),
--   con referencia al turno (cliente, hora, motivo) y botón "Ya reintegré"
--   para sacarlo de la lista (deja registro histórico).
-- * Seña: si NO se pagó se recalcula con los servicios nuevos (igual que la
--   creación); si YA se pagó, la seña queda como está (solo cambia el resto).
-- * solaparse: el front pregunta ANTES de guardar ("excede el tiempo con otro
--   turno"); acá p_allow_overlap=false devuelve overlap y NO toca nada.
--
-- FIX IMPORTANTE: get_business_cash_close estaba ROTA en producción (usaba
-- 'tz' que no existe; la columna real es 'timezone'). Se reescribe completa
-- contra el esquema real + bloque to_refund.

-- ---------------------------------------------------------------------------
-- 1) app_refunds: devoluciones "ya reintegradas" (registro histórico)
-- ---------------------------------------------------------------------------
create table if not exists public.app_refunds (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  reason text not null default 'other',
  note text,
  refunded_by uuid references public.profiles(id) on delete set null,
  refunded_at timestamptz not null default now()
);

create index if not exists idx_app_refunds_appointment
  on public.app_refunds (appointment_id);

alter table public.app_refunds enable row level security;

drop policy if exists "Members read refunds" on public.app_refunds;
create policy "Members read refunds"
  on public.app_refunds for select
  to authenticated
  using (public.is_business_member(business_id));

-- Escritura SOLO vía RPC (como el resto de dinero): sin policies insert/update.

-- ---------------------------------------------------------------------------
-- 2) update_appointment_services: cambiar los servicios de un turno creado
-- ---------------------------------------------------------------------------
create or replace function public.update_appointment_services(
  p_appointment_id uuid,
  p_service_ids uuid[],
  p_allow_overlap boolean default false,
  p_expected_updated_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_business_id uuid;
  v_appt public.appointments%rowtype;
  v_new_end timestamptz;
  v_total_duration int;
  v_services jsonb;
  v_total numeric(12,2);
  v_deposit_amount numeric(12,2);
  v_deposit_snapshot jsonb;
  v_deposit_required boolean;
  v_paid numeric(12,2);
  v_new_status text;
  v_overlap jsonb;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if p_service_ids is null or coalesce(array_length(p_service_ids, 1), 0) = 0 then
    raise exception 'SERVICES_REQUIRED';
  end if;

  select a.* into v_appt
  from public.appointments a
  where a.id = p_appointment_id
  for update;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND';
  end if;
  v_business_id := v_appt.business_id;

  if not public.has_business_role(v_business_id, array['OWNER','ADMIN','STAFF']::business_role[]) then
    raise exception 'FORBIDDEN';
  end if;

  -- Optimistic concurrency: si el modal se abrió con datos viejos, avisar.
  if p_expected_updated_at is not null
     and v_appt.updated_at <> p_expected_updated_at then
    raise exception 'APPOINTMENT_STALE';
  end if;

  -- Solo turnos vivos. Cancelados, completados y rechazados no se editan.
  if v_appt.status not in ('PENDING','CONFIRMED','REQUIRES_DEPOSIT','DEPOSIT_EXPIRED') then
    raise exception 'STATUS_NOT_EDITABLE';
  end if;

  -- Snapshot de servicios NUEVOS desde services (misma fuente que la creación).
  select jsonb_agg(jsonb_build_object(
           'id', s.id, 'name', s.name, 'price', s.price, 'duration_minutes', s.duration_minutes
         ) order by s.name)
    , coalesce(sum(s.price), 0)
    , coalesce(sum(s.duration_minutes), 0)
  into v_services, v_total, v_total_duration
  from public.services s
  where s.business_id = v_business_id and s.id = any (p_service_ids);

  if v_services is null then
    raise exception 'SERVICE_NOT_FOUND';
  end if;

  -- Fin nuevo: el turno empieza igual; solo cambia cuánto dura.
  v_new_end := v_appt.start_at + (v_total_duration * interval '1 minute');

  -- solaparse con el rango nuevo (los turnos cancelados/rechazados/no-show
  -- no pisan, misma convención que create_public_appointment).
  select jsonb_agg(jsonb_build_object(
           'id', a2.id,
           'start_at', a2.start_at,
           'customer_name', a2.customer_name
         ))
    into v_overlap
  from public.appointments a2
  where a2.business_id = v_business_id
    and a2.id <> p_appointment_id
    and a2.status not in ('CANCELLED','REJECTED','EXPIRED','NO_SHOW')
    and tstzrange(a2.start_at, a2.end_at) &&
        tstzrange(v_appt.start_at, v_new_end);

  if v_overlap is not null and not coalesce(p_allow_overlap, false) then
    return jsonb_build_object('overlap', v_overlap);
  end if;

  -- Cuánto se pagó YA del turno: mp_payments approved (link MP) +
  -- manual_payments (efectivo/transferencia/postnet dados a mano).
  select
      coalesce((select sum(mp.amount) from public.mp_payments mp
                where mp.appointment_id = p_appointment_id and mp.status = 'approved'), 0)
    + coalesce((select sum(amount_paid) from public.manual_payments m
                where m.appointment_id = p_appointment_id), 0)
  into v_paid;

  -- Seña: si NO se pagó nada, se recalcula con servicios nuevos (igual que la
  -- creación). Si YA hay pagos, la seña queda congelada (solo cambia el resto).
  if coalesce(v_paid, 0) = 0 then
    select jsonb_agg(jsonb_build_object(
             'id', s.id, 'name', s.name, 'price', s.price, 'duration_minutes', s.duration_minutes,
             'deposit_mode', s.deposit_mode, 'deposit_percent', s.deposit_percent,
             'amount', round(s.price * s.deposit_percent / 100.0, 2)
           ))
      , coalesce(sum(round(s.price * s.deposit_percent / 100.0, 2)), 0)
      , bool_or(s.deposit_mode = 'mandatory')
    into v_deposit_snapshot, v_deposit_amount, v_deposit_required
    from public.services s
    where s.business_id = v_business_id
      and s.id = any (p_service_ids)
      and s.deposit_mode <> 'none';
  else
    v_deposit_snapshot := null;
    v_deposit_amount := null;
    v_deposit_required := false;
  end if;

  -- Estado nuevo: nunca volvemos a REQUIRES_DEPOSIT si ya hay plata arriba.
  if v_appt.status = 'DEPOSIT_EXPIRED' and coalesce(v_paid, 0) > 0 then
    v_new_status := 'CONFIRMED';
  elsif v_deposit_required and coalesce(v_paid, 0) = 0 then
    v_new_status := 'REQUIRES_DEPOSIT';
  else
    v_new_status := v_appt.status;
    if v_new_status = 'REQUIRES_DEPOSIT' and not v_deposit_required then
      v_new_status := 'PENDING';
    end if;
  end if;

  -- Swap atómico de los appointment_services (snapshot por turno; los pagos
  -- guardan su propio importe e historial, no se tocan).
  delete from public.appointment_services where appointment_id = p_appointment_id;
  insert into public.appointment_services
    (appointment_id, service_id, service_name, price, duration_minutes)
  select p_appointment_id, (e ->> 'id')::uuid, e ->> 'name',
         (e ->> 'price')::numeric, (e ->> 'duration_minutes')::int
  from jsonb_array_elements(v_services) as e;

  update public.appointments
  set end_at = v_new_end,
      status = v_new_status::appointment_status,
      deposit_amount = case when v_deposit_snapshot is null then deposit_amount else v_deposit_amount end,
      deposit_percent_snapshot = case when v_deposit_snapshot is null then deposit_percent_snapshot else v_deposit_snapshot end,
      hold_expires_at = case when v_new_status = 'REQUIRES_DEPOSIT'
                             then now() + interval '20 minutes'
                             else hold_expires_at end,
      updated_at = now()
  where id = p_appointment_id;

  return jsonb_build_object(
    'ok', true,
    'appointment_id', p_appointment_id,
    'total', v_total,
    'deposit_amount', v_deposit_amount,
    'deposit_required', v_deposit_required,
    'status', v_new_status,
    'end_at', v_new_end,
    'paid', coalesce(v_paid, 0),
    'overpay', greatest(0, coalesce(v_paid, 0) - v_total),
    'overlap', null
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 3) mark_refund_reintegrated: "Ya reintegré" — deja constancia histórica
--    para que el monto salga de la lista "a devolver" del cierre.
-- ---------------------------------------------------------------------------
create or replace function public.mark_refund_reintegrated(
  p_appointment_id uuid,
  p_amount numeric,
  p_reason text default 'other',
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_business_id uuid;
  v_uid uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  select business_id into v_business_id
  from public.appointments
  where id = p_appointment_id;
  if not found then
    raise exception 'APPOINTMENT_NOT_FOUND';
  end if;

  if not public.has_business_role(v_business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'FORBIDDEN';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'INVALID_AMOUNT';
  end if;

  insert into public.app_refunds (business_id, appointment_id, amount, reason, note, refunded_by)
  values (v_business_id, p_appointment_id, p_amount, p_reason, p_note, v_uid);

  return jsonb_build_object('ok', true, 'appointment_id', p_appointment_id, 'amount', p_amount);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4) get_business_cash_close: se mantiene la forma de retorno que ya consume
--    el front (crédito/débito/otros MP/efectivo con vuelto/transferencia +
--    unverified + pending "por cobrar") contra el esquema REAL, y se le suma
--    el bloque "to_refund":
--    * cancelled_paid: pagos de turnos CANCELLED del día (el cierre los
--      excluye — esa plata hay que devolverla o se pierde de la cuenta).
--    * overpay: sobrepagos de turnos VIVOS del día (pagado > servicios).
--    Ambos descuentan lo ya reintegrado (app_refunds).
-- ---------------------------------------------------------------------------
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
      + coalesce((select sum(amount_paid) from public.manual_payments m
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
      'pending', greatest(0, r.paid - coalesce(rf.total, 0) - greatest(0, r.paid - s.total)),
      'reason', 'Modificación a servicio más barato (saldo a favor)'
    ) as r
    from public.appointments a
    join lateral (
      select
        coalesce((select sum(mp.amount) from public.mp_payments mp
                  where mp.appointment_id = a.id and mp.status = 'approved'
                    and mp.kind in ('deposit','total')), 0)
      + coalesce((select sum(amount_paid) from public.manual_payments m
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
      and r.paid - coalesce(rf.total, 0) - greatest(0, r.paid - s.total) > 0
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

grant execute on function public.update_appointment_services(uuid, uuid[], boolean, timestamptz) to authenticated;
grant execute on function public.mark_refund_reintegrated(uuid, numeric, text, text) to authenticated;
