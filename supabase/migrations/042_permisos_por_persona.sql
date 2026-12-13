-- ============================================================
-- 042: Permisos por persona — título, teléfono y niveles por sección
--
--business_members gana 3 columnas aditivas (nada se borra):
--  - member_title:   cargo/título ficticio del miembro (solo display)
--  - member_phone:   teléfono de contacto (opcional)
--  - section_access: jsonb con el nivel por sección:
--      {"agenda":"full"|"read"|"hidden", "services":..., "clients":...,
--       "hours":..., "economy":...}
--    Clave ausente = "full" (default, nadie pierde acceso al migrar).
--
-- El enum viejo (OWNER/ADMIN/STAFF) sigue siendo el espejo de seguridad:
--   - full en ALGUNA sección  -> ADMIN
--   - todo read/hidden        -> STAFF
-- Las RPCs sensibles no se tocan.
-- ============================================================

alter table public.business_members
  add column if not exists member_title text,
  add column if not exists member_phone text,
  add column if not exists section_access jsonb not null default '{}'::jsonb;

comment on column public.business_members.member_title is 'Título/cargo ficticio del miembro (solo display)';
comment on column public.business_members.member_phone is 'Teléfono de contacto del miembro (opcional)';
comment on column public.business_members.section_access is 'Nivel de acceso por sección: {"agenda":"full"|"read"|"hidden", ...}';

