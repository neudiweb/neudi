-- 025_senas.sql
-- Fase A2 — Señas por servicio (plan-pagos.md v5 §4.3, §4.4, §4.5, §7).
-- - services: modo de seña + % + recargo de comisión MP por servicio.
-- - appointments: snapshot de seña, canal, estado de pago, hold de 1 hora.
-- - enum appointment_status += 'DEPOSIT_EXPIRED'.
-- - mp_payments: conciliación de pagos MP (RLS sin policies).
-- - create_public_appointment v3: nace REQUIRES_DEPOSIT con hold si algún
--   servicio es obligatorio; PENDING si es opcional o sin seña.
-- - RPCs: marcar seña pagada por transferencia (dueño), historial de pagos,
--   estado público del turno (para la página de reserva).
-- - Cron cada 5 min: hold vencido → DEPOSIT_EXPIRED + push al negocio.

-- 1. Seña por servicio --------------------------------------------------------
alter table public.services
  add column if not exists deposit_mode text not null default 'none'
    check (deposit_mode in ('none','optional','mandatory')),
  add column if not exists deposit_percent numeric(5,2)
    check (deposit_percent is null or (deposit_percent > 0 and deposit_percent <= 100)),
  add column if not exists deposit_charge_mp_fee boolean not null default true;

alter type public.appointment_status add value if not exists 'DEPOSIT_EXPIRED';

-- 2. Columnas de pago en appointments ----------------------------------------
alter table public.appointments
  add column if not exists deposit_amount numeric(12,2),
  add column if not exists deposit_percent_snapshot jsonb,
  add column if not exists deposit_channel text
    check (deposit_channel is null or deposit_channel in ('mp','transfer')),
  add column if not exists payment_status text not null default 'none'
    check (payment_status in ('none','pending','paid','manual_transfer','refunded','expired')),
  add column if not exists deposit_paid_at timestamptz,
  add column if not exists hold_expires_at timestamptz;

create index if not exists appointments_hold_expires_idx
  on public.appointments (hold_expires_at)
  where status = 'REQUIRES_DEPOSIT';

-- 3. mp_payments — conciliación (§4.5) ---------------------------------------
create table if not exists public.mp_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  appointment_id uuid references public.appointments(id) on delete cascade,
  kind text not null check (kind in ('deposit','subscription')),
  mp_payment_id bigint unique,
  amount numeric(12,2),
  status text,
  external_reference text,
  raw_payload jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists mp_payments_business_idx on public.mp_payments (business_id);
create index if not exists mp_payments_appointment_idx on public.mp_payments (appointment_id);
create index if not exists mp_payments_external_ref_idx on public.mp_payments (external_reference);

alter table public.mp_payments enable row level security;
-- SIN policies: solo service role y funciones SECURITY DEFINER.
revoke all on public.mp_payments from anon, authenticated;

