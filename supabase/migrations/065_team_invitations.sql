-- ============================================================
-- 065_team_invitations.sql
-- Invitaciones de equipo: agregar un miembro NO da acceso al
-- toque — crea una invitación PENDIENTE que el invitado acepta
-- o rechaza desde un banner in-app (y recibe push si tiene
-- dispositivo suscripto). Además, baja voluntaria: leave_business().
--
-- Reutiliza: business_members (igual), push_webhook_config +
-- send-push (mismo patrón que 018/027), has_business_role.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Tabla team_invitations
-- ------------------------------------------------------------
create table if not exists public.team_invitations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  inviter_id uuid not null,
  invitee_user_id uuid not null,
  email text not null,
  full_name text not null default '',
  member_title text not null default '',
  member_phone text not null default '',
  role business_role not null,
  section_access jsonb,
  status text not null default 'pending'
    check (status in ('pending','accepted','rejected','cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists team_invitations_business_idx
  on public.team_invitations (business_id, status);
create index if not exists team_invitations_invitee_idx
  on public.team_invitations (invitee_user_id, status);

alter table public.team_invitations enable row level security;

-- Lectura: OWNER/ADMIN del negocio, y el invitado sus propias filas.
-- Escritura: SOLO vía RPCs security definer (sin policies de write).
drop policy if exists team_invitations_read_owner on public.team_invitations;
create policy team_invitations_read_owner on public.team_invitations
  for select using (
    public.has_business_role(business_id, array['OWNER','ADMIN']::business_role[])
  );

drop policy if exists team_invitations_read_invitee on public.team_invitations;
create policy team_invitations_read_invitee on public.team_invitations
  for select using (invitee_user_id = auth.uid());

-- ------------------------------------------------------------
-- 2. RPC: invitar (solo OWNER). Crea invitación pendiente,
--    NO toca business_members. Manda push best-effort al
--    invitado (por user_id; si no tiene dispositivo, no pasa).
-- ------------------------------------------------------------
create or replace function public.invite_team_member(
  p_business_id uuid,
  p_email text,
  p_full_name text,
  p_member_title text,
  p_member_phone text,
  p_role business_role,
  p_section_access jsonb
) returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_caller uuid := auth.uid();
  v_target uuid;
  v_email text := lower(trim(coalesce(p_email, '')));
  v_inv uuid;
  v_secret text;
  v_biz_name text;
begin
  if v_caller is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if not public.has_business_role(p_business_id, array['OWNER']::business_role[]) then
    raise exception 'NOT_OWNER';
  end if;
  if p_role not in ('ADMIN','STAFF') then raise exception 'INVALID_ROLE'; end if;
  if v_email = '' or v_email !~ '^[^@]+@[^@]+\.[^@]+$' then raise exception 'INVALID_EMAIL'; end if;

  select id into v_target from auth.users where lower(email) = v_email limit 1;
  if v_target is null then raise exception 'NO_ACCOUNT'; end if;
  if v_target = v_caller then raise exception 'CANNOT_INVITE_SELF'; end if;

  if exists (
    select 1 from public.business_members
    where business_id = p_business_id and user_id = v_target
  ) then
    raise exception 'ALREADY_MEMBER';
  end if;

  -- Re-invitar: cancela la pendiente anterior de la misma persona.
  update public.team_invitations
     set status = 'cancelled', updated_at = now()
   where business_id = p_business_id
     and invitee_user_id = v_target
     and status = 'pending';

  insert into public.team_invitations
    (business_id, inviter_id, invitee_user_id, email, full_name,
     member_title, member_phone, role, section_access)
  values
    (p_business_id, v_caller, v_target, v_email,
     trim(coalesce(p_full_name, '')),
     trim(coalesce(p_member_title, '')),
     trim(coalesce(p_member_phone, '')),
     p_role, p_section_access)
  returning id into v_inv;

  -- Push best-effort al invitado (por user_id en push_subscriptions).
  select webhook_secret into v_secret from public.push_webhook_config limit 1;
  if v_secret is not null and v_secret <> '' then
    select name into v_biz_name from public.businesses where id = p_business_id;
    perform net.http_post(
      url := 'https://ylpuhvwmtqjleyuaiglz.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-neudi-webhook-secret', v_secret
      ),
      body := jsonb_build_object(
        'business_id', p_business_id,
        'type', 'team_invite',
        'user_id', v_target,
        'invitation_id', v_inv,
        'business_name', coalesce(v_biz_name, 'Neudi')
      ),
      timeout_milliseconds := 10000
    );
  end if;

  return v_inv;
end;
$$;

-- ------------------------------------------------------------
-- 3. RPC: responder invitación (solo el invitado).
--    Aceptar: recién ahí inserta en business_members con los
--    permisos elegidos. Rechazar: status rejected, cero acceso.
-- ------------------------------------------------------------
create or replace function public.respond_team_invitation(
  p_invitation_id uuid,
  p_accept boolean
) returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v uuid := auth.uid();
  r public.team_invitations;
begin
  if v is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into r from public.team_invitations where id = p_invitation_id for update;
  if not found or r.invitee_user_id <> v then raise exception 'NOT_INVITED'; end if;
  if r.status <> 'pending' then raise exception 'INVITE_NOT_PENDING'; end if;

  if p_accept then
    if not exists (
      select 1 from public.business_members
      where business_id = r.business_id and user_id = v
    ) then
      insert into public.business_members
        (business_id, user_id, role, member_title, member_phone, section_access)
      values
        (r.business_id, v, r.role,
         nullif(trim(r.member_title), ''),
         nullif(trim(r.member_phone), ''),
         r.section_access);
    end if;
    update public.team_invitations set status = 'accepted', updated_at = now()
     where id = p_invitation_id;
  else
    update public.team_invitations set status = 'rejected', updated_at = now()
     where id = p_invitation_id;
  end if;
end;
$$;

-- ------------------------------------------------------------
-- 4. RPC: cancelar invitación pendiente (OWNER/ADMIN).
-- ------------------------------------------------------------
create or replace function public.cancel_team_invitation(p_invitation_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  r public.team_invitations;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into r from public.team_invitations where id = p_invitation_id;
  if not found then raise exception 'NOT_INVITED'; end if;
  if not public.has_business_role(r.business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'NOT_OWNER';
  end if;
  update public.team_invitations set status = 'cancelled', updated_at = now()
   where id = p_invitation_id and status = 'pending';
  if not found then raise exception 'INVITE_NOT_PENDING'; end if;
end;
$$;

-- ------------------------------------------------------------
-- 5. RPC: invitaciones pendientes del negocio (para la página
--    Equipo del OWNER/ADMIN).
-- ------------------------------------------------------------
create or replace function public.get_team_invitations(p_business_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v jsonb;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if not public.has_business_role(p_business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'NOT_OWNER';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id, 'email', i.email, 'full_name', i.full_name,
           'member_title', i.member_title, 'role', i.role,
           'created_at', i.created_at
         ) order by i.created_at desc), '[]'::jsonb)
    into v
    from public.team_invitations i
   where i.business_id = p_business_id and i.status = 'pending';
  return v;
end;
$$;

-- ------------------------------------------------------------
-- 6. RPC: invitaciones pendientes DIRIGIDAS a mí (banner).
--    Trae nombre del negocio, product_code (para saber a qué
--    interfaz entrar al aceptar) y nombre de quien invita.
-- ------------------------------------------------------------
create or replace function public.get_my_team_invitations()
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v jsonb;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', i.id,
           'business_id', i.business_id,
           'business_name', b.name,
           'product_code', b.product_code,
           'inviter_name', coalesce(nullif(u.raw_user_meta_data->>'full_name', ''), u.email),
           'member_title', i.member_title,
           'role', i.role,
           'created_at', i.created_at
         ) order by i.created_at desc), '[]'::jsonb)
    into v
    from public.team_invitations i
    join public.businesses b on b.id = i.business_id
    join auth.users u on u.id = i.inviter_id
   where i.invitee_user_id = auth.uid() and i.status = 'pending';
  return v;
