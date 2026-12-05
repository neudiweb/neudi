-- 021_mejoras_archivar_clientes_bloquear_pasado.sql
-- 1) Archivar clientes (soft delete) + reactivación automática al agendar de nuevo
-- 2) Prohibir turnos/reagendaciones en el pasado (validación por BD)
--    - slots pasados de hoy quedan no disponibles en get_available_slots
-- 3) Toggle "bloquear feriados" por negocio (front-only; la columna persiste la preferencia)

-- ============================================================================
-- 1. Columna archived_at en customers
-- ============================================================================
alter table public.customers
  add column if not exists archived_at timestamptz;

create index if not exists idx_customers_business_archived
  on public.customers (business_id, archived_at);

-- ============================================================================
-- 2. auto_find_or_create_customer: reactiva clientes archivados y refresca datos
-- ============================================================================
CREATE OR REPLACE FUNCTION public.auto_find_or_create_customer(p_business_id uuid, p_name text, p_phone text, p_email text)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_customer_id uuid;
BEGIN
    SELECT id INTO v_customer_id
    FROM public.customers
    WHERE business_id = p_business_id AND phone = p_phone LIMIT 1;
    IF v_customer_id IS NOT NULL THEN
        -- Si estaba archivado, reactivar; refrescar nombre/email con los datos más recientes
        UPDATE public.customers
        SET archived_at = NULL,
            name = trim(p_name),
            email = CASE WHEN p_email IS NOT NULL AND trim(p_email) <> '' THEN trim(p_email) ELSE email END
        WHERE id = v_customer_id;
        RETURN v_customer_id;
    END IF;
    INSERT INTO public.customers (business_id, name, phone, email)
    VALUES (p_business_id, trim(p_name), trim(p_phone), COALESCE(trim(p_email), ''))
    RETURNING id INTO v_customer_id;
    RETURN v_customer_id;
END;
$function$;

-- ============================================================================
-- 3. create_public_appointment: rechazo de reservas en el pasado
--    (cuerpo idéntico a la versión de 015 + guard PAST_DATE al inicio)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.create_public_appointment(p_business_slug text, p_service_ids text[], p_start_at timestamp with time zone, p_end_at timestamp with time zone, p_customer_name text, p_customer_phone text, p_customer_email text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_exclude_appointment_id uuid DEFAULT NULL::uuid)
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
  v_customer_id := public.auto_find_or_create_customer(v_business_id, p_customer_name, p_customer_phone, p_customer_email);
  INSERT INTO public.appointments (
    business_id, service_id, customer_id, customer_name, customer_phone, customer_email,
    notes, start_at, end_at, status
  ) VALUES (
    v_business_id,
    (SELECT sid::uuid FROM unnest(p_service_ids) AS sid(uuid) LIMIT 1),
    v_customer_id, trim(p_customer_name), trim(p_customer_phone), COALESCE(trim(p_customer_email), ''),
    COALESCE(trim(p_notes), ''), p_start_at, p_end_at, 'PENDING'
  ) RETURNING id INTO v_appointment_id;
  INSERT INTO public.appointment_services (appointment_id, service_id, service_name, price, duration_minutes)
  SELECT v_appointment_id, sid.uuid::uuid, s.name, s.price, s.duration_minutes
  FROM unnest(p_service_ids) AS sid(uuid)
  JOIN public.services s ON s.id = sid.uuid::uuid;
  RETURN jsonb_build_object(
    'success', true, 'appointment_id', v_appointment_id::text,
    'total_duration', v_total_duration, 'total_price', v_total_price,
    'message', 'Reserva creada exitosamente'
  );
END;
$$;

