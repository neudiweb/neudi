-- ============================================================================
-- 029: corrección definitiva del timezone en grilla y creación de turnos
-- ============================================================================
-- Convención REAL de los datos (verificada empíricamente, dic 2026):
-- start_at/end_at se guardan como INSTANTES VERDADEROS (UTC). Un turno de
-- las 10:00 (hora de Buenos Aires, UTC-3) se guarda como 13:00+00.
-- Evidencia: los 5 lotes históricos de turnos de neudiweb tienen horas
-- guardadas entre 12:00 y 20:59+00 (= 09:00–17:59 local) y NINGUNA antes
-- de 12:00+00. Esta migración NO modifica datos ni estructura: solo estas
-- dos funciones.
--
-- Bugs que corrige:
--
-- 1) get_available_slots (versión de 028, aplicada directo a la BD sin
--    registro): asumía que los datos se guardaban como "wall-clock"
--    (hora local con +00) y comparaba los puntos de la grilla (hora local
--    ingenua) contra los dígitos UTC de start_at/end_at
--    → desfasaje de 3 horas.
--    Test discriminante (sábado 2026-12-12, máx=1, turnos reales a las
--    10:00–10:30 locales): la grilla marcaba OCUPADO 12:15–13:15 y LIBRE
--    09:15–10:15, exactamente corrido 3 horas.
--
-- 2) create_public_appointment (025 v3): v_local_start/v_local_end son
--    timestamptz y reciben `p_start_at AT TIME ZONE tz` (un timestamp
--    ingenuo); al asignarse, PostgreSQL los re-castéa con el timezone de
--    sesión (UTC), así que el loop de solapamiento comparaba hora local
--    contra instantes verdaderos → mismo desfasaje de 3 horas (rechazaba
--    horarios libres y aceptaba horarios ocupados).
--
-- Fix: comparar SIEMPRE instantes verdaderos.
-- - Grilla: cada punto de 15 min se convierte a timestamptz con
--   (punto AT TIME ZONE tz) y se compara directo contra a.start_at/end_at.
-- - Creación: el loop de conflictos recorre p_start_at/p_end_at
--   (timestamptz) directamente. La validación de horario comercial sigue
--   usando la hora local, ahora en variables timestamp ingenuas (igual
--   que reschedule_appointment, que ya era correcto y no se toca).
-- ============================================================================

-- 1. Grilla: comparación en instantes verdaderos ------------------------------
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
  v_point_start timestamp;
  v_point_end timestamp;
  v_max_point integer;
  v_local_now timestamp;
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
  -- Hora local actual (para descartar slots que ya pasaron).
  v_local_now := (now() AT TIME ZONE v_timezone);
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
      IF extract(minute FROM v_schedule_slot)::integer % 15 = 0 AND extract(second FROM v_schedule_slot) = 0 THEN
        SELECT COALESCE(MAX(bh.max_appointments), 1) INTO v_max_appointments
        FROM public.business_hours bh
        WHERE bh.business_id = v_business_id AND bh.day_of_week = v_day_of_week AND bh.is_active = true;
        -- Contar concurrentes en cada punto de 15 min del slot propuesto.
        -- Comparación en instantes verdaderos: el punto (hora local ingenua)
        -- se convierte a timestamptz con (punto AT TIME ZONE tz) y se compara
        -- directo contra start_at/end_at guardados.
        v_max_point := 0;
        v_point_start := v_schedule_slot;
        WHILE v_point_start < v_schedule_slot + (v_total_duration || ' minutes')::interval LOOP
          v_point_end := v_point_start + '15 minutes'::interval;
          SELECT COUNT(*) INTO v_appointments_at_point
          FROM public.appointments a
          WHERE a.business_id = v_business_id
            AND a.status NOT IN ('CANCELLED', 'EXPIRED', 'REJECTED')
            AND a.id <> COALESCE(p_exclude_appointment_id, '00000000-0000-0000-0000-000000000000'::uuid)
            AND (v_point_start AT TIME ZONE v_timezone) < a.end_at
            AND (v_point_end AT TIME ZONE v_timezone) > a.start_at;
          IF v_appointments_at_point > v_max_point THEN
            v_max_point := v_appointments_at_point;
          END IF;
          v_point_start := v_point_start + '15 minutes'::interval;
        END LOOP;
        -- Un slot que ya empezó (pasado en hora local) no está disponible.
        v_available := (v_max_point < v_max_appointments) AND v_schedule_slot > v_local_now;
        v_slots := v_slots || jsonb_build_object('time', to_char(v_schedule_slot, 'HH24:MI'), 'available', v_available);
      END IF;
      v_schedule_slot := v_schedule_slot + '15 minutes'::interval;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('success', true, 'date', p_date, 'slots', v_slots);
END;
$$;