-- True si el miembro tiene alguna sección accesible (no hidden).
-- OWNER siempre true. Sirve como espejo del enum para guardas futuras.
create or replace function public.is_full_access(p_business_id uuid, p_user_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select case when role = 'OWNER' then true
    else coalesce(section_access->>'agenda', 'full') <> 'hidden'
      or coalesce(section_access->>'services', 'full') <> 'hidden'
      or coalesce(section_access->>'clients', 'full') <> 'hidden'
      or coalesce(section_access->>'hours', 'full') <> 'hidden'
      or coalesce(section_access->>'economy', 'full') <> 'hidden'
  end
  from public.business_members
  where business_id = p_business_id and user_id = p_user_id;
$$;

-- Lista de equipo enriquecida (solo OWNER): incluye título, teléfono y permisos.
create or replace function public.get_team_members_v2(p_business_id uuid)
returns table(user_id uuid, full_name text, email text, role business_role,
              member_title text, member_phone text, section_access jsonb, created_at timestamptz)
language plpgsql stable security definer set search_path = public
as $$
declare
  v_role business_role;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;

  select bm.role into v_role from public.business_members bm
  where bm.business_id = p_business_id and bm.user_id = auth.uid();
  if v_role is null then raise exception 'NOT_MEMBER'; end if;
  if v_role <> 'OWNER' then raise exception 'NOT_OWNER'; end if;

  return query
    select m.user_id,
           coalesce(nullif(p.full_name, ''), u.email::text),
           u.email::text,
           m.role, m.member_title, m.member_phone, m.section_access, m.created_at
    from public.business_members m
    join public.profiles p on p.id = m.user_id
    join auth.users u on u.id = m.user_id
    where m.business_id = p_business_id
    order by m.created_at;
end;
$$;

-- Upsert de miembro (solo OWNER): crea o actualiza nombre/título/teléfono/permisos/rol.
-- p_role lo calcula el front como espejo: full en alguna sección -> ADMIN,
-- todo read/hidden -> STAFF. El front nunca manda OWNER acá.
create or replace function public.upsert_team_member(
    p_business_id uuid, p_email text, p_user_id uuid,
    p_full_name text,
    p_member_title text, p_member_phone text, p_section_access jsonb, p_role business_role
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  v_caller_role business_role;
  v_target uuid;
  v_sections jsonb;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;

  select bm.role into v_caller_role from public.business_members bm
  where bm.business_id = p_business_id and bm.user_id = auth.uid();
  if v_caller_role is null or v_caller_role <> 'OWNER' then raise exception 'NOT_OWNER'; end if;

  -- El email vive en auth.users, no en profiles.
  if p_email is not null and p_email <> '' then
    select u.id into v_target from auth.users u
    where lower(u.email) = lower(trim(p_email));
    if v_target is null then raise exception 'NO_ACCOUNT'; end if;
  else
    v_target := p_user_id;
  end if;
  if v_target is null then raise exception 'INVALID_EMAIL'; end if;

  -- Nunca tocar al OWNER del negocio.
  select bm.role into v_caller_role from public.business_members bm
  where bm.business_id = p_business_id and bm.user_id = v_target;
  if v_caller_role = 'OWNER' then raise exception 'CANNOT_MODIFY_OWNER'; end if;

  -- Nombre opcional: si viene no vacío, actualiza el perfil.
  if p_full_name is not null and trim(p_full_name) <> '' then
    update public.profiles set full_name = trim(p_full_name) where id = v_target;
  end if;

  -- Validar claves y valores de section_access.
  if p_section_access is not null then
    if (select count(*) from jsonb_object_keys(coalesce(p_section_access, '{}'::jsonb))) > 0 then
      if p_section_access - 'agenda' - 'services' - 'clients' - 'hours' - 'economy' - 'team' - 'settings' <> '{}'::jsonb then
        raise exception 'INVALID_SECTION';
      end if;
      if exists (
        select 1 from jsonb_object_keys(coalesce(p_section_access, '{}'::jsonb)) k(value)
        where coalesce(p_section_access->>k.value, '') not in ('full', 'read', 'hidden')
      ) then
        raise exception 'INVALID_SECTION';
      end if;
    end if;
    v_sections := p_section_access;
  else
    v_sections := '{}'::jsonb;
  end if;

  insert into public.business_members (business_id, user_id, role, member_title, member_phone, section_access)
  values (p_business_id, v_target, p_role,
          nullif(trim(coalesce(p_member_title, '')), ''),
          nullif(trim(coalesce(p_member_phone, '')), ''),
          v_sections)
  on conflict (business_id, user_id)
  do update set
    role = excluded.role,
    member_title = excluded.member_title,
    member_phone = excluded.member_phone,
    section_access = excluded.section_access;
end;
$$;

revoke execute on function public.is_full_access(uuid, uuid) from anon;
grant execute on function public.is_full_access(uuid, uuid) to authenticated;
revoke execute on function public.get_team_members_v2(uuid) from anon;
grant execute on function public.get_team_members_v2(uuid) to authenticated;
revoke execute on function public.upsert_team_member(uuid, text, uuid, text, text, text, jsonb, business_role) from anon;
grant execute on function public.upsert_team_member(uuid, text, uuid, text, text, text, jsonb, business_role) to authenticated;

-- ------------------------------------------------------------
-- get_user_businesses v4 — cada miembro ve sus propios
-- permisos (member_title + section_access).
-- ------------------------------------------------------------
drop function if exists public.get_user_businesses();

create function public.get_user_businesses()
returns table(business_id uuid, name text, slug text, plan text,
              product_code text, product_name text,
              is_active boolean, role business_role,
              has_access boolean, trial_until timestamptz,
              valid_until timestamptz, access_status text, price_ars numeric,
              member_title text, section_access jsonb)
language plpgsql
security definer
set search_path to 'public'
as $$
begin
    return query
    select
        b.id,
        b.name,
        b.slug,
        b.plan,
        b.product_code,
        p.name,
        b.is_active,
        bm.role,
        public.has_product_access(b.id, b.product_code),
        a.trial_until,
        a.valid_until,
        a.status,
        p.price_ars,
        bm.member_title,
        bm.section_access
    from public.business_members bm
    join public.businesses b on b.id = bm.business_id
    left join public.products p on p.code = b.product_code
    left join public.business_product_access a
      on a.business_id = b.id and a.product_code = b.product_code
    where bm.user_id = auth.uid()
    order by b.created_at desc;
end;
$$;

revoke execute on function public.get_user_businesses() from public;
grant execute on function public.get_user_businesses() to authenticated, anon;

-- ------------------------------------------------------------
-- Backfill: los STAFF actuales quedan con el equivalente a su
-- comportamiento viejo (agenda full, resto lectura, Economía oculta).
-- ADMIN/OWNER quedan con {} (= todo full, default).
-- ------------------------------------------------------------
update public.business_members
set section_access = '{"agenda":"full","services":"read","clients":"read","hours":"read","economy":"hidden","team":"read","settings":"read"}'::jsonb
where role = 'STAFF' and section_access = '{}'::jsonb;