-- ============================================================================
-- 4. get_available_slots: los horarios que ya pasaron quedan no disponibles
--    (cuerpo idéntico a la versión de 015, con el guard de pasado en v_available)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.get_available_slots(p_business_slug text, p_service_ids text[], p_date text, p_exclude_appointment_id uuid DEFAULT NULL::uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  v_business_id uuid;
  v_timezone text;
  v_total_duration integer;
  v_slots jsonb := '[]'::jsonb;
  v_slot_start timestamptz;
  v_slot_end timestamptz;
  v_schedule_start time;
  v_schedule_end time;
  v_schedule_slot timestamp;
  v_schedule_end_ts timestamp;
  v_exception_closed boolean;
  v_exception_start time;
  v_exception_end time;
  v_day_of_week integer;
  v_has_exception boolean;
  v_max_appointments integer := 1;
  v_appointments_at_point integer;
  v_available boolean;
  v_current_slot_start timestamptz;
  v_current_slot_end timestamptz;
  v_max_point integer;
BEGIN
  SELECT id, timezone INTO v_business_id, v_timezone
  FROM public.businesses WHERE slug = trim(p_business_slug) LIMIT 1;
  IF v_business_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'BUSINESS_NOT_FOUND', 'message', 'Negocio no encontrado');
  END IF;
  SELECT COALESCE(SUM(s.duration_minutes), 0) INTO v_total_duration
  FROM (SELECT unnest(p_service_ids)::uuid) AS sid(uuid)
  JOIN public.services s ON s.id = sid.uuid
    AND s.business_id = v_business_id AND s.is_active = true AND s.is_deleted = false;
  IF v_total_duration IS NULL OR v_total_duration <= 0 THEN
    RETURN jsonb_build_object('success', false, 'error', 'SERVICE_NOT_FOUND', 'message', 'Servicio no encontrado');
  END IF;
  SELECT is_closed, start_time, end_time INTO
    v_exception_closed, v_exception_start, v_exception_end
  FROM public.business_exceptions
  WHERE business_id = v_business_id AND date = p_date::date
  ORDER BY created_at DESC LIMIT 1;
  IF v_exception_closed = true THEN
    RETURN jsonb_build_object('success', true, 'date', p_date, 'slots', '[]'::jsonb);
  END IF;
  v_day_of_week := extract(isodow FROM p_date::date)::integer;
  IF v_exception_start IS NOT NULL AND v_exception_end IS NOT NULL THEN
    v_schedule_start := v_exception_start;
    v_schedule_end := v_exception_end;
    v_has_exception := true;
  ELSE
    v_has_exception := false;
  END IF;
  FOR v_schedule_start, v_schedule_end IN
    SELECT start_time, end_time
    FROM public.business_hours
    WHERE business_id = v_business_id AND day_of_week = v_day_of_week AND is_active = true
    ORDER BY start_time
  LOOP
    IF v_has_exception AND v_schedule_start <> v_exception_start THEN
      CONTINUE;
    END IF;
    v_schedule_end_ts := (p_date || ' ' || v_schedule_end::text)::timestamp;
    v_schedule_slot := (p_date || ' ' || v_schedule_start::text)::timestamp;
    WHILE v_schedule_slot + (v_total_duration || ' minutes')::interval <= v_schedule_end_ts LOOP
      v_slot_start := v_schedule_slot AT TIME ZONE v_timezone;
      v_slot_end := v_slot_start + (v_total_duration || ' minutes')::interval;
      IF extract(minute FROM v_schedule_slot)::integer % 15 = 0 AND extract(second FROM v_schedule_slot) = 0 THEN
        -- Get max_appointments for this day
        SELECT COALESCE(MAX(bh.max_appointments), 1) INTO v_max_appointments
        FROM public.business_hours bh
        WHERE bh.business_id = v_business_id AND bh.day_of_week = v_day_of_week AND bh.is_active = true;
        -- Check every 15-minute point within the proposed slot to find the MAX concurrent count
        v_max_point := 0;
        v_current_slot_start := v_slot_start;
        WHILE v_current_slot_start < v_slot_end LOOP
          v_current_slot_end := v_current_slot_start + '15 minutes'::interval;
          SELECT COUNT(*) INTO v_appointments_at_point
          FROM public.appointments a
          WHERE a.business_id = v_business_id
            AND a.status NOT IN ('CANCELLED', 'EXPIRED', 'REJECTED')
            AND a.id <> COALESCE(p_exclude_appointment_id, '00000000-0000-0000-0000-000000000000'::uuid)
            AND v_current_slot_start < a.end_at AND v_current_slot_end > a.start_at;
          IF v_appointments_at_point > v_max_point THEN
            v_max_point := v_appointments_at_point;
          END IF;
          v_current_slot_start := v_current_slot_start + '15 minutes'::interval;
        END LOOP;
        -- Un slot que ya empezó (pasado) no está disponible
        v_available := (v_max_point < v_max_appointments) AND v_slot_start > now();
        v_slots := v_slots || jsonb_build_object('time', to_char(v_schedule_slot, 'HH24:MI'), 'available', v_available);
      END IF;
      v_schedule_slot := v_schedule_slot + '15 minutes'::interval;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('success', true, 'date', p_date, 'slots', v_slots);
END;
$$;

