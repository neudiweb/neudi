-- ============================================================
-- 066_tareas.sql
-- To-do list por negocio (Agenda y Almacenes): 3 solapas
-- (Pendientes / En progreso·Revisión / Finalizadas), tareas
-- rutinarias con cadencia que se regeneran al completarlas,
-- asignación (sin asignar = abierta, la toma quien sea) y
-- revisión opcional del jefe o una persona puntual.
--
-- Regla de movimiento: una tarea asignada SOLO la mueven el
-- que la creó y el OWNER; las abiertas las mueve cualquiera.
-- ============================================================

create type public.todo_status as enum ('pendiente', 'en_progreso', 'revision', 'finalizada');
create type public.todo_cadence as enum ('diaria', 'semanal', 'mensual');

create table if not exists public.todos (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  title text not null,
  description text not null default '',
  assignee_user_id uuid,
  needs_review boolean not null default false,
  reviewer_user_id uuid,
  status todo_status not null default 'pendiente',
  is_routine boolean not null default false,
  routine_cadence todo_cadence not null default 'semanal',
  last_completed_at timestamptz,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists todos_business_idx on public.todos (business_id, status);
create index if not exists todos_assignee_idx on public.todos (assignee_user_id);

alter table public.todos enable row level security;

-- Lectura: todo miembro del negocio.
drop policy if exists todos_read on public.todos;
create policy todos_read on public.todos
  for select using (public.is_business_member(business_id));

-- Borrado: el que la creó o el OWNER. (Alta/estado: solo vía RPCs.)
drop policy if exists todos_delete on public.todos;
create policy todos_delete on public.todos
  for delete using (
    created_by = auth.uid()
    or public.has_business_role(business_id, array['OWNER']::business_role[])
  );

-- ------------------------------------------------------------
-- RPCs
-- ------------------------------------------------------------

create or replace function public.create_todo(
  p_business_id uuid,
  p_title text,
  p_description text,
  p_assignee_user_id uuid,
  p_needs_review boolean,
  p_reviewer_user_id uuid,
  p_is_routine boolean,
  p_cadence todo_cadence
) returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v uuid := auth.uid();
  v_id uuid;
begin
  if v is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if not public.is_business_member(p_business_id) then raise exception 'NOT_MEMBER'; end if;
  if trim(coalesce(p_title, '')) = '' then raise exception 'EMPTY_TITLE'; end if;
  insert into public.todos
    (business_id, title, description, assignee_user_id, needs_review,
     reviewer_user_id, is_routine, routine_cadence, created_by)
  values
    (p_business_id, trim(p_title), trim(coalesce(p_description, '')),
     p_assignee_user_id, coalesce(p_needs_review, false),
     case when coalesce(p_needs_review, false) then p_reviewer_user_id else null end,
     coalesce(p_is_routine, false), coalesce(p_cadence, 'semanal'), v)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.move_todo(p_todo_id uuid, p_status todo_status)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v uuid := auth.uid();
  t public.todos;
begin
  if v is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into t from public.todos where id = p_todo_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not public.is_business_member(t.business_id) then raise exception 'NOT_MEMBER'; end if;

  -- Tarea asignada: solo el que la creó o el OWNER la mueve.
  if t.assignee_user_id is not null
     and v <> t.created_by
     and not public.has_business_role(t.business_id, array['OWNER']::business_role[]) then
    raise exception 'NOT_ALLOWED';
  end if;

  -- Si pide revisión, "finalizar" en realidad pasa a REVISIÓN
  -- (salvo que el propio muevente sea el reviewer: entonces sí finaliza).
  if p_status = 'finalizada' and t.needs_review
     and coalesce(t.reviewer_user_id, t.created_by) <> v then
    p_status := 'revision';
  end if;

  update public.todos
     set status = p_status,
         last_completed_at = case when p_status = 'finalizada' then now() else last_completed_at end,
         updated_at = now()
   where id = p_todo_id;
end;
$$;

create or replace function public.take_todo(p_todo_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v uuid := auth.uid();
  t public.todos;
begin
  if v is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into t from public.todos where id = p_todo_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not public.is_business_member(t.business_id) then raise exception 'NOT_MEMBER'; end if;
  if t.assignee_user_id is not null then raise exception 'ALREADY_TAKEN'; end if;
  update public.todos set assignee_user_id = v, updated_at = now() where id = p_todo_id;
end;
$$;

create or replace function public.review_todo(p_todo_id uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v uuid := auth.uid();
  t public.todos;
begin
  if v is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into t from public.todos where id = p_todo_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  -- Solo el reviewer designado (o el que la creó / OWNER como respaldo).
  if coalesce(t.reviewer_user_id, t.created_by) <> v
     and not public.has_business_role(t.business_id, array['OWNER']::business_role[]) then
    raise exception 'NOT_REVIEWER';
  end if;
  if t.status <> 'revision' then raise exception 'NOT_IN_REVIEW'; end if;
  update public.todos
     set status = case when p_approve then 'finalizada'::todo_status else 'en_progreso'::todo_status end,
         last_completed_at = case when p_approve then now() else last_completed_at end,
         updated_at = now()
   where id = p_todo_id;
end;
$$;

create or replace function public.complete_routine(p_todo_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v uuid := auth.uid();
  t public.todos;
  v_new uuid;
begin
  if v is null then raise exception 'NOT_AUTHENTICATED'; end if;
  select * into t from public.todos where id = p_todo_id for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if not public.is_business_member(t.business_id) then raise exception 'NOT_MEMBER'; end if;
  if not t.is_routine then raise exception 'NOT_ROUTINE'; end if;
  if t.status = 'finalizada' then raise exception 'ALREADY_DONE'; end if;

  -- Cierra la actual y crea la próxima con la misma config.
  update public.todos
     set status = 'finalizada', last_completed_at = now(), updated_at = now()
   where id = p_todo_id;

  insert into public.todos
    (business_id, title, description, assignee_user_id, needs_review,
     reviewer_user_id, is_routine, routine_cadence, created_by)
  values
    (t.business_id, t.title, t.description, t.assignee_user_id, t.needs_review,
     t.reviewer_user_id, true, t.routine_cadence, v)
  returning id into v_new;
  return v_new;
end;
$$;

create or replace function public.get_todos(p_business_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v jsonb;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if not public.is_business_member(p_business_id) then raise exception 'NOT_MEMBER'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id,
           'title', t.title,
           'description', t.description,
           'assignee_user_id', t.assignee_user_id,
           'assignee_name', case when t.assignee_user_id is null then null
             else coalesce(nullif(u_assign.raw_user_meta_data->>'full_name', ''), u_assign.email) end,
           'needs_review', t.needs_review,
           'reviewer_user_id', t.reviewer_user_id,
           'reviewer_name', case when t.reviewer_user_id is null then null
             else coalesce(nullif(u_rev.raw_user_meta_data->>'full_name', ''), u_rev.email) end,
           'status', t.status,
           'is_routine', t.is_routine,
           'routine_cadence', t.routine_cadence,
           'last_completed_at', t.last_completed_at,
           'created_by', t.created_by,
           'created_by_name', coalesce(nullif(u_cre.raw_user_meta_data->>'full_name', ''), u_cre.email),
           'created_at', t.created_at
         ) order by t.created_at desc), '[]'::jsonb)
    into v
    from public.todos t
    left join auth.users u_assign on u_assign.id = t.assignee_user_id
    left join auth.users u_rev on u_rev.id = t.reviewer_user_id
    left join auth.users u_cre on u_cre.id = t.created_by
   where t.business_id = p_business_id;
  return v;
end;
$$;

-- ------------------------------------------------------------
-- Permisos de ejecución
-- ------------------------------------------------------------
revoke execute on function public.create_todo(uuid, text, text, uuid, boolean, uuid, boolean, todo_cadence) from public, anon;
revoke execute on function public.move_todo(uuid, todo_status) from public, anon;
revoke execute on function public.take_todo(uuid) from public, anon;
revoke execute on function public.review_todo(uuid, boolean) from public, anon;
revoke execute on function public.complete_routine(uuid) from public, anon;
revoke execute on function public.get_todos(uuid) from public, anon;

grant execute on function public.create_todo(uuid, text, text, uuid, boolean, uuid, boolean, todo_cadence) to authenticated;
grant execute on function public.move_todo(uuid, todo_status) to authenticated;
grant execute on function public.take_todo(uuid) to authenticated;
grant execute on function public.review_todo(uuid, boolean) to authenticated;
grant execute on function public.complete_routine(uuid) to authenticated;
grant execute on function public.get_todos(uuid) to authenticated;