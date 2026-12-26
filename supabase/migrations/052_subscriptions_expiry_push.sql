-- 052: Aviso diario de suscripciones que VENCEN HOY (plan-subscripciones Fase 3.1,
-- alcance ajustado por el usuario: solo "vence hoy", para dueño y empleados).
--
-- Cron `neudi-subscriptions-expiry` a las 11:00 UTC (08:00 Buenos Aires):
-- dispatch_subscription_expiry_notifications() agrupa por negocio las
-- suscripciones activas con period_end = hoy y llama a send-push (tipo
-- 'subscriptions_expiring') con el secreto compartido, mismo patrón que
-- 020/025/050.
--
-- Idempotencia: subscription_expiry_log(business_id, day) PK — si el cron
-- corre dos veces el mismo día, el negocio solo recibe UN aviso.
-- Sin políticas RLS: la tabla se usa solo desde la función SECURITY DEFINER.

create table if not exists public.subscription_expiry_log (
  business_id uuid not null references public.businesses(id) on delete cascade,
  day date not null,
  created_at timestamptz not null default now(),
  constraint subscription_expiry_log_pkey primary key (business_id, day)
);

alter table public.subscription_expiry_log enable row level security;

create or replace function public.dispatch_subscription_expiry_notifications()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_biz record;
  v_today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  v_sent integer := 0;
begin
  for v_biz in
    select s.business_id,
           array_agg(s.customer_name order by s.customer_name) as names,
           count(*) as cnt
    from public.customer_subscriptions s
    where s.status = 'active'
      and s.period_end = v_today
    group by s.business_id
  loop
    -- Idempotencia: un aviso por negocio por día.
    insert into public.subscription_expiry_log (business_id, day)
    values (v_biz.business_id, v_today)
    on conflict do nothing;
    if not found then
      continue;
    end if;

    perform net.http_post(
      url := 'https://ylpuhvwmtqjleyuaiglz.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-neudi-webhook-secret', (select webhook_secret from public.push_webhook_config limit 1)
      ),
      body := jsonb_build_object(
        'business_id', v_biz.business_id,
        'type', 'subscriptions_expiring',
        'names', to_jsonb(v_biz.names),
        'count', v_biz.cnt
      ),
      timeout_milliseconds := 10000
    );
    v_sent := v_sent + 1;
  end loop;

  return v_sent;
end;
$$;

-- Agendar el cron (idempotente por nombre, patrón 025/048/050).
do $$
begin
  if not exists (select 1 from cron.job where jobname = 'neudi-subscriptions-expiry') then
    perform cron.schedule(
      'neudi-subscriptions-expiry',
      '0 11 * * *',
      $cron$select public.dispatch_subscription_expiry_notifications();$cron$
    );
  end if;
end;
$$;