-- ============================================================================
-- 5. reschedule_appointment: rechazo de reagendaciones en el pasado
--    (cuerpo idéntico a la versión de 007 + guard PAST_DATE)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.reschedule_appointment(p_appointment_id uuid, p_new_start_at timestamptz, p_new_end_at timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
AS $$
DECLARE
    v_appointment RECORD;
    v_business_id uuid;
    v_timezone text;
    v_total_duration integer;
    v_local_start timestamp;
    v_local_end timestamp;
    v_local_date date;
    v_day_of_week integer;
    v_exception_closed boolean;
    v_exception_start time;
    v_exception_end time;
    v_has_business_hours boolean;
    v_lock_key bigint;
BEGIN
    IF p_appointment_id IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_APPOINTMENT_ID', DETAIL = 'ID de turno invalido';
    END IF;
    IF p_new_start_at IS NULL OR p_new_end_at IS NULL THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_TIME_RANGE', DETAIL = 'Fecha y hora nuevas son obligatorias';
    END IF;
    -- No permitir reagendar al pasado
    IF p_new_start_at <= now() THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'PAST_DATE', DETAIL = 'No se pueden reagendar a fechas u horarios pasados';
    END IF;
    SELECT a.*, b.id AS business_id, b.timezone AS timezone, COALESCE(SUM(aps.duration_minutes), 0) AS total_duration
    INTO v_appointment
    FROM public.appointments a
    JOIN public.businesses b ON b.id = a.business_id
    LEFT JOIN public.appointment_services aps ON aps.appointment_id = a.id
    WHERE a.id = p_appointment_id GROUP BY a.id, b.id, b.timezone;
    IF NOT FOUND THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'APPOINTMENT_NOT_FOUND', DETAIL = 'El turno no fue encontrado';
    END IF;
    v_business_id := v_appointment.business_id;
    v_timezone := v_appointment.timezone;
    v_total_duration := v_appointment.total_duration;
    IF v_appointment.status NOT IN ('PENDING', 'CONFIRMED') THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'STATUS_NOT_RESCHEDULABLE', DETAIL = 'Este turno ya no puede ser reagendado';
    END IF;
    IF p_new_end_at <= p_new_start_at THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_TIME_RANGE', DETAIL = 'Rango horario invalido';
    END IF;
    IF extract(epoch FROM (p_new_end_at - p_new_start_at))::integer <> v_total_duration * 60 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_DURATION', DETAIL = 'La duracion no coincide con los servicios del turno';
    END IF;
    v_local_start := p_new_start_at AT TIME ZONE v_timezone;
    v_local_end := p_new_end_at AT TIME ZONE v_timezone;
    v_local_date := v_local_start::date;
    IF v_local_end::date <> v_local_start::date THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_TIME_RANGE', DETAIL = 'El turno no puede atravesar la medianoche';
    END IF;
    v_day_of_week := extract(isodow FROM v_local_start)::integer;
    SELECT is_closed, start_time, end_time INTO
        v_exception_closed, v_exception_start, v_exception_end
    FROM public.business_exceptions
    WHERE business_id = v_business_id AND date = v_local_date ORDER BY created_at DESC LIMIT 1;
    IF v_exception_closed = true THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'BUSINESS_CLOSED', DETAIL = 'El negocio esta cerrado en esta fecha';
    END IF;
    IF v_exception_start IS NOT NULL AND v_exception_end IS NOT NULL THEN
        IF v_local_start::time < v_exception_start OR v_local_end::time > v_exception_end THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'OUTSIDE_HOURS', DETAIL = 'El horario seleccionado esta fuera del horario comercial';
        END IF;
    ELSE
        SELECT EXISTS (
            SELECT 1 FROM public.business_hours bh
            WHERE bh.business_id = v_business_id AND bh.day_of_week = v_day_of_week AND bh.is_active = true
              AND v_local_start::time >= bh.start_time AND v_local_end::time <= bh.end_time
        ) INTO v_has_business_hours;
        IF NOT v_has_business_hours THEN
            RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'OUTSIDE_HOURS', DETAIL = 'El horario seleccionado esta fuera del horario comercial';
        END IF;
    END IF;
    IF extract(minute FROM v_local_start)::integer % 15 <> 0 OR extract(second FROM v_local_start)::integer <> 0 THEN
        RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'INVALID_SLOT', DETAIL = 'Los turnos comienzan cada 15 minutos';
    END IF;
    v_lock_key := hashtextextended(v_business_id::text || ':' || v_local_date::text, 0);
    PERFORM pg_advisory_xact_lock(v_lock_key);
    IF EXISTS (
        SELECT 1 FROM public.appointments a
        WHERE a.business_id = v_business_id AND a.status NOT IN ('CANCELLED', 'EXPIRED', 'REJECTED')
          AND a.id <> p_appointment_id AND p_new_start_at < a.end_at AND p_new_end_at > a.start_at
    ) THEN
        RAISE EXCEPTION USING ERRCODE = '23P01', MESSAGE = 'SLOT_UNAVAILABLE', DETAIL = 'Este horario ya esta reservado';
    END IF;
    UPDATE public.appointments SET start_at = p_new_start_at, end_at = p_new_end_at, updated_at = now() WHERE id = p_appointment_id;
    RETURN jsonb_build_object('success', true, 'appointment_id', p_appointment_id::text, 'status', v_appointment.status, 'start_at', p_new_start_at, 'end_at', p_new_end_at, 'total_duration', v_total_duration, 'message', 'Turno reagendado exitosamente');
END;
$$;

-- ============================================================================
-- 6. Toggle "bloquear feriados" por negocio + RPC para miembros
-- ============================================================================
alter table public.businesses
  add column if not exists block_holidays boolean not null default false;

create or replace function public.set_business_block_holidays(
  p_business_id uuid,
  p_block boolean
) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_business_member(p_business_id) then
    raise exception 'No sos miembro de este negocio';
  end if;

  update public.businesses
  set block_holidays = p_block,
      updated_at = now()
  where id = p_business_id;
end;
$$;

grant execute on function public.set_business_block_holidays(uuid, boolean) to authenticated;