-- 2. Creación: loop de conflictos sobre instantes verdaderos ------------------
create or replace function public.create_public_appointment(p_business_slug text, p_service_ids text[], p_start_at timestamp with time zone, p_end_at timestamp with time zone, p_customer_name text, p_customer_phone text, p_customer_email text DEFAULT NULL::text, p_notes text DEFAULT NULL::text, p_exclude_appointment_id uuid DEFAULT NULL::uuid)
returns jsonb
language plpgsql
security definer
as $$
declare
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
  -- Hora local ingenua (wall-clock) para validar horario comercial / día /
  -- medianoche / múltiplos de 15 min. MISMA convención que
  -- reschedule_appointment. NO se usa para comparar contra turnos.
  v_local_start timestamp;
  v_local_end timestamp;
  v_local_date date;
  v_lock_key bigint;
  v_fits_hours boolean;
  v_max_appointments integer := 1;
  -- El loop de conflictos recorre instantes verdaderos (timestamptz).
  v_current_slot_start timestamptz;
  v_current_slot_end timestamptz;
  v_appointments_at_point integer;
  v_deposit_snapshot jsonb := '[]'::jsonb;
  v_deposit_amount numeric(12,2) := 0;
  v_deposit_required boolean := false;
  v_hold_expires timestamptz;
