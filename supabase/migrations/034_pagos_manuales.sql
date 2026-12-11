-- 034: Pagos manuales (efectivo / transferencia) — registrar la plata real.
--
-- Hasta ahora la economía solo mostraba facturación TEÓRICA (precios de los
-- turnos CONFIRMED/COMPLETED). Con esta migración el dueño puede registrar
-- cobros reales desde el modal del turno:
--   - "Pagó con transferencia": confirma que el cliente ya transfirió
--     (seña, resto o total). Aplica el estado de seña pagada por
--     transferencia y reactiva turnos DEPOSIT_EXPIRED igual que
--     mark_deposit_paid_by_transfer.
--   - "Cobrar en efectivo": el dueño ingresa cuánto pagó el cliente y el
--     servidor calcula el vuelto. Admite pagos parciales.
--
-- Todo es aditivo: tabla nueva + RPC nueva + se amplían (sin cambiar su
-- contrato) get_appointment_payment_history y get_business_revenue para que
-- los cobros manuales aparezcan en el historial y en Economía.

-- 1. Tabla manual_payments ----------------------------------------------------
create table if not exists public.manual_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  appointment_id uuid not null references public.appointments(id) on delete cascade,
  method text not null check (method in ('cash','transfer')),
  amount_paid numeric(12,2) not null check (amount_paid > 0),
  change_amount numeric(12,2) not null default 0 check (change_amount >= 0),
  note text,
  collected_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists manual_payments_appointment_idx on public.manual_payments (appointment_id);
create index if not exists manual_payments_business_idx on public.manual_payments (business_id, created_at);

-- Sin policies directas: solo se accede vía funciones SECURITY DEFINER
-- (misma convención que mp_payments).
alter table public.manual_payments enable row level security;
revoke all on public.manual_payments from anon, authenticated;

-- 2. RPC: registrar un pago manual --------------------------------------------
-- Lógica de "cuánto debe":
--   total      = suma de appointment_services.price (snapshot v6)
--   mp_deposit = pagos MP aprobados kind 'deposit'
--   mp_total   = pagos MP aprobados kind 'total'
--   deposit    = si no hubo MP de seña pero payment_status in (paid,
--                manual_transfer), la seña se dio por paga (transferencia
--                confirmada a mano)
--   manual     = pagos manuales ya registrados
--   owed       = greatest(0, total − deposit − mp_total − manual)
create or replace function public.record_manual_payment(
  p_appointment_id uuid,
  p_method text,
  p_amount_paid numeric,
  p_settle_full boolean default false,
  p_note text default null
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
  v_change numeric;
  v_fully_paid boolean;
  v_remaining numeric;
begin
  if p_method is null or p_method not in ('cash','transfer') then
    return jsonb_build_object('success', false, 'error', 'INVALID_METHOD', 'message', 'Método de pago inválido');
  end if;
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

  -- El vuelto solo aplica en efectivo; en transferencia el dueño confirma
  -- que recibió (puede registrar el monto con descuento y saldar el turno).
  v_change := case when p_method = 'cash' then greatest(0, p_amount_paid - v_owed) else 0 end;
  v_fully_paid := p_settle_full or (v_paid + p_amount_paid) >= v_total;
  v_remaining := case when v_fully_paid then 0 else greatest(0, v_total - v_paid - p_amount_paid) end;

  insert into public.manual_payments (business_id, appointment_id, method, amount_paid, change_amount, note, collected_by)
  values (v_appt.business_id, p_appointment_id, p_method, p_amount_paid, v_change, p_note, auth.uid());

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
    'message', case when v_fully_paid then 'Pago registrado' else 'Pago parcial registrado' end
  );
end;
$$;

revoke all on function public.record_manual_payment(uuid, text, numeric, boolean, text) from public;
grant execute on function public.record_manual_payment(uuid, text, numeric, boolean, text) to authenticated;

-- 3. Historial de pagos: sumar los pagos manuales -----------------------------
-- Mismo contrato de antes (mp_payment_id, kind, amount, status,
-- external_reference, created_at); los manuales entran con mp_payment_id
-- null, kind 'cash'/'transfer', status 'approved' y un extra 'change'.
create or replace function public.get_appointment_payment_history(p_appointment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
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
          'kind', case when m.method = 'cash' then 'cash' else 'transfer' end,
          'amount', m.amount_paid,
          'status', 'approved',
          'external_reference', null,
          'change', m.change_amount,
          'created_at', m.created_at
        ) as row,
        m.created_at
      from public.manual_payments m
      where m.appointment_id = p_appointment_id
    ) u
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_appointment_payment_history(uuid) from public;
grant execute on function public.get_appointment_payment_history(uuid) to authenticated;

