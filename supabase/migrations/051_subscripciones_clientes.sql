-- 051_subscripciones_clientes.sql
-- Suscripciones de clientes finales (planes + suscriptores + pagos).
-- Tablas NUEVAS: no toca services ni appointments (flujo de reserva intacto).
-- Economía: categoría "Suscripciones" = subscription_payments (manual) +
-- mp_payments kind 'membership' (cobros automáticos MP, fase 2).
-- Plan de referencia: plan-subscripciones.md.

-- ------------------------------------------------------------
-- 1. subscription_plans — planes que el negocio ofrece
-- ------------------------------------------------------------
create table if not exists public.subscription_plans (
  id uuid not null default gen_random_uuid(),
  business_id uuid not null,
  name text not null,
  description text,
  price numeric(12,2) not null default 0,
  period_type text not null default 'month',
  sessions_included integer,
  mp_enabled boolean not null default false,
  mp_preapproval_plan_id text,
  is_active boolean not null default true,
  is_deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscription_plans_pkey primary key (id),
  constraint subscription_plans_business_id_fkey foreign key (business_id)
    references public.businesses(id) on delete cascade,
  constraint subscription_plans_price_non_negative check (price >= 0),
  constraint subscription_plans_period_type_check check (period_type in ('week','month')),
  constraint subscription_plans_sessions_positive check (sessions_included is null or sessions_included > 0)
);

create index if not exists idx_subscription_plans_business
  on public.subscription_plans (business_id);

alter table public.subscription_plans enable row level security;

drop policy if exists "Members can view subscription plans" on public.subscription_plans;
create policy "Members can view subscription plans" on public.subscription_plans
  for select to authenticated
  using (is_business_member(business_id));

drop policy if exists "Owners and admins can create subscription plans" on public.subscription_plans;
create policy "Owners and admins can create subscription plans" on public.subscription_plans
  for insert to authenticated
  with check (has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

drop policy if exists "Owners and admins can update subscription plans" on public.subscription_plans;
create policy "Owners and admins can update subscription plans" on public.subscription_plans
  for update to authenticated
  using (has_business_role(business_id, array['OWNER','ADMIN']::business_role[]))
  with check (has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

drop policy if exists "Owners and admins can delete subscription plans" on public.subscription_plans;
create policy "Owners and admins can delete subscription plans" on public.subscription_plans
  for delete to authenticated
  using (has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

drop trigger if exists subscription_plans_updated_at on public.subscription_plans;
create trigger subscription_plans_updated_at before update on public.subscription_plans
  for each row execute function public.update_updated_at();

-- ------------------------------------------------------------
-- 2. customer_subscriptions — quién está subscribe a qué
-- ------------------------------------------------------------
create table if not exists public.customer_subscriptions (
  id uuid not null default gen_random_uuid(),
  business_id uuid not null,
  plan_id uuid not null,
  customer_id uuid,
  customer_name text not null,
  customer_phone text not null default '',
  customer_email text,
  status text not null default 'active',
  start_date date not null,
  period_end date not null,
  total_periods integer,
  periods_renewed integer not null default 0,
  payment_method text not null default 'cash',
  mp_preapproval_id text,
  notes text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint customer_subscriptions_pkey primary key (id),
  constraint customer_subscriptions_business_id_fkey foreign key (business_id)
    references public.businesses(id) on delete cascade,
  constraint customer_subscriptions_plan_id_fkey foreign key (plan_id)
    references public.subscription_plans(id) on delete restrict,
  constraint customer_subscriptions_customer_id_fkey foreign key (customer_id)
    references public.customers(id) on delete set null,
  constraint customer_subscriptions_created_by_fkey foreign key (created_by)
    references public.profiles(id) on delete set null,
  constraint customer_subscriptions_status_check check (status in ('active','paused','expired','cancelled')),
  constraint customer_subscriptions_payment_method_check check (payment_method in ('mp','cash','transfer')),
  constraint customer_subscriptions_periods_positive check (total_periods is null or total_periods > 0),
  constraint customer_subscriptions_period_end_gte_start check (period_end >= start_date)
);

create index if not exists idx_customer_subscriptions_business
  on public.customer_subscriptions (business_id);
create index if not exists idx_customer_subscriptions_plan
  on public.customer_subscriptions (plan_id);
create index if not exists idx_customer_subscriptions_period_end
  on public.customer_subscriptions (period_end);

alter table public.customer_subscriptions enable row level security;

drop policy if exists "Members can view customer subscriptions" on public.customer_subscriptions;
create policy "Members can view customer subscriptions" on public.customer_subscriptions
  for select to authenticated
  using (is_business_member(business_id));

drop policy if exists "Owners and admins can create customer subscriptions" on public.customer_subscriptions;
create policy "Owners and admins can create customer subscriptions" on public.customer_subscriptions
  for insert to authenticated
  with check (has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

drop policy if exists "Owners and admins can update customer subscriptions" on public.customer_subscriptions;
create policy "Owners and admins can update customer subscriptions" on public.customer_subscriptions
  for update to authenticated
  using (has_business_role(business_id, array['OWNER','ADMIN']::business_role[]))
  with check (has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

drop policy if exists "Owners and admins can delete customer subscriptions" on public.customer_subscriptions;
create policy "Owners and admins can delete customer subscriptions" on public.customer_subscriptions
  for delete to authenticated
  using (has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

drop trigger if exists customer_subscriptions_updated_at on public.customer_subscriptions;
create trigger customer_subscriptions_updated_at before update on public.customer_subscriptions
  for each row execute function public.update_updated_at();

-- ------------------------------------------------------------
-- 3. subscription_payments — cobros manuales (efectivo/transferencia)
--    Los cobros automáticos MP viven en mp_payments kind='membership'.
-- ------------------------------------------------------------
create table if not exists public.subscription_payments (
  id uuid not null default gen_random_uuid(),
  business_id uuid not null,
  subscription_id uuid not null,
  amount numeric(12,2) not null,
  method text not null,
  cycle_start date not null,
  cycle_end date not null,
  collected_by uuid,
  note text,
  created_at timestamptz not null default now(),
  constraint subscription_payments_pkey primary key (id),
  constraint subscription_payments_business_id_fkey foreign key (business_id)
    references public.businesses(id) on delete cascade,
  constraint subscription_payments_subscription_id_fkey foreign key (subscription_id)
    references public.customer_subscriptions(id) on delete cascade,
  constraint subscription_payments_collected_by_fkey foreign key (collected_by)
    references public.profiles(id) on delete set null,
  constraint subscription_payments_amount_non_negative check (amount >= 0),
  constraint subscription_payments_method_check check (method in ('cash','transfer','mp')),
  constraint subscription_payments_cycle_valid check (cycle_end >= cycle_start)
);

create index if not exists idx_subscription_payments_business
  on public.subscription_payments (business_id);
create index if not exists idx_subscription_payments_subscription
  on public.subscription_payments (subscription_id);

alter table public.subscription_payments enable row level security;

drop policy if exists "Members can view subscription payments" on public.subscription_payments;
create policy "Members can view subscription payments" on public.subscription_payments
  for select to authenticated
  using (is_business_member(business_id));

drop policy if exists "Owners and admins can create subscription payments" on public.subscription_payments;
create policy "Owners and admins can create subscription payments" on public.subscription_payments
  for insert to authenticated
  with check (has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

-- ------------------------------------------------------------
-- 4. mp_payments: kind admite 'membership' (cobros automáticos MP)
-- ------------------------------------------------------------
alter table public.mp_payments
  drop constraint if exists mp_payments_kind_check;
alter table public.mp_payments
  add constraint mp_payments_kind_check
  check (kind = any (array['deposit','total','subscription','membership']));

-- ------------------------------------------------------------
-- 5. Helper: suma N períodos a una fecha según el tipo de período
-- ------------------------------------------------------------
create or replace function public.subscription_add_periods(
  p_date date, p_periods integer, p_period_type text
) returns date
language sql
immutable
as $$
  select case
    when p_period_type = 'week' then p_date + (p_periods * 7)
    else (p_date + (p_periods * interval '1 month'))::date
  end;
$$;

-- ------------------------------------------------------------
-- 6. RPC: crear suscripción (valida OWNER/ADMIN; snapshot del cliente)
-- ------------------------------------------------------------
create or replace function public.create_customer_subscription(
  p_business_id uuid,
  p_plan_id uuid,
  p_customer_id uuid default null,
  p_customer_name text default null,
  p_customer_phone text default null,
  p_customer_email text default null,
  p_start_date date default null,
  p_total_periods integer default null,
  p_payment_method text default 'cash',
  p_notes text default null
) returns uuid
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_plan public.subscription_plans%rowtype;
  v_start date;
  v_end date;
  v_name text;
  v_phone text;
  v_email text;
  v_id uuid;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if not public.has_business_role(p_business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'NOT_AUTHORIZED';
  end if;

  select * into v_plan
  from public.subscription_plans
  where id = p_plan_id and business_id = p_business_id and is_deleted = false;
  if not found then raise exception 'PLAN_NOT_FOUND'; end if;

  if p_customer_id is not null then
    select c.name, c.phone, c.email into v_name, v_phone, v_email
    from public.customers c
    where c.id = p_customer_id and c.business_id = p_business_id;
    if not found then raise exception 'CUSTOMER_NOT_FOUND'; end if;
  else
    v_name := nullif(trim(coalesce(p_customer_name, '')), '');
    v_phone := nullif(trim(coalesce(p_customer_phone, '')), '');
    v_email := nullif(trim(coalesce(p_customer_email, '')), '');
  end if;
  if v_name is null then raise exception 'CUSTOMER_NAME_REQUIRED'; end if;

  v_start := coalesce(p_start_date, (now() at time zone 'America/Argentina/Buenos_Aires')::date);
  -- Finito: period_end = start + N períodos. Ilimitado (null): 1 período
  -- y se renueva manual/MP segúnvenza (period_end es la fuente de verdad).
  v_end := public.subscription_add_periods(
    v_start,
    case when p_total_periods is null then 1 else p_total_periods end,
    v_plan.period_type
  );

  insert into public.customer_subscriptions (
    business_id, plan_id, customer_id, customer_name, customer_phone, customer_email,
    status, start_date, period_end, total_periods, periods_renewed,
    payment_method, notes, created_by
  ) values (
    p_business_id, p_plan_id, p_customer_id, v_name, coalesce(v_phone, ''), v_email,
    'active', v_start, v_end, p_total_periods, 0,
    p_payment_method, p_notes, auth.uid()
  ) returning id into v_id;

  -- Pago inicial solo para métodos manuales (la MP se registra por webhook).
  if p_payment_method <> 'mp' then
    insert into public.subscription_payments
      (business_id, subscription_id, amount, method, cycle_start, cycle_end, collected_by)
    values
      (p_business_id, v_id, v_plan.price, p_payment_method, v_start, v_end, auth.uid());
  end if;

  return v_id;
end;
$$;

-- ------------------------------------------------------------
-- 7. RPC: renovar (marcar paga) — extiende period_end + registra cobro
-- ------------------------------------------------------------
create or replace function public.renew_customer_subscription(
  p_subscription_id uuid,
  p_periods integer default 1,
  p_method text default 'cash',
  p_note text default null
) returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_sub public.customer_subscriptions%rowtype;
  v_plan public.subscription_plans%rowtype;
  v_periods integer;
  v_base date;
  v_new_end date;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;

  select * into v_sub from public.customer_subscriptions where id = p_subscription_id;
  if not found then raise exception 'SUBSCRIPTION_NOT_FOUND'; end if;
  if not public.has_business_role(v_sub.business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'NOT_AUTHORIZED';
  end if;

  select * into v_plan from public.subscription_plans where id = v_sub.plan_id;

  v_periods := greatest(1, coalesce(p_periods, 1));
  v_base := greatest(v_sub.period_end, (now() at time zone 'America/Argentina/Buenos_Aires')::date);
  v_new_end := public.subscription_add_periods(v_base, v_periods, v_plan.period_type);

  update public.customer_subscriptions
  set period_end = v_new_end,
      periods_renewed = periods_renewed + v_periods,
      status = 'active',
      payment_method = coalesce(nullif(p_method, ''), payment_method)
  where id = p_subscription_id;

  insert into public.subscription_payments
    (business_id, subscription_id, amount, method, cycle_start, cycle_end, collected_by, note)
  values
    (v_sub.business_id, v_sub.id, v_plan.price * v_periods,
     coalesce(nullif(p_method, ''), 'cash'), v_base, v_new_end, auth.uid(), p_note);

  return jsonb_build_object('id', v_sub.id, 'period_end', v_new_end);
end;
$$;

-- ------------------------------------------------------------
-- 8. RPC: editar suscripción (casi todo editable, como pidió el usuario)
-- ------------------------------------------------------------
create or replace function public.update_customer_subscription(
  p_subscription_id uuid,
  p_customer_name text default null,
  p_customer_phone text default null,
  p_customer_email text default null,
  p_start_date date default null,
  p_period_end date default null,
  p_total_periods integer default null,
  p_payment_method text default null,
  p_notes text default null,
  p_status text default null,
  p_mp_preapproval_id text default null
) returns jsonb
language plpgsql
security definer
set search_path = 'public'
as $$
declare
  v_sub public.customer_subscriptions%rowtype;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;

  select * into v_sub from public.customer_subscriptions where id = p_subscription_id;
  if not found then raise exception 'SUBSCRIPTION_NOT_FOUND'; end if;
  if not public.has_business_role(v_sub.business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'NOT_AUTHORIZED';
  end if;
  if p_status is not null and p_status not in ('active','paused','expired','cancelled') then
    raise exception 'INVALID_STATUS';
  end if;
  if p_payment_method is not null and p_payment_method not in ('mp','cash','transfer') then
    raise exception 'INVALID_METHOD';
  end if;

  update public.customer_subscriptions
  set customer_name = coalesce(nullif(trim(p_customer_name), ''), customer_name),
      customer_phone = coalesce(nullif(trim(p_customer_phone), ''), customer_phone),
      customer_email = coalesce(p_customer_email, customer_email),
      start_date = coalesce(p_start_date, start_date),
      period_end = coalesce(p_period_end, period_end),
      total_periods = case
        when p_total_periods is not null then p_total_periods
        else total_periods
      end,
      payment_method = coalesce(p_payment_method, payment_method),
      notes = coalesce(p_notes, notes),
      status = coalesce(p_status, status),
      mp_preapproval_id = coalesce(p_mp_preapproval_id, mp_preapproval_id)
  where id = p_subscription_id;

  return jsonb_build_object('ok', true);
end;
$$;

-- ------------------------------------------------------------
-- 9. RPC: overview de la pestaña Subscripciones (estado por color computado)
-- ------------------------------------------------------------
create or replace function public.get_subscriptions_overview(p_business_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_result jsonb;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_AUTHORIZED';
  end if;

  select jsonb_build_object(
    'plans', coalesce((
      select jsonb_agg(row_to_json(pl)::jsonb order by pl.name)
      from (
        select p.id, p.name, p.description, p.price, p.period_type,
               p.sessions_included, p.mp_enabled, p.is_active,
               (select count(*)::int from public.customer_subscriptions s
                 where s.plan_id = p.id and s.status = 'active') as active_subscribers
        from public.subscription_plans p
        where p.business_id = p_business_id and p.is_deleted = false
      ) pl
    ), '[]'::jsonb),
    'subscriptions', coalesce((
      select jsonb_agg(row_to_json(s)::jsonb order by s.period_end asc)
      from (
        select s.id, s.plan_id, coalesce(p.name, 'Plan eliminado') as plan_name,
               p.period_type, p.price as plan_price,
               s.customer_id, s.customer_name, s.customer_phone, s.customer_email,
               s.status, s.start_date, s.period_end, s.total_periods,
               s.periods_renewed, s.payment_method, s.mp_preapproval_id, s.notes,
               (s.period_end - (now() at time zone 'America/Argentina/Buenos_Aires')::date) as days_left,
               case
                 when s.status in ('paused','cancelled') then 'grey'
                 when s.period_end < (now() at time zone 'America/Argentina/Buenos_Aires')::date then 'red'
                 when s.total_periods is not null
                      and (s.total_periods - s.periods_renewed) <= 1 then 'amber'
                 else 'green'
               end as status_color
        from public.customer_subscriptions s
        left join public.subscription_plans p on p.id = s.plan_id
        where s.business_id = p_business_id
      ) s
    ), '[]'::jsonb),
    'totals', jsonb_build_object(
      'active_count', (
        select count(*)::int from public.customer_subscriptions
        where business_id = p_business_id and status = 'active'
          and period_end >= (now() at time zone 'America/Argentina/Buenos_Aires')::date
      ),
      'expiring_7_count', (
        select count(*)::int from public.customer_subscriptions
        where business_id = p_business_id and status = 'active'
          and period_end >= (now() at time zone 'America/Argentina/Buenos_Aires')::date
          and period_end <= (now() at time zone 'America/Argentina/Buenos_Aires')::date + 7
      ),
      'expired_count', (
        select count(*)::int from public.customer_subscriptions
        where business_id = p_business_id and status = 'active'
          and period_end < (now() at time zone 'America/Argentina/Buenos_Aires')::date
      ),
      'revenue_month', (
        select coalesce(sum(x.amt), 0)::numeric
        from (
          select sum(sp.amount) as amt
          from public.subscription_payments sp
          where sp.business_id = p_business_id
            and (sp.created_at at time zone 'America/Argentina/Buenos_Aires')::date
                >= date_trunc('month', (now() at time zone 'America/Argentina/Buenos_Aires'))::date
          union all
          select sum(mp.amount) as amt
          from public.mp_payments mp
          where mp.business_id = p_business_id and mp.kind = 'membership'
            and mp.status = 'approved'
            and (mp.created_at at time zone 'America/Argentina/Buenos_Aires')::date
                >= date_trunc('month', (now() at time zone 'America/Argentina/Buenos_Aires'))::date
        ) x
      )
    )
  ) into v_result;

  return v_result;
end;
$$;

-- ------------------------------------------------------------
-- 10. Economía: get_business_revenue — agrega subscriptions_revenue
--     (los cobros manuales + MP membership; el 'collected' ya sumaba
--     todo mp_payments approved, ahora incluye subscription_payments)
-- ------------------------------------------------------------
create or replace function public.get_business_revenue(p_business_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_tz text;
  v_total numeric;
  v_count int;
  v_upcoming numeric;
  v_upcoming_count int;
  v_collected numeric;
  v_subs numeric;
  v_result jsonb;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if not public.has_business_role(p_business_id, array['OWNER', 'ADMIN']::business_role[]) then
    raise exception 'NOT_AUTHORIZED';
  end if;

  select coalesce(timezone, 'America/Argentina/Buenos_Aires') into v_tz
  from public.businesses where id = p_business_id;

  select coalesce(sum(svc.price), 0)::numeric, count(distinct a.id)::int
  into v_total, v_count
  from public.appointments a
  join public.appointment_services svc on svc.appointment_id = a.id
  where a.business_id = p_business_id
    and a.status in ('CONFIRMED', 'COMPLETED');

  select coalesce(sum(svc.price), 0)::numeric, count(distinct a.id)::int
  into v_upcoming, v_upcoming_count
  from public.appointments a
  join public.appointment_services svc on svc.appointment_id = a.id
  where a.business_id = p_business_id
    and a.status in ('CONFIRMED', 'COMPLETED')
    and a.start_at >= now();

  -- Cobrado de verdad: pagos MP aprobados + pagos manuales + cobros de
  -- suscripciones (manuales; los MP membership ya entran por mp_payments).
  select coalesce(sum(x.amt), 0)::numeric into v_collected
  from (
    select sum(p.amount) as amt
    from public.mp_payments p
    where p.business_id = p_business_id and p.status = 'approved'
    union all
    select sum(m.amount_paid) as amt
    from public.manual_payments m
    where m.business_id = p_business_id
    union all
    select sum(sp.amount) as amt
    from public.subscription_payments sp
    where sp.business_id = p_business_id
  ) x;

  -- Solo suscripciones (para breakdown en Economía).
  select coalesce(sum(x.amt), 0)::numeric into v_subs
  from (
    select sum(sp.amount) as amt
    from public.subscription_payments sp
    where sp.business_id = p_business_id
    union all
    select sum(mp.amount) as amt
    from public.mp_payments mp
    where mp.business_id = p_business_id and mp.kind = 'membership'
      and mp.status = 'approved'
  ) x;

  select jsonb_build_object(
    'total_revenue', coalesce(v_total, 0),
    'appointments_count', coalesce(v_count, 0),
    'avg_ticket', case when coalesce(v_count, 0) > 0 then round(v_total / v_count) else 0 end,
    'upcoming_revenue', coalesce(v_upcoming, 0),
    'upcoming_count', coalesce(v_upcoming_count, 0),
    'collected_revenue', coalesce(v_collected, 0),
    'subscriptions_revenue', coalesce(v_subs, 0),
    'collected_by_month', (
      select coalesce(jsonb_agg(row_to_json(cm)::jsonb), '[]'::jsonb)
      from (
        select
          to_char(months.month, 'YYYY-MM') as month_key,
          coalesce(sum(x.amt), 0)::numeric as amount
        from generate_series(
          date_trunc('month', (now() at time zone v_tz)) - interval '5 months',
          date_trunc('month', (now() at time zone v_tz)),
          interval '1 month'
        ) as months(month)
        left join (
          select date_trunc('month', p.created_at at time zone v_tz) as m, p.amount as amt
          from public.mp_payments p
          where p.business_id = p_business_id and p.status = 'approved'
          union all
          select date_trunc('month', m2.created_at at time zone v_tz) as m, m2.amount_paid as amt
          from public.manual_payments m2
          where m2.business_id = p_business_id
          union all
          select date_trunc('month', sp.created_at at time zone v_tz) as m, sp.amount as amt
          from public.subscription_payments sp
          where sp.business_id = p_business_id
        ) x on x.m = months.month
        group by months.month
        order by months.month
      ) cm
    ),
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
$$;

-- ------------------------------------------------------------
-- 11. Economía: get_business_revenue_report — día a día con
--     subscriptions_revenue por día (campo nuevo, no rompe contrato)
-- ------------------------------------------------------------
create or replace function public.get_business_revenue_report(
  p_business_id uuid, p_from date default null, p_to date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_tz text;
  v_from date;
  v_to date;
  v_days jsonb;
begin
  if auth.uid() is null then raise exception 'NOT_AUTHENTICATED'; end if;
  if not public.has_business_role(p_business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'NOT_AUTHORIZED';
  end if;

  select coalesce(timezone, 'America/Argentina/Buenos_Aires') into v_tz
  from public.businesses where id = p_business_id;

  v_to := coalesce(p_to, (now() at time zone v_tz)::date);
  v_from := coalesce(p_from, date_trunc('month', v_to)::date);

  with day_appts as (
    select a.id, a.start_at, a.auto_completed_at, a.payment_status, a.deposit_amount,
           coalesce((select sum(svc.price) from public.appointment_services svc
                     where svc.appointment_id = a.id), 0) as billed
    from public.appointments a
    where a.business_id = p_business_id
      and (a.start_at at time zone v_tz)::date between v_from and v_to
      and a.status not in ('CANCELLED','REJECTED','EXPIRED')
  ),
  mp as (
    select p.appointment_id,
           coalesce(sum(p.amount), 0) as mp_total
    from public.mp_payments p
    where p.status = 'approved'
      and p.kind in ('deposit','total')
      and p.appointment_id is not null
    group by p.appointment_id
  ),
  manual as (
    select m.appointment_id,
           coalesce(sum(m.amount_paid) filter (where m.method = 'cash'), 0) as cash_handed,
           coalesce(sum(m.change_amount) filter (where m.method = 'cash'), 0) as cash_change,
           coalesce(sum(m.amount_paid) filter (where m.method = 'transfer'), 0) as transfer_manual,
           coalesce(sum(m.amount_paid) filter (where m.method = 'postnet'), 0) as postnet_total
    from public.manual_payments m
    group by m.appointment_id
  ),
  legacy_transfer as (
    select a.id as appointment_id, coalesce(a.deposit_amount, 0) as transfer_legacy
    from day_appts a
    where a.payment_status = 'manual_transfer'
      and coalesce(a.deposit_amount, 0) > 0
      and not exists (select 1 from public.mp_payments p
                      where p.appointment_id = a.id
                        and p.status = 'approved' and p.kind = 'deposit')
      and not exists (select 1 from public.manual_payments m
                      where m.appointment_id = a.id)
  ),
  per_appt as (
    select (a.start_at at time zone v_tz)::date as day,
           a.billed,
           a.auto_completed_at,
           ( coalesce(mp.mp_total, 0) + coalesce(manual.postnet_total, 0)
             + (coalesce(manual.cash_handed, 0) - coalesce(manual.cash_change, 0))
             + coalesce(manual.transfer_manual, 0) + coalesce(lt.transfer_legacy, 0)
           ) as verified
    from day_appts a
    left join mp on mp.appointment_id = a.id
    left join manual on manual.appointment_id = a.id
    left join legacy_transfer lt on lt.appointment_id = a.id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'day', d.day,
           'billed', d.billed,
           'verified_total', d.verified,
           'unverified_total', d.unverified_total,
           'unverified_count', d.unverified_count,
           'pending', d.pending,
           'appointments_count', d.appointments_count,
           'subscriptions_revenue', d.subs_revenue
         ) order by d.day), '[]'::jsonb)
  into v_days
  from (
    select day,
           coalesce(sum(billed), 0) as billed,
           coalesce(sum(verified), 0) as verified,
           coalesce(sum(billed) filter (where auto_completed_at is not null and verified = 0), 0) as unverified_total,
           count(*) filter (where auto_completed_at is not null and verified = 0) as unverified_count,
           coalesce(sum(billed) filter (where verified = 0), 0) as pending,
           count(*) as appointments_count,
           ( coalesce((select sum(sp.amount) from public.subscription_payments sp
                       where sp.business_id = p_business_id
                         and (sp.created_at at time zone v_tz)::date = day), 0)
             + coalesce((select sum(mp2.amount) from public.mp_payments mp2
                         where mp2.business_id = p_business_id
                           and mp2.kind = 'membership' and mp2.status = 'approved'
                           and (mp2.created_at at time zone v_tz)::date = day), 0)
           ) as subs_revenue
    from per_appt
    group by day
  ) d;

  return jsonb_build_object(
    'from', v_from,
    'to', v_to,
    'days', coalesce(v_days, '[]'::jsonb)
  );
end;
$$;

-- ------------------------------------------------------------
-- 12. Economía: get_business_cash_close — categoría "Suscripciones"
--     (total + count del día; NO altera billed/verified de turnos)
-- ------------------------------------------------------------
create or replace function public.get_business_cash_close(p_business_id uuid, p_day date default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = 'public'
as $$
declare
  v_tz text;
  v_day date;
  v_billed numeric := 0;
  v_verified_total numeric := 0;
  v_credit numeric := 0; v_credit_count int := 0;
  v_debit numeric := 0; v_debit_count int := 0;
  v_mp_other numeric := 0; v_mp_other_count int := 0;
  v_cash_handed numeric := 0; v_cash_change numeric := 0; v_cash_count int := 0;
  v_transfer numeric := 0; v_transfer_count int := 0;
  v_unverified_total numeric := 0; v_unverified_count int := 0;
  v_unverified_list jsonb := '[]'::jsonb;
  v_cash_net numeric;
  v_pending numeric := 0;
  v_to_refund jsonb := '[]'::jsonb;
  v_refund_total numeric := 0;
  v_subs numeric := 0; v_subs_count int := 0;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if not public.has_business_role(p_business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'NOT_AUTHORIZED';
  end if;

  select coalesce(timezone, 'America/Argentina/Buenos_Aires') into v_tz
  from public.businesses where id = p_business_id;

  v_day := coalesce(p_day, (now() at time zone v_tz)::date);

  -- Suscripciones del día (manuales + MP membership aprobados).
  select coalesce(sum(x.amt), 0)::numeric, coalesce(sum(x.cnt), 0)::int
  into v_subs, v_subs_count
  from (
    select sum(sp.amount) as amt, count(*)::int as cnt
    from public.subscription_payments sp
    where sp.business_id = p_business_id
      and (sp.created_at at time zone v_tz)::date = v_day
    union all
    select sum(mp.amount) as amt, count(*)::int as cnt
    from public.mp_payments mp
    where mp.business_id = p_business_id and mp.kind = 'membership'
      and mp.status = 'approved'
      and (mp.created_at at time zone v_tz)::date = v_day
  ) x;

  with day_appts as (
    select a.id, a.customer_name, a.start_at, a.end_at,
           a.payment_status, a.deposit_amount, a.auto_completed_at,
           coalesce((select sum(svc.price) from public.appointment_services svc
                     where svc.appointment_id = a.id), 0) as billed
    from public.appointments a
    where a.business_id = p_business_id
      and (a.start_at at time zone v_tz)::date = v_day
      and a.status not in ('CANCELLED','REJECTED','EXPIRED')
  ),
  mp as (
    select p.appointment_id,
           coalesce(sum(p.amount) filter (where p.raw_payload->>'payment_type' = 'credit_card'), 0) as credit,
           coalesce(sum(p.amount) filter (where p.raw_payload->>'payment_type' = 'debit_card'), 0) as debit,
           coalesce(sum(p.amount) filter (where coalesce(p.raw_payload->>'payment_type','')
                                                 not in ('credit_card','debit_card')), 0) as mp_other
    from public.mp_payments p
    where p.status = 'approved'
      and p.kind in ('deposit','total')
      and p.appointment_id is not null
    group by p.appointment_id
  ),
  manual as (
    select m.appointment_id,
           coalesce(sum(m.amount_paid) filter (where m.method = 'cash'), 0) as cash_handed,
           coalesce(sum(m.change_amount) filter (where m.method = 'cash'), 0) as cash_change,
           coalesce(sum(m.amount_paid) filter (where m.method = 'transfer'), 0) as transfer_manual,
           coalesce(sum(m.amount_paid) filter (where m.method = 'postnet' and m.card_type = 'credit'), 0) as postnet_credit,
           coalesce(sum(m.amount_paid) filter (where m.method = 'postnet' and m.card_type = 'debit'), 0) as postnet_debit
    from public.manual_payments m
    group by m.appointment_id
  ),
  legacy_transfer as (
    select a.id as appointment_id, coalesce(a.deposit_amount, 0) as transfer_legacy
    from day_appts a
    where a.payment_status = 'manual_transfer'
      and coalesce(a.deposit_amount, 0) > 0
      and not exists (select 1 from public.mp_payments p
                      where p.appointment_id = a.id
                        and p.status = 'approved' and p.kind = 'deposit')
      and not exists (select 1 from public.manual_payments m
                      where m.appointment_id = a.id)
  ),
  per_appt as (
    select a.id, a.customer_name, a.start_at, a.end_at, a.billed, a.auto_completed_at,
           coalesce(mp.credit, 0) + coalesce(manual.postnet_credit, 0) as credit,
           coalesce(mp.debit, 0) + coalesce(manual.postnet_debit, 0) as debit,
           coalesce(mp.mp_other, 0) as mp_other,
           coalesce(manual.cash_handed, 0) as cash_handed,
           coalesce(manual.cash_change, 0) as cash_change,
           coalesce(manual.transfer_manual, 0) + coalesce(lt.transfer_legacy, 0) as transfer_total,
           ( coalesce(mp.credit, 0) + coalesce(manual.postnet_credit, 0)
             + coalesce(mp.debit, 0) + coalesce(manual.postnet_debit, 0)
             + coalesce(mp.mp_other, 0)
             + (coalesce(manual.cash_handed, 0) - coalesce(manual.cash_change, 0))
             + coalesce(manual.transfer_manual, 0) + coalesce(lt.transfer_legacy, 0)
           ) as verified
    from day_appts a
    left join mp on mp.appointment_id = a.id
    left join manual on manual.appointment_id = a.id
    left join legacy_transfer lt on lt.appointment_id = a.id
  ),
  flagged as (
    select *,
           (auto_completed_at is not null and verified = 0) as unverified,
           (verified = 0) as no_method
    from per_appt
  )
  select
    coalesce(sum(billed), 0),
    coalesce(sum(verified), 0),
    coalesce(sum(credit), 0),
    count(*) filter (where credit > 0),
    coalesce(sum(debit), 0),
    count(*) filter (where debit > 0),
    coalesce(sum(mp_other), 0),
    count(*) filter (where mp_other > 0),
    coalesce(sum(cash_handed), 0),
    coalesce(sum(cash_change), 0),
    count(*) filter (where cash_handed > 0 or cash_change > 0),
    coalesce(sum(transfer_total), 0),
    count(*) filter (where transfer_total > 0),
    coalesce(sum(billed) filter (where unverified), 0),
    count(*) filter (where unverified),
    coalesce(jsonb_agg(jsonb_build_object(
               'id', id,
               'customer_name', customer_name,
               'start_at', start_at,
               'end_at', end_at,
               'total', billed
             ) order by start_at) filter (where unverified), '[]'::jsonb),
    coalesce(sum(billed) filter (where no_method), 0)
  into v_billed, v_verified_total,
       v_credit, v_credit_count,
       v_debit, v_debit_count,
       v_mp_other, v_mp_other_count,
       v_cash_handed, v_cash_change, v_cash_count,
       v_transfer, v_transfer_count,
       v_unverified_total, v_unverified_count,
       v_unverified_list,
       v_pending
  from flagged;

  v_cash_net := v_cash_handed - v_cash_change;

  -- A DEVOLVER: dinero que entró y hay que reintegrar.
  --  a) Turnos CANCELLED del día con pagos (MP approved + manuales).
  select coalesce(jsonb_agg(r order by r ->> 'customer_name'), '[]'::jsonb),
         coalesce(sum((r ->> 'pending')::numeric), 0)
  into v_to_refund, v_refund_total
  from (
    select jsonb_build_object(
      'appointment_id', a.id,
      'kind', 'cancelled_paid',
      'customer_name', a.customer_name,
      'start_at', a.start_at,
      'paid', r.paid,
      'refunded', coalesce(rf.total, 0),
      'pending', greatest(0, r.paid - coalesce(rf.total, 0)),
      'reason', 'Turno cancelado con pago recibido'
    ) as r
    from public.appointments a
    join lateral (
      select
        coalesce((select sum(mp.amount) from public.mp_payments mp
                  where mp.appointment_id = a.id and mp.status = 'approved'
                    and mp.kind in ('deposit','total')), 0)
      + coalesce((select sum(m.amount_paid - coalesce(m.change_amount, 0))
                  from public.manual_payments m
                  where m.appointment_id = a.id), 0)
      as paid
    ) r on true
    left join lateral (
      select sum(amount) as total from public.app_refunds ar
      where ar.appointment_id = a.id
    ) rf on true
    where a.business_id = p_business_id
      and a.status = 'CANCELLED'
      and (a.start_at at time zone v_tz)::date = v_day
      and r.paid > 0
      and r.paid - coalesce(rf.total, 0) > 0
  ) sub;

  --  b) Sobrepagos de turnos VIVOS del día (pagado > servicios actuales).
  select coalesce(v_to_refund, '[]'::jsonb) || coalesce(jsonb_agg(r order by r ->> 'customer_name'), '[]'::jsonb),
         coalesce(v_refund_total, 0) + coalesce(sum((r ->> 'pending')::numeric), 0)
  into v_to_refund, v_refund_total
  from (
    select jsonb_build_object(
      'appointment_id', a.id,
      'kind', 'overpay',
      'customer_name', a.customer_name,
      'start_at', a.start_at,
      'paid', r.paid,
      'services_total', s.total,
      'pending', greatest(0, greatest(0, r.paid - s.total) - coalesce(rf.total, 0)),
      'reason', 'Modificación a servicio más barato (saldo a favor)'
    ) as r
    from public.appointments a
    join lateral (
      select
        coalesce((select sum(mp.amount) from public.mp_payments mp
                  where mp.appointment_id = a.id and mp.status = 'approved'
                    and mp.kind in ('deposit','total')), 0)
      + coalesce((select sum(m.amount_paid - coalesce(m.change_amount, 0))
                  from public.manual_payments m
                  where m.appointment_id = a.id), 0)
      as paid
    ) r on true
    join lateral (
      select coalesce(sum(as3.price), 0) as total
      from public.appointment_services as3
      where as3.appointment_id = a.id
    ) s on true
    left join lateral (
      select sum(amount) as total from public.app_refunds ar
      where ar.appointment_id = a.id
    ) rf on true
    where a.business_id = p_business_id
      and a.status not in ('CANCELLED','REJECTED','EXPIRED','NO_SHOW')
      and (a.start_at at time zone v_tz)::date = v_day
      and r.paid > s.total
      and greatest(0, r.paid - s.total) - coalesce(rf.total, 0) > 0
  ) sub;

  v_result := jsonb_build_object(
    'day', v_day,
    'billed', v_billed,
    'verified_total', v_verified_total,
    'credit', jsonb_build_object('total', v_credit, 'count', v_credit_count),
    'debit', jsonb_build_object('total', v_debit, 'count', v_debit_count),
    'mp_other', jsonb_build_object('total', v_mp_other, 'count', v_mp_other_count),
    'cash', jsonb_build_object('net', v_cash_net, 'handed', v_cash_handed,
                               'change', v_cash_change, 'count', v_cash_count),
    'transfer', jsonb_build_object('total', v_transfer, 'count', v_transfer_count),
    'subscriptions', jsonb_build_object('total', v_subs, 'count', v_subs_count),
    'unverified_total', v_unverified_total,
    'unverified_count', v_unverified_count,
    'unverified_appointments', v_unverified_list,
    'pending', v_pending,
    'total_sin_no_verificados', v_billed - v_unverified_total,
    'to_refund', coalesce(v_to_refund, '[]'::jsonb),
    'to_refund_total', coalesce(v_refund_total, 0)
  );

  return v_result;
end;
$$;

-- Grants (patrón del repo: funciones security definer ejecutables por autenticados).
revoke execute on function public.create_customer_subscription(uuid,uuid,uuid,text,text,text,date,integer,text,text) from public, anon;
grant execute on function public.create_customer_subscription(uuid,uuid,uuid,text,text,text,date,integer,text,text) to authenticated;
revoke execute on function public.renew_customer_subscription(uuid,integer,text,text) from public, anon;
grant execute on function public.renew_customer_subscription(uuid,integer,text,text) to authenticated;
revoke execute on function public.update_customer_subscription(uuid,text,text,text,date,date,integer,text,text,text,text) from public, anon;
grant execute on function public.update_customer_subscription(uuid,text,text,text,date,date,integer,text,text,text,text) to authenticated;
revoke execute on function public.get_subscriptions_overview(uuid) from public, anon;
grant execute on function public.get_subscriptions_overview(uuid) to authenticated;