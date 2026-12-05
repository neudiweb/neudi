-- 020_push_functions_secret.sql
-- Trigger: lee el secreto de la tabla en vez del GUC.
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

-- Dispatch de recordatorios: igual, secreto desde la tabla.
create or replace function public.dispatch_upcoming_notifications()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_biz record;
  v_secret text;
  v_sent integer := 0;
begin
  select webhook_secret into v_secret
  from public.push_webhook_config
  limit 1;

  if v_secret is null then
    return 0;
  end if;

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
        'x-neudi-webhook-secret', v_secret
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