-- 4. create_public_appointment v3 — seña + hold (§4.3) ------------------------
create or replace function public.create_public_appointment(p_business_slug text, p_service_ids text[], p_start_at timestamp with time zone, p_end_at timestamp with time zone, p_customer_name text, p_customer_phone text, p_customer_email text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_exclude_appointment_id uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_business_id uuid;
  v_timezone text;
  v_total_duration integer;
  v_total_price numeric(10,2);
  v_appointment_id uuid;
  v_customer_id uuid;
  v_exception_closed boolean;
  v_exception_start time;
  v_exception_end time;
  v_day_of_week integer;
  v_local_start timestamptz;
  v_local_end timestamptz;
  v_local_date date;
  v_lock_key bigint;
  v_fits_hours boolean;
  v_max_appointments integer := 1;
  v_current_slot_start timestamptz;
  v_current_slot_end timestamptz;
  v_appointments_at_point integer;
  v_deposit_snapshot jsonb := '[]'::jsonb;
  v_deposit_amount numeric(12,2) := 0;
  v_deposit_required boolean := false;
  v_hold_expires timestamptz;
BEGIN
  SELECT id, timezone INTO v_business_id, v_timezone
  FROM public.businesses WHERE slug = trim(p_business_slug) AND is_active = true LIMIT 1;
  IF v_business_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'BUSINESS_NOT_FOUND', 'message', 'Negocio no encontrado');
  END IF;
  -- No permitir turnos en el pasado
  IF p_start_at <= now() THEN
    RETURN jsonb_build_object('success', false, 'error', 'PAST_DATE', 'message', 'No se pueden crear turnos en fechas u horarios pasados');
  END IF;
  v_local_start := p_start_at AT TIME ZONE v_timezone;
  v_local_date := v_local_start::date;
  v_lock_key := hashtextextended(v_business_id::text || ':' || v_local_date::text, 0);
  PERFORM pg_advisory_xact_lock(v_lock_key);
  IF p_customer_name IS NULL OR trim(p_customer_name) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_CUSTOMER_NAME', 'message', 'El nombre es obligatorio');
  END IF;
  IF p_customer_phone IS NULL OR trim(p_customer_phone) = '' THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_CUSTOMER_PHONE', 'message', 'El telefono es obligatorio');
  END IF;
  SELECT COALESCE(SUM(s.duration_minutes), 0), COALESCE(SUM(s.price), 0)
  INTO v_total_duration, v_total_price
  FROM unnest(p_service_ids) AS sid(uuid)
  JOIN public.services s ON s.id = sid.uuid::uuid AND s.business_id = v_business_id AND s.is_active = true AND s.is_deleted = false;
  IF v_total_duration IS NULL OR v_total_duration <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'SERVICE_NOT_FOUND', 'message', 'Servicio no encontrado');
  END IF;
  IF (SELECT COUNT(*) FROM unnest(p_service_ids)) !=
     (SELECT COUNT(*) FROM unnest(p_service_ids) AS sid(uuid)
      JOIN public.services s ON s.id = sid.uuid::uuid AND s.business_id = v_business_id AND s.is_active = true AND s.is_deleted = false)
  THEN
    RETURN jsonb_build_object('success', false, 'error', 'SERVICE_NOT_FOUND', 'message', 'Uno o mas servicios no encontrados o inactivos');
  END IF;
  IF p_end_at <= p_start_at THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_TIME_RANGE', 'message', 'Rango horario invalido');
  END IF;
  v_local_start := p_start_at AT TIME ZONE v_timezone;
  v_local_end := p_end_at AT TIME ZONE v_timezone;
  v_local_date := v_local_start::date;
  IF v_local_end::date <> v_local_start::date THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_TIME_RANGE', 'message', 'El turno no puede atravesar la medianoche');
  END IF;
  SELECT is_closed, start_time, end_time INTO
    v_exception_closed, v_exception_start, v_exception_end
  FROM public.business_exceptions
  WHERE business_id = v_business_id AND date = v_local_date ORDER BY created_at DESC LIMIT 1;
  IF v_exception_closed = true THEN
    RETURN jsonb_build_object('success', false, 'error', 'BUSINESS_CLOSED', 'message', 'El negocio esta cerrado en esta fecha');
  END IF;
  v_day_of_week := extract(isodow FROM v_local_start)::integer;
  IF v_exception_start IS NOT NULL AND v_exception_end IS NOT NULL THEN
    IF v_local_start::time < v_exception_start OR v_local_end::time > v_exception_end THEN
      RETURN jsonb_build_object('success', false, 'error', 'OUTSIDE_HOURS', 'message', 'El horario seleccionado esta fuera del horario comercial');
    END IF;
  ELSE
    SELECT EXISTS (
      SELECT 1 FROM public.business_hours bh
      WHERE bh.business_id = v_business_id AND bh.day_of_week = v_day_of_week AND bh.is_active = true
        AND v_local_start::time >= bh.start_time AND v_local_end::time <= bh.end_time
    ) INTO v_fits_hours;
    IF NOT v_fits_hours THEN
      RETURN jsonb_build_object('success', false, 'error', 'OUTSIDE_HOURS', 'message', 'El horario seleccionado esta fuera del horario comercial');
    END IF;
  END IF;
  IF extract(minute FROM v_local_start)::integer % 15 <> 0 OR extract(second FROM v_local_start) <> 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'INVALID_SLOT', 'message', 'Los turnos comienzan cada 15 minutos');
  END IF;
  -- Get max_appointments for this day
  SELECT COALESCE(MAX(bh.max_appointments), 1) INTO v_max_appointments
  FROM public.business_hours bh
  WHERE bh.business_id = v_business_id AND bh.day_of_week = v_day_of_week AND bh.is_active = true;
  -- Check every 15-minute point within the proposed slot
  v_current_slot_start := v_local_start;
  WHILE v_current_slot_start < v_local_end LOOP
    v_current_slot_end := v_current_slot_start + '15 minutes'::interval;
    SELECT COUNT(*) INTO v_appointments_at_point
    FROM public.appointments a
    WHERE a.business_id = v_business_id
      AND a.status NOT IN ('CANCELLED', 'EXPIRED', 'REJECTED')
      AND a.id <> COALESCE(p_exclude_appointment_id, '00000000-0000-0000-0000-000000000000'::uuid)
      AND v_current_slot_start < a.end_at AND v_current_slot_end > a.start_at;
    IF v_appointments_at_point >= v_max_appointments THEN
      RETURN jsonb_build_object('success', false, 'error', 'SLOT_UNAVAILABLE', 'message', 'Este horario ya esta reservado');
    END IF;
    v_current_slot_start := v_current_slot_start + '15 minutes'::interval;
  END LOOP;
  -- Snapshot de seña: suma por servicio con seña != none (§4.3)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'service_id', s.id,
           'percent', s.deposit_percent,
           'amount', round(s.price * s.deposit_percent / 100.0, 2),
           'charge_fee', s.deposit_charge_mp_fee
         ) ORDER BY s.created_at), '[]'::jsonb),
         COALESCE(SUM(round(s.price * s.deposit_percent / 100.0, 2)), 0),
         bool_or(s.deposit_mode = 'mandatory')
  INTO v_deposit_snapshot, v_deposit_amount, v_deposit_required
  FROM unnest(p_service_ids) AS sid(uuid)
  JOIN public.services s ON s.id = sid.uuid::uuid
    AND s.business_id = v_business_id AND s.is_active = true AND s.is_deleted = false
  WHERE s.deposit_mode <> 'none';

  IF v_deposit_required THEN
    v_hold_expires := now() + interval '1 hour';
  END IF;

  v_customer_id := public.auto_find_or_create_customer(v_business_id, p_customer_name, p_customer_phone, p_customer_email);
  INSERT INTO public.appointments (
    business_id, service_id, customer_id, customer_name, customer_phone, customer_email,
    notes, start_at, end_at, status,
    deposit_amount, deposit_percent_snapshot, hold_expires_at
  ) VALUES (
    v_business_id,
    (SELECT sid::uuid FROM unnest(p_service_ids) AS sid(uuid) LIMIT 1),
    v_customer_id, trim(p_customer_name), trim(p_customer_phone), COALESCE(trim(p_customer_email), ''),
    COALESCE(trim(p_notes), ''), p_start_at, p_end_at,
    CASE WHEN v_deposit_required THEN 'REQUIRES_DEPOSIT'::appointment_status ELSE 'PENDING'::appointment_status END,
    CASE WHEN v_deposit_snapshot = '[]'::jsonb THEN NULL ELSE v_deposit_amount END,
    CASE WHEN v_deposit_snapshot = '[]'::jsonb THEN NULL ELSE v_deposit_snapshot END,
    v_hold_expires
  ) RETURNING id INTO v_appointment_id;
  INSERT INTO public.appointment_services (appointment_id, service_id, service_name, price, duration_minutes)
  SELECT v_appointment_id, sid.uuid::uuid, s.name, s.price, s.duration_minutes
  FROM unnest(p_service_ids) AS sid(uuid)
  JOIN public.services s ON s.id = sid.uuid::uuid;
  RETURN jsonb_build_object(
    'success', true, 'appointment_id', v_appointment_id::text,
    'total_duration', v_total_duration, 'total_price', v_total_price,
    'deposit_required', v_deposit_required,
    'deposit_amount', v_deposit_amount,
    'hold_expires_at', v_hold_expires,
    'message', 'Reserva creada exitosamente'
  );
