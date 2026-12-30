-- ============================================================
-- 067_tareas_rutinas_checklist.sql
-- Las rutinarias dejan de ser tarjetas del kanban: pasan a un
-- checklist propio (se tacha al completar y se RESETAEA sola
-- cuando pasa el período de su frecuencia: diaria/semanal/mensual).
-- complete_routine ya no crea copias; se agrega uncomplete para
-- reabrir la del período actual. (Se dropea la versión anterior
-- porque cambia el tipo de retorno uuid → void.)

drop function if exists public.complete_routine(uuid);

create or replace function public.complete_routine(p_todo_id uuid)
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
  if not t.is_routine then raise exception 'NOT_ROUTINE'; end if;
  if t.status = 'finalizada' then raise exception 'ALREADY_DONE'; end if;
  update public.todos
     set status = 'finalizada', last_completed_at = now(), updated_at = now()
   where id = p_todo_id;
end;
$$;

create or replace function public.uncomplete_routine(p_todo_id uuid)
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
  if not t.is_routine then raise exception 'NOT_ROUTINE'; end if;
  update public.todos
     set status = 'pendiente', updated_at = now()
   where id = p_todo_id;
end;
$$;

revoke execute on function public.complete_routine(uuid) from public, anon;
revoke execute on function public.uncomplete_routine(uuid) from public, anon;
grant execute on function public.complete_routine(uuid) to authenticated;
grant execute on function public.uncomplete_routine(uuid) to authenticated;