-- ============================================================
-- 027: Suscripción Neudi (Fase A3 del plan de pagos v5)
--
-- 1. has_product_access v2: gating 100% por fechas (trial_until > now
--    OR valid_until + 3 días grace > now). El estado 'active'/'grace'
--    YA NO otorga acceso por sí solo: un plan vencido debe cortarse
--    aunque el cron diario todavía no haya marcado 'expired'.
-- 2. get_user_businesses v3: agrega del producto del negocio
--    has_access, trial_until, valid_until, access_status y price_ars.
--    El front usa esto para el PlanGuard por producto sin RPC extra.
-- 3. subscription_reminders: dedup de recordatorios push
--    (una vez por negocio+producto+tipo+fecha de vencimiento).
-- 4. daily_subscription_maintenance():
--    a) marca 'expired' los accesos vencidos (higiene de estado),
--    b) manda push 3 días antes del vencimiento del trial o de la
--       renovación (reusa send-push vía net.http_post, patrón 025).
-- 5. Cron diario 'neudi-subscriptions' (13:00 UTC ≈ 10:00 ART).
--
-- La suscripción en sí (preferencia MP + webhook + extensión de
-- valid_until) vive en las edge functions mp-create-subscription y
-- mp-webhook; el token es la cuenta MP de NEUDI (secret de
-- plataforma), no la del negocio.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Gating por fechas (reemplaza el check de status)
-- ------------------------------------------------------------
create or replace function public.has_product_access(p_business_id uuid, p_product_code text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
    from public.business_product_access a
    where a.business_id = p_business_id
      and a.product_code = p_product_code
      and public.is_business_member(p_business_id)
      and (
        (a.trial_until is not null and a.trial_until > now())
        or (a.valid_until is not null and a.valid_until + interval '3 days' > now())  -- grace 3 días
      )
  );
$function$;

-- ------------------------------------------------------------
-- 2. get_user_businesses v3 — agrega el estado de acceso del
--    producto del negocio (la fuente de verdad es
--    business_product_access, no businesses.plan).
-- ------------------------------------------------------------
drop function if exists public.get_user_businesses();

create function public.get_user_businesses()
returns table(business_id uuid, name text, slug text, plan text,
              product_code text, product_name text,
              is_active boolean, role business_role,
              has_access boolean, trial_until timestamptz,
              valid_until timestamptz, access_status text, price_ars numeric)
language plpgsql
security definer
set search_path to 'public'
as $function$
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
        p.price_ars
    from public.business_members bm
    join public.businesses b on b.id = bm.business_id
    left join public.products p on p.code = b.product_code
    left join public.business_product_access a
      on a.business_id = b.id and a.product_code = b.product_code
    where bm.user_id = auth.uid()
    order by b.created_at desc;
end;
$function$;

revoke execute on function public.get_user_businesses() from public;
grant execute on function public.get_user_businesses() to authenticated, anon;

-- ------------------------------------------------------------
-- 3. Dedup de recordatorios de vencimiento
-- ------------------------------------------------------------
create table if not exists public.subscription_reminders (
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_code text not null,
  remind_kind text not null check (remind_kind in ('trial','renewal')),
  deadline_date date not null,   -- fecha del trial_until/valid_until que disparó
  sent_at timestamptz not null default now(),
  primary key (business_id, product_code, remind_kind, deadline_date)
);

alter table public.subscription_reminders enable row level security;
-- SIN policies: solo service role y la función SECURITY DEFINER de abajo.
revoke all on public.subscription_reminders from anon, authenticated;

-- ------------------------------------------------------------
-- 4. Mantenimiento diario: vencidos → 'expired' + push 3 días antes
-- ------------------------------------------------------------
create or replace function public.daily_subscription_maintenance()
returns integer
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_row record;
  v_secret text;
  v_deadline timestamptz;
  v_kind text;
  v_days integer;
  v_count integer := 0;
begin
  -- a) Higiene de estado: el gating ya es por fechas; esto deja la
  --    columna 'status' coerente con la realidad para UI/soporte.
  update public.business_product_access
  set status = 'expired',
      updated_at = now()
  where status in ('trial','active','grace')
    and (trial_until is null or trial_until <= now())
    and (valid_until is null or valid_until + interval '3 days' <= now());

  select webhook_secret into v_secret
  from public.push_webhook_config limit 1;
  if v_secret is null or v_secret = '' then
    return 0;  -- sin secreto no hay push; el update de acima ya corrió.
  end if;

  -- b) Recordatorio push 3 días antes del vencimiento (trial o
  --    renovación), una sola vez por fecha de vencimiento.
  for v_row in
    select a.business_id, a.product_code, p.name as product_name,
           a.trial_until, a.valid_until
    from public.business_product_access a
    join public.products p on p.code = a.product_code
    where p.is_active
  loop
    if v_row.trial_until is not null
       and v_row.trial_until > now()
       and v_row.trial_until <= now() + interval '3 days' then
      v_kind := 'trial';
      v_deadline := v_row.trial_until;
    elsif v_row.valid_until is not null
       and v_row.valid_until > now()
       and v_row.valid_until <= now() + interval '3 days' then
      v_kind := 'renewal';
      v_deadline := v_row.valid_until;
    else
      continue;
    end if;

    insert into public.subscription_reminders
      (business_id, product_code, remind_kind, deadline_date)
    values
      (v_row.business_id, v_row.product_code, v_kind, v_deadline::date)
    on conflict do nothing;

    if not found then
      continue;  -- ya se remindó esta fecha
    end if;

    v_days := greatest(1, ceil(extract(epoch from (v_deadline - now())) / 86400))::integer;

    perform net.http_post(
      url := 'https://xqywzrdxqxawrpkwfpgw.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-neudi-webhook-secret', v_secret
      ),
      body := jsonb_build_object(
        'business_id', v_row.business_id,
        'type', 'subscription_reminder',
        'product_code', v_row.product_code,
        'product_name', v_row.product_name,
        'remind_kind', v_kind,
        'days_left', v_days
      ),
      timeout_milliseconds := 10000
    );

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

revoke execute on function public.daily_subscription_maintenance() from public, anon, authenticated;

-- ------------------------------------------------------------
-- 5. Cron diario (idempotente por nombre)
-- ------------------------------------------------------------
do $$
begin
  if not exists (select 1 from cron.job where jobname = 'neudi-subscriptions') then
    perform cron.schedule(
      'neudi-subscriptions',
      '0 13 * * *',
      $cron$select public.daily_subscription_maintenance();$cron$
    );
  end if;
end;
$$;