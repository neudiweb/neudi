-- ============================================================
-- 068_todo_assigned_push.sql
-- Al crear una tarea CON asignado (distinto de quien la crea),
-- se manda push al asignado (misma infra que 018/027/065:
-- push_webhook_config + send-push, tipo todo_assigned).
-- Best-effort: si no hay secreto o el asignado no tiene
-- dispositivo suscripto, no pasa nada (la tarea existe igual).
-- ============================================================

create or replace function public.notify_todo_assigned()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_secret text;
  v_biz text;
begin
  if NEW.assignee_user_id is null or NEW.assignee_user_id = NEW.created_by then
    return NEW;
  end if;
  select webhook_secret into v_secret from public.push_webhook_config limit 1;
  if v_secret is null or v_secret = '' then
    return NEW;
  end if;
  select name into v_biz from public.businesses where id = NEW.business_id;
  perform net.http_post(
    url := 'https://ylpuhvwmtqjleyuaiglz.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-neudi-webhook-secret', v_secret
    ),
    body := jsonb_build_object(
      'business_id', NEW.business_id,
      'type', 'todo_assigned',
      'user_id', NEW.assignee_user_id,
      'todo_id', NEW.id,
      'todo_title', NEW.title,
      'business_name', coalesce(v_biz, 'Neudi')
    ),
    timeout_milliseconds := 10000
  );
  return NEW;
end;
$$;

drop trigger if exists todos_notify_assigned on public.todos;
create trigger todos_notify_assigned
  after insert on public.todos
  for each row execute function public.notify_todo_assigned();