END;
$$;

-- 5. Trigger turno nuevo: NO avisa si el turno nació sin pagar seña obligatoria
--    (decisión #6). El aviso del pago llega por el webhook (tipo deposit_paid).
create or replace function public.notify_new_appointment()
returns trigger
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_claims jsonb;
  v_role text;
  v_sub text;
  v_notify boolean;
  v_secret text;
begin
  v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_role := coalesce(v_claims->>'role', '');
  v_sub := coalesce(v_claims->>'sub', '');

  -- Solo notificar si el insert vino de una sesión ANÓNIMA (web pública).
  if v_role <> 'anon' or v_sub <> '' then
    return null;
  end if;

  -- Turnos con seña obligatoria no avisán hasta que el pago se confirme
  -- (decisión #6); el push "pago recibido" lo manda mp-webhook.
  if new.status = 'REQUIRES_DEPOSIT' then
    return null;
  end if;

  select notify_new_appointments into v_notify
  from public.businesses
  where id = new.business_id;

  if not coalesce(v_notify, false) then
    return null;
  end if;

  select webhook_secret into v_secret
  from public.push_webhook_config
  limit 1;

  if v_secret is null then
    return null;
  end if;

  perform net.http_post(
    url := 'https://xqywzrdxqxawrpkwfpgw.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-neudi-webhook-secret', v_secret
    ),
    body := jsonb_build_object(
      'business_id', new.business_id,
      'type', 'new_appointment',
      'appointment_id', new.id
    ),
    timeout_milliseconds := 10000
  );

  return null;
end;
$$;

-- 6. RPC: dueño confirma seña pagada por transferencia (§5.4).
--    Sirve para turnos PENDING, REQUIRES_DEPOSIT y hasta DEPOSIT_EXPIRED
--    (reactivación, decisión #2).
create or replace function public.mark_deposit_paid_by_transfer(p_appointment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_appt public.appointments%rowtype;
begin
  select * into v_appt from public.appointments where id = p_appointment_id;
  if not found then
    return jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Turno no encontrado');
  end if;

  if not has_business_role(v_appt.business_id, array['OWNER','ADMIN']::business_role[]) then
    return jsonb_build_object('success', false, 'error', 'FORBIDDEN', 'message', 'Solo el dueño o un administrador puede confirmar transferencias');
  end if;

  if v_appt.deposit_amount is null then
    return jsonb_build_object('success', false, 'error', 'NO_DEPOSIT', 'message', 'Este turno no tiene seña configurada');
  end if;

  if v_appt.payment_status in ('paid','manual_transfer') then
    return jsonb_build_object('success', false, 'error', 'ALREADY_PAID', 'message', 'La seña de este turno ya está marcada como paga');
  end if;

  if v_appt.status not in ('PENDING','REQUIRES_DEPOSIT','DEPOSIT_EXPIRED') then
    return jsonb_build_object('success', false, 'error', 'INVALID_STATUS', 'message', 'El turno no admite confirmar una transferencia');
  end if;

  update public.appointments
  set payment_status = 'manual_transfer',
      deposit_channel = 'transfer',
      deposit_paid_at = now(),
      status = 'CONFIRMED',
      updated_at = now()
  where id = p_appointment_id;

  return jsonb_build_object('success', true, 'message', 'Seña confirmada por transferencia');
end;
$$;

revoke all on function public.mark_deposit_paid_by_transfer(uuid) from public;
grant execute on function public.mark_deposit_paid_by_transfer(uuid) to authenticated;

-- 7. RPC: historial de pagos del turno (el front nunca lee mp_payments directo).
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
    select jsonb_agg(jsonb_build_object(
      'mp_payment_id', p.mp_payment_id,
      'kind', p.kind,
      'amount', p.amount,
      'status', p.status,
      'external_reference', p.external_reference,
      'created_at', p.created_at
    ) order by p.created_at)
    from public.mp_payments p
    where p.appointment_id = p_appointment_id
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_appointment_payment_history(uuid) from public;
grant execute on function public.get_appointment_payment_history(uuid) to authenticated;

-- 8. RPC público: estado del turno para la página de reserva (§6.3).
--    Devuelve SOLO datos del turno (el UUID es impracticable de adivinar).
create or replace function public.get_public_appointment_status(p_appointment_id uuid)
returns jsonb
language sql
security definer
set search_path = public
stable
as $$
  select jsonb_build_object(
    'status', a.status,
    'payment_status', a.payment_status,
    'deposit_amount', a.deposit_amount,
    'deposit_channel', a.deposit_channel,
    'hold_expires_at', a.hold_expires_at,
    'start_at', a.start_at
  )
  from public.appointments a
  where a.id = p_appointment_id;
$$;

revoke all on function public.get_public_appointment_status(uuid) from public;
grant execute on function public.get_public_appointment_status(uuid) to anon, authenticated;

-- 9. Cron cada 5 min: hold vencido → DEPOSIT_EXPIRED + push al negocio (§7).
create or replace function public.expire_unpaid_deposits()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row record;
  v_secret text;
  v_count integer := 0;
begin
  select webhook_secret into v_secret from public.push_webhook_config limit 1;
  if v_secret is null then
    v_secret := '';
  end if;

  for v_row in
    select id, business_id, customer_name
    from public.appointments
    where status = 'REQUIRES_DEPOSIT'
      and hold_expires_at is not null
      and hold_expires_at < now()
      and payment_status in ('none','pending')
    for update skip locked
  loop
    update public.appointments
    set status = 'DEPOSIT_EXPIRED',
        payment_status = 'expired',
        updated_at = now()
    where id = v_row.id;

    if v_secret <> '' then
      perform net.http_post(
        url := 'https://xqywzrdxqxawrpkwfpgw.supabase.co/functions/v1/send-push',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-neudi-webhook-secret', v_secret
        ),
        body := jsonb_build_object(
          'business_id', v_row.business_id,
          'type', 'deposit_expired',
          'appointment_id', v_row.id,
          'customer_name', v_row.customer_name
        ),
        timeout_milliseconds := 10000
      );
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- Agendar el cron (idempotente por nombre).
do $$
begin
  if not exists (select 1 from cron.job where jobname = 'neudi-expire-deposits') then
    perform cron.schedule(
      'neudi-expire-deposits',
      '*/5 * * * *',
      $cron$select public.expire_unpaid_deposits();$cron$
    );
  end if;
end;
$$;