end;
$$;

-- ------------------------------------------------------------
-- 7. RPC: baja voluntaria. Cualquier miembro (menos OWNER)
--    se borra su fila. El OWNER no puede salirse (usá
--    remove_business_member con otro owner o el borrado de cuenta).
-- ------------------------------------------------------------
create or replace function public.leave_business(p_business_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v uuid := auth.uid();
  v_role business_role;
begin
  if v is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select role into v_role from public.business_members
   where business_id = p_business_id and user_id = v;
  if not found then raise exception 'NOT_MEMBER'; end if;
  if v_role = 'OWNER' then raise exception 'LAST_OWNER'; end if;
  delete from public.business_members
   where business_id = p_business_id and user_id = v;
end;
$$;

-- ------------------------------------------------------------
-- 8. Permisos de ejecución
-- ------------------------------------------------------------
revoke execute on function public.invite_team_member(uuid, text, text, text, text, business_role, jsonb) from public, anon;
revoke execute on function public.respond_team_invitation(uuid, boolean) from public, anon;
revoke execute on function public.cancel_team_invitation(uuid) from public, anon;
revoke execute on function public.get_team_invitations(uuid) from public, anon;
revoke execute on function public.get_my_team_invitations() from public, anon;
revoke execute on function public.leave_business(uuid) from public, anon;

grant execute on function public.invite_team_member(uuid, text, text, text, text, business_role, jsonb) to authenticated;
grant execute on function public.respond_team_invitation(uuid, boolean) to authenticated;
grant execute on function public.cancel_team_invitation(uuid) to authenticated;
grant execute on function public.get_team_invitations(uuid) to authenticated;
grant execute on function public.get_my_team_invitations() to authenticated;
grant execute on function public.leave_business(uuid) to authenticated;