-- 4. Economía: cobrar de verdad ------------------------------------------------
-- Se agregan claves nuevas al resultado (el contrato existente no cambia):
--   collected_revenue     — MP aprobado + pagos manuales (histórico)
--   collected_by_month    — lo mismo, mes a mes (ventana de 6 meses)
create or replace function public.get_business_revenue(p_business_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $$
declare
    v_tz text;
    v_total numeric;
    v_count int;
    v_upcoming numeric;
    v_upcoming_count int;
    v_collected numeric;
    v_result jsonb;
begin
    if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
    if not public.has_business_role(p_business_id, array['OWNER', 'ADMIN']::business_role[]) then
        raise exception 'NOT_AUTHORIZED';
    end if;

    select coalesce(timezone, 'America/Argentina/Buenos_Aires') into v_tz
    from public.businesses where id = p_business_id;

    -- Total (turnos confirmados + completados, todas las fechas)
    select coalesce(sum(svc.price), 0)::numeric, count(distinct a.id)::int
    into v_total, v_count
    from public.appointments a
    join public.appointment_services svc on svc.appointment_id = a.id
    where a.business_id = p_business_id
      and a.status in ('CONFIRMED', 'COMPLETED');

    -- Próximos (a futuro)
    select coalesce(sum(svc.price), 0)::numeric, count(distinct a.id)::int
    into v_upcoming, v_upcoming_count
    from public.appointments a
    join public.appointment_services svc on svc.appointment_id = a.id
    where a.business_id = p_business_id
      and a.status in ('CONFIRMED', 'COMPLETED')
      and a.start_at >= now();

    -- Cobrado de verdad: pagos MP aprobados + pagos manuales (efectivo /
    -- transferencia). Es plata efectivamente recibida, no facturación teórica.
    select coalesce(sum(x.amt), 0)::numeric into v_collected
    from (
        select sum(p.amount) as amt
        from public.mp_payments p
        where p.business_id = p_business_id and p.status = 'approved'
        union all
        select sum(m.amount_paid) as amt
        from public.manual_payments m
        where m.business_id = p_business_id
    ) x;

    select jsonb_build_object(
        'total_revenue', coalesce(v_total, 0),
        'appointments_count', coalesce(v_count, 0),
        'avg_ticket', case when coalesce(v_count, 0) > 0 then round(v_total / v_count) else 0 end,
        'upcoming_revenue', coalesce(v_upcoming, 0),
        'upcoming_count', coalesce(v_upcoming_count, 0),
        'collected_revenue', coalesce(v_collected, 0),
        'collected_by_month', (
            select coalesce(jsonb_agg(row_to_json(cm)::jsonb), '[]'::jsonb)
            from (
                select
                    to_char(months.month, 'YYYY-MM') as month_key,
                    coalesce(sum(x.amt), 0)::numeric as amount
                from generate_series(
                    date_trunc('month', (now() at time zone v_tz)) - interval '5 months',
                    date_trunc('month', (now() at time zone v_tz)),
                    interval '1 month'
                ) as months(month)
                left join (
                    select date_trunc('month', p.created_at at time zone v_tz) as m, p.amount as amt
                    from public.mp_payments p
                    where p.business_id = p_business_id and p.status = 'approved'
                    union all
                    select date_trunc('month', m2.created_at at time zone v_tz) as m, m2.amount_paid as amt
                    from public.manual_payments m2
                    where m2.business_id = p_business_id
                ) x on x.m = months.month
                group by months.month
                order by months.month
            ) cm
        ),
        'by_month', (
            select coalesce(jsonb_agg(row_to_json(m)::jsonb), '[]'::jsonb)
            from (
                select
                    to_char(months.month, 'YYYY-MM') as month_key,
                    coalesce(sum(svc.price), 0)::numeric as revenue,
                    count(distinct a.id)::int as appointments_count
                from generate_series(
                    date_trunc('month', (now() at time zone v_tz)) - interval '5 months',
                    date_trunc('month', (now() at time zone v_tz)),
                    interval '1 month'
                ) as months(month)
                left join public.appointments a
                  on a.business_id = p_business_id
                 and a.status in ('CONFIRMED', 'COMPLETED')
                 and date_trunc('month', a.start_at at time zone v_tz) = months.month
                left join public.appointment_services svc on svc.appointment_id = a.id
                group by months.month
                order by months.month
            ) m
        ),
        'by_service', (
            select coalesce(jsonb_agg(row_to_json(s)::jsonb ORDER BY s.revenue DESC), '[]'::jsonb)
            from (
                select
                    coalesce(nullif(trim(svc.service_name), ''), serv.name, 'Servicio') as name,
                    coalesce(sum(svc.price), 0)::numeric as revenue,
                    count(*)::int as times_booked
                from public.appointment_services svc
                join public.appointments a on a.id = svc.appointment_id
                left join public.services serv on serv.id = svc.service_id
                where a.business_id = p_business_id
                  and a.status in ('CONFIRMED', 'COMPLETED')
                group by coalesce(nullif(trim(svc.service_name), ''), serv.name, 'Servicio')
            ) s
        )
    ) into v_result;

    return v_result;
end;
$$;