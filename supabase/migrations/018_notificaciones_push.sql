-- 018_notificaciones_push.sql
-- Notificaciones push (PWA): extensiones, toggles por negocio, tabla de
-- suscripciones con RLS, trigger de turno nuevo (solo anónimo) y cron de
-- recordatorios cada 30 minutos. Ver plan.md para el diseño completo.

-- 1. Extensiones -------------------------------------------------------------
create extension if not exists pg_net with schema extensions;
-- pg_cron ya está instalado en el proyecto.

-- 2. Toggles por negocio (default ON) -----------------------------------------
alter table public.businesses
  add column if not exists notify_new_appointments boolean not null default true,
  add column if not exists notify_upcoming_appointments boolean not null default true;

-- 3. Tabla de suscripciones de dispositivos -----------------------------------
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  last_error_at timestamptz
);

create index if not exists idx_push_subs_business on public.push_subscriptions(business_id);

alter table public.push_subscriptions enable row level security;

grant select, insert, update, delete on public.push_subscriptions to authenticated;

drop policy if exists "Users can view own subscriptions" on public.push_subscriptions;
create policy "Users can view own subscriptions" on public.push_subscriptions
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists "Users can create subscriptions for their businesses" on public.push_subscriptions;
create policy "Users can create subscriptions for their businesses" on public.push_subscriptions
  for insert to authenticated
  with check (user_id = auth.uid() and is_business_member(business_id));

drop policy if exists "Users can update own subscriptions" on public.push_subscriptions;
create policy "Users can update own subscriptions" on public.push_subscriptions
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "Users can delete own subscriptions" on public.push_subscriptions;
create policy "Users can delete own subscriptions" on public.push_subscriptions
  for delete to authenticated
  using (user_id = auth.uid());

-- 4. Flag exactly-once para recordatorios --------------------------------------
alter table public.appointments
  add column if not exists reminded_upcoming_at timestamptz;

-- 5. RPC para que cualquier miembro cambie los dos toggles ---------------------
-- (La policy UPDATE de businesses es solo para OWNER; esta función security
--  definer permite a cualquier miembro actualizar SOLO estas dos columnas.)
create or replace function public.set_business_notification_prefs(
  p_business_id uuid,
  p_new_appointments boolean,
  p_upcoming_appointments boolean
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
  set notify_new_appointments = p_new_appointments,
      notify_upcoming_appointments = p_upcoming_appointments,
      updated_at = now()
  where id = p_business_id;
end;
$$;

grant execute on function public.set_business_notification_prefs(uuid, boolean, boolean) to authenticated;

-- 6. Trigger: turno nuevo SOLO desde sesión anónima (página pública) -----------
-- El dashboard crea turnos con rol authenticated -> no molesta al dueño.
-- La URL de la función y el secreto se resuelven con GUCs de la base:
--   app.push_webhook_secret (se setea fuera de la migración, es un secreto).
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
begin
  v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  v_role := coalesce(v_claims->>'role', '');
  v_sub := coalesce(v_claims->>'sub', '');

  -- Solo notificar si el insert vino de una sesión ANÓNIMA (web pública).
  if v_role <> 'anon' or v_sub <> '' then
    return null;
  end if;

  select notify_new_appointments into v_notify
  from public.businesses
  where id = new.business_id;

  if not coalesce(v_notify, false) then
    return null;
  end if;

  perform net.http_post(
    url := 'https://xqywzrdxqxawrpkwfpgw.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-neudi-webhook-secret', current_setting('app.push_webhook_secret', true)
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

drop trigger if exists appointments_notify_new on public.appointments;
create trigger appointments_notify_new
  after insert on public.appointments
  for each row execute function public.notify_new_appointment();

-- 7. Digest de turnos próximos (lo agenda pg_cron cada 30 min) -----------------
create or replace function public.dispatch_upcoming_notifications()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_biz record;
  v_sent integer := 0;
begin
  for v_biz in
    select b.id as business_id,
           array_agg(a.id) as ids,
           jsonb_agg(
             jsonb_build_object(
               'id', a.id,
               'customer_name', a.customer_name,
               'start_at', a.start_at
             ) order by a.start_at
           ) as appointments
    from public.appointments a
    join public.businesses b on b.id = a.business_id
    where a.status = 'CONFIRMED'
      and a.reminded_upcoming_at is null
      and a.start_at > now()
      and a.start_at <= now() + interval '30 minutes'
      and b.notify_upcoming_appointments
    group by b.id
  loop
    perform net.http_post(
      url := 'https://xqywzrdxqxawrpkwfpgw.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-neudi-webhook-secret', current_setting('app.push_webhook_secret', true)
      ),
      body := jsonb_build_object(
        'business_id', v_biz.business_id,
        'type', 'upcoming',
        'appointments', v_biz.appointments
      ),
      timeout_milliseconds := 10000
    );

    update public.appointments
    set reminded_upcoming_at = now()
    where id = any(v_biz.ids);

    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end;
$$;

-- 8. Programar el escaneo cada 30 minutos --------------------------------------
select cron.schedule(
  'neudi-upcoming-reminders',
  '*/30 * * * *',
  $$select public.dispatch_upcoming_notifications()$$
);