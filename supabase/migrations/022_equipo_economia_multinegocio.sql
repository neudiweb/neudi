-- ============================================================
-- 022: Equipo (miembros) + Economía (facturación) + multi-negocio
--
-- 1. create_business_for_current_user: se quita el bloqueo que
--    impedía crear un negocio si ya pertenecías a uno. Una persona
--    puede ser STAFF del negocio A y Dueña/o del negocio B.
-- 2. Equipo: RPCs para listar, agregar (por email), cambiar rol y
--    quitar miembros. La gestión es solo del OWNER; la lista la ven
--    todos los miembros del negocio.
-- 3. Economía: get_business_revenue — solo OWNER y ADMIN.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Multi-negocio: quitar el check "User already belongs to a business"
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_business_for_current_user(
    p_name text,
    p_slug text,
    p_timezone text DEFAULT 'America/Argentina/Buenos_Aires'::text,
    p_currency text DEFAULT 'ARS'::text
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
    v_user_id uuid;
    v_business_id uuid;
begin
    v_user_id := auth.uid();
    if v_user_id is null then raise exception 'Not authenticated'; end if;
    -- (022) Ya no se bloquea: un usuario puede ser miembro de varios
    -- negocios (empleado en uno, dueño de otro).
    if trim(p_name) = '' then raise exception 'Business name is required'; end if;
    if trim(p_slug) = '' then raise exception 'Business slug is required'; end if;
    insert into public.businesses (name, slug, timezone, currency)
    values (trim(p_name), lower(trim(p_slug)), p_timezone, p_currency)
    returning id into v_business_id;
    insert into public.business_members (business_id, user_id, role)
    values (v_business_id, v_user_id, 'OWNER');
    return v_business_id;
end;
$function$;

-- ------------------------------------------------------------
-- 2a. Listar miembros del negocio (nombre + email + rol).
--     Visible para cualquier miembro del negocio.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_business_members(p_business_id uuid)
RETURNS TABLE(user_id uuid, full_name text, email text, role business_role, created_at timestamptz)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT
    bm.user_id,
    COALESCE(NULLIF(trim(p.full_name), ''), split_part(u.email, '@', 1), 'Usuario'),
    u.email,
    bm.role,
    bm.created_at
  FROM public.business_members bm
  JOIN auth.users u ON u.id = bm.user_id
  LEFT JOIN public.profiles p ON p.id = bm.user_id
  WHERE bm.business_id = p_business_id
    AND public.is_business_member(p_business_id)
  ORDER BY
    CASE bm.role WHEN 'OWNER' THEN 0 WHEN 'ADMIN' THEN 1 ELSE 2 END,
    COALESCE(NULLIF(trim(p.full_name), ''), u.email);
$function$;

-- ------------------------------------------------------------
-- 2b. Agregar miembro por email.
--     Solo OWNER. La persona YA debe tener cuenta en Neudi.
--     Roles permitidos al agregar: ADMIN o STAFF.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.add_business_member_by_email(
    p_business_id uuid,
    p_email text,
    p_role business_role
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
    v_caller uuid := auth.uid();
    v_target uuid;
    v_email text := lower(trim(p_email));
begin
    if v_caller is null then raise exception 'NOT_AUTHENTICATED'; end if;
    if not public.has_business_role(p_business_id, array['OWNER']::business_role[]) then
        raise exception 'NOT_OWNER';
    end if;
    if p_role not in ('ADMIN', 'STAFF') then raise exception 'INVALID_ROLE'; end if;
    if v_email = '' or v_email !~ '^[^@]+@[^@]+\.[^@]+$' then raise exception 'INVALID_EMAIL'; end if;

    select id into v_target
    from auth.users
    where lower(email) = v_email
    limit 1;
    if v_target is null then raise exception 'NO_ACCOUNT'; end if;

    if exists (
        select 1 from public.business_members
        where business_id = p_business_id and user_id = v_target
    ) then
        raise exception 'ALREADY_MEMBER';
    end if;

    insert into public.business_members (business_id, user_id, role)
    values (p_business_id, v_target, p_role);

    return jsonb_build_object(
        'user_id', v_target,
        'email', v_email,
        'full_name', (
            select COALESCE(NULLIF(trim(full_name), ''), split_part(v_email, '@', 1), 'Usuario')
            from public.profiles where id = v_target
        ),
        'role', p_role
    );
end;
$function$;

-- ------------------------------------------------------------
-- 2c. Cambiar rol de un miembro (ADMIN <-> STAFF).
--     Solo OWNER. No puede cambiarse el propio rol.
--     (Promover a OWNER / transferir propiedad: función futura.)
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_business_member_role(
    p_business_id uuid,
    p_member_user_id uuid,
    p_new_role business_role
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
    v_current business_role;
    v_owners_count int;
begin
    if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
    if not public.has_business_role(p_business_id, array['OWNER']::business_role[]) then
        raise exception 'NOT_OWNER';
    end if;
    if p_new_role not in ('ADMIN', 'STAFF') then raise exception 'INVALID_ROLE'; end if;
    if p_member_user_id = auth.uid() then raise exception 'CANNOT_CHANGE_SELF'; end if;

    select role into v_current
    from public.business_members
    where business_id = p_business_id and user_id = p_member_user_id;
    if v_current is null then raise exception 'NOT_MEMBER'; end if;

    -- Salvaguarda: nunca dejar al negocio sin dueño.
    if v_current = 'OWNER' then
        select count(*) into v_owners_count
        from public.business_members
        where business_id = p_business_id and role = 'OWNER';
        if v_owners_count <= 1 then raise exception 'LAST_OWNER'; end if;
    end if;

    update public.business_members
    set role = p_new_role
    where business_id = p_business_id and user_id = p_member_user_id;

    return jsonb_build_object('success', true);
end;
$function$;

-- ------------------------------------------------------------
-- 2d. Quitar un miembro del negocio.
--     Solo OWNER. No puede eliminarse a sí mismo ni al único OWNER.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.remove_business_member(
    p_business_id uuid,
    p_member_user_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
    v_target_role business_role;
    v_owners_count int;
begin
    if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
    if not public.has_business_role(p_business_id, array['OWNER']::business_role[]) then
        raise exception 'NOT_OWNER';
    end if;
    if p_member_user_id = auth.uid() then raise exception 'CANNOT_REMOVE_SELF'; end if;

    select role into v_target_role
    from public.business_members
    where business_id = p_business_id and user_id = p_member_user_id;
    if v_target_role is null then raise exception 'NOT_MEMBER'; end if;

    if v_target_role = 'OWNER' then
        select count(*) into v_owners_count
        from public.business_members
        where business_id = p_business_id and role = 'OWNER';
        if v_owners_count <= 1 then raise exception 'LAST_OWNER'; end if;
    end if;

    delete from public.business_members
    where business_id = p_business_id and user_id = p_member_user_id;

    return jsonb_build_object('success', true);
end;
$function$;

-- ------------------------------------------------------------
-- 3. Economía: facturación del negocio (OWNER + ADMIN).
--    Cuenta turnos CONFIRMED y COMPLETED con sus servicios.
-- ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_business_revenue(p_business_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
declare
    v_tz text;
    v_total numeric;
    v_count int;
    v_upcoming numeric;
    v_upcoming_count int;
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

    select jsonb_build_object(
        'total_revenue', coalesce(v_total, 0),
        'appointments_count', coalesce(v_count, 0),
        'avg_ticket', case when coalesce(v_count, 0) > 0 then round(v_total / v_count) else 0 end,
        'upcoming_revenue', coalesce(v_upcoming, 0),
        'upcoming_count', coalesce(v_upcoming_count, 0),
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
$function$;

-- ------------------------------------------------------------
-- Permisos: solo usuarios autenticados (las funciones ya chequean
-- auth.uid() y rol internamente).
-- ------------------------------------------------------------
REVOKE EXECUTE ON FUNCTION public.get_business_members(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_business_members(uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.add_business_member_by_email(uuid, text, business_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.add_business_member_by_email(uuid, text, business_role) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.update_business_member_role(uuid, uuid, business_role) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_business_member_role(uuid, uuid, business_role) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.remove_business_member(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.remove_business_member(uuid, uuid) TO authenticated;

REVOKE EXECUTE ON FUNCTION public.get_business_revenue(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_business_revenue(uuid) TO authenticated;