begin
  select id, timezone into v_business_id, v_timezone
  from public.businesses where slug = trim(p_business_slug) and is_active = true limit 1;
  if v_business_id is null then
    return jsonb_build_object('success', false, 'error', 'BUSINESS_NOT_FOUND', 'message', 'Negocio no encontrado');
  end if;
  -- No permitir turnos en el pasado
  if p_start_at <= now() then
    return jsonb_build_object('success', false, 'error', 'PAST_DATE', 'message', 'No se pueden crear turnos en fechas u horarios pasados');
  end if;
  v_local_start := p_start_at at time zone v_timezone;
  v_local_date := v_local_start::date;
  v_lock_key := hashtextextended(v_business_id::text || ':' || v_local_date::text, 0);
  perform pg_advisory_xact_lock(v_lock_key);
  if p_customer_name is null or trim(p_customer_name) = '' then
    return jsonb_build_object('success', false, 'error', 'INVALID_CUSTOMER_NAME', 'message', 'El nombre es obligatorio');
  end if;
  if p_customer_phone is null or trim(p_customer_phone) = '' then
    return jsonb_build_object('success', false, 'error', 'INVALID_CUSTOMER_PHONE', 'message', 'El telefono es obligatorio');
  end if;
  select coalesce(sum(s.duration_minutes), 0), coalesce(sum(s.price), 0)
  into v_total_duration, v_total_price
  from unnest(p_service_ids) as sid(uuid)
  join public.services s on s.id = sid.uuid::uuid and s.business_id = v_business_id and s.is_active = true and s.is_deleted = false;
  if v_total_duration is null or v_total_duration <= 0 then
    return jsonb_build_object('success', false, 'error', 'SERVICE_NOT_FOUND', 'message', 'Servicio no encontrado');
  end if;
  if (select count(*) from unnest(p_service_ids)) !=
     (select count(*) from unnest(p_service_ids) as sid(uuid)
      join public.services s on s.id = sid.uuid::uuid and s.business_id = v_business_id and s.is_active = true and s.is_deleted = false)
  then
    return jsonb_build_object('success', false, 'error', 'SERVICE_NOT_FOUND', 'message', 'Uno o mas servicios no encontrados o inactivos');
  end if;
  if p_end_at <= p_start_at then
    return jsonb_build_object('success', false, 'error', 'INVALID_TIME_RANGE', 'message', 'Rango horario invalido');
  end if;
  v_local_start := p_start_at at time zone v_timezone;
  v_local_end := p_end_at at time zone v_timezone;
  v_local_date := v_local_start::date;
  if v_local_end::date <> v_local_start::date then
    return jsonb_build_object('success', false, 'error', 'INVALID_TIME_RANGE', 'message', 'El turno no puede atravesar la medianoche');
  end if;
  select is_closed, start_time, end_time into
    v_exception_closed, v_exception_start, v_exception_end
  from public.business_exceptions
  where business_id = v_business_id and date = v_local_date order by created_at desc limit 1;
  if v_exception_closed = true then
    return jsonb_build_object('success', false, 'error', 'BUSINESS_CLOSED', 'message', 'El negocio esta cerrado en esta fecha');
  end if;
  v_day_of_week := extract(isodow from v_local_start)::integer;
  if v_exception_start is not null and v_exception_end is not null then
    if v_local_start::time < v_exception_start or v_local_end::time > v_exception_end then
      return jsonb_build_object('success', false, 'error', 'OUTSIDE_HOURS', 'message', 'El horario seleccionado esta fuera del horario comercial');
    end if;
  else
    select exists (
      select 1 from public.business_hours bh
      where bh.business_id = v_business_id and bh.day_of_week = v_day_of_week and bh.is_active = true
        and v_local_start::time >= bh.start_time and v_local_end::time <= bh.end_time
    ) into v_fits_hours;
    if not v_fits_hours then
      return jsonb_build_object('success', false, 'error', 'OUTSIDE_HOURS', 'message', 'El horario seleccionado esta fuera del horario comercial');
    end if;
  end if;
  if extract(minute from v_local_start)::integer % 15 <> 0 or extract(second from v_local_start) <> 0 then
    return jsonb_build_object('success', false, 'error', 'INVALID_SLOT', 'message', 'Los turnos comienzan cada 15 minutos');
  end if;
  -- Get max_appointments for this day
  select coalesce(max(bh.max_appointments), 1) into v_max_appointments
  from public.business_hours bh
  where bh.business_id = v_business_id and bh.day_of_week = v_day_of_week and bh.is_active = true;
  -- Check every 15-minute point within the proposed slot.
  -- Instantes verdaderos: se recorre p_start_at/p_end_at (timestamptz) y se
  -- compara directo contra start_at/end_at guardados (misma convención).
  v_current_slot_start := p_start_at;
  while v_current_slot_start < p_end_at loop
    v_current_slot_end := v_current_slot_start + '15 minutes'::interval;
    select count(*) into v_appointments_at_point
    from public.appointments a
    where a.business_id = v_business_id
      and a.status not in ('CANCELLED', 'EXPIRED', 'REJECTED')
      and a.id <> coalesce(p_exclude_appointment_id, '00000000-0000-0000-0000-000000000000'::uuid)
      and v_current_slot_start < a.end_at and v_current_slot_end > a.start_at;
    if v_appointments_at_point >= v_max_appointments then
      return jsonb_build_object('success', false, 'error', 'SLOT_UNAVAILABLE', 'message', 'Este horario ya esta reservado');
    end if;
    v_current_slot_start := v_current_slot_start + '15 minutes'::interval;
  end loop;
  -- Snapshot de seña (§4.3): suma por servicio con seña != none
  select coalesce(jsonb_agg(jsonb_build_object(
           'service_id', s.id,
           'percent', s.deposit_percent,
           'amount', round(s.price * s.deposit_percent / 100.0, 2),
           'charge_fee', s.deposit_charge_mp_fee
         ) order by s.created_at), '[]'::jsonb),
         coalesce(sum(round(s.price * s.deposit_percent / 100.0, 2)), 0),
         bool_or(s.deposit_mode = 'mandatory')
  into v_deposit_snapshot, v_deposit_amount, v_deposit_required
  from unnest(p_service_ids) as sid(uuid)
  join public.services s on s.id = sid.uuid::uuid
    and s.business_id = v_business_id and s.is_active = true and s.is_deleted = false
  where s.deposit_mode <> 'none';

  if v_deposit_required then
    v_hold_expires := now() + interval '1 hour';
  end if;

  v_customer_id := public.auto_find_or_create_customer(v_business_id, p_customer_name, p_customer_phone, p_customer_email);
  insert into public.appointments (
    business_id, service_id, customer_id, customer_name, customer_phone, customer_email,
    notes, start_at, end_at, status,
    deposit_amount, deposit_percent_snapshot, hold_expires_at
  ) values (
    v_business_id,
    (select sid::uuid from unnest(p_service_ids) as sid(uuid) limit 1),
    v_customer_id, trim(p_customer_name), trim(p_customer_phone), coalesce(trim(p_customer_email), ''),
    coalesce(trim(p_notes), ''), p_start_at, p_end_at,
    case when v_deposit_required then 'REQUIRES_DEPOSIT'::appointment_status else 'PENDING'::appointment_status end,
    case when v_deposit_snapshot = '[]'::jsonb then null else v_deposit_amount end,
    case when v_deposit_snapshot = '[]'::jsonb then null else v_deposit_snapshot end,
    v_hold_expires
  ) returning id into v_appointment_id;
  insert into public.appointment_services (appointment_id, service_id, service_name, price, duration_minutes)
  select v_appointment_id, sid.uuid::uuid, s.name, s.price, s.duration_minutes
  from unnest(p_service_ids) as sid(uuid)
  join public.services s on s.id = sid.uuid::uuid;
  return jsonb_build_object(
    'success', true, 'appointment_id', v_appointment_id::text,
    'total_duration', v_total_duration, 'total_price', v_total_price,
    'deposit_required', v_deposit_required,
    'deposit_amount', v_deposit_amount,
    'hold_expires_at', v_hold_expires,
    'message', 'Reserva creada exitosamente'
  );
end;
$$;