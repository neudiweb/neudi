-- 041_economia_impuestos_reporte.sql
-- Economía v2: resumen diario/semanal/mensual + impuestos del negocio.
--
-- 1) business_taxes: impuestos/comisiones que el dueño carga UNA vez en
--    Configuración ("Mis impuestos") y que el resumen de Economía usa para
--    estimar cuánto se paga de impuesto por período.
--      * calc_kind = 'iva_incluido': el % está DENTRO del precio
--        (monto = total * pct / (100 + pct), ej. IVA 21% → 17,36%).
--      * calc_kind = 'adicional': el % se aplica SOBRE el total
--        (monto = total * pct / 100, ej. tasa municipal 2%).
--    Solo OWNER/ADMIN leen y escriben (RLS, mismo patrón que services).
--
-- 2) get_business_revenue_report(p_business_id, p_from, p_to): facturación
--    DÍA A DÍA de un rango, con la MISMA lógica de pagos que
--    get_business_cash_close (mp_payments approved + manual_payments +
--    transferencia legacy). El front agrega día/semana/mes y estima impuestos.
--    Devuelve por día: billed, verified_total, unverified_total,
--    unverified_count, pending (sin ningún pago), appointments_count.
--    OWNER/ADMIN only.

-- ---------------------------------------------------------------------------
-- 1) business_taxes
-- ---------------------------------------------------------------------------
create table if not exists public.business_taxes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  name text not null,
  pct numeric(6,2) not null check (pct > 0 and pct < 100),
  calc_kind text not null default 'adicional'
    check (calc_kind in ('iva_incluido', 'adicional')),
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (business_id, name)
);

create index if not exists idx_business_taxes_business
  on public.business_taxes (business_id, position);

alter table public.business_taxes enable row level security;

drop policy if exists "Owners and admins read taxes" on public.business_taxes;
create policy "Owners and admins read taxes"
  on public.business_taxes for select
  to authenticated
  using (public.has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

drop policy if exists "Owners and admins create taxes" on public.business_taxes;
create policy "Owners and admins create taxes"
  on public.business_taxes for insert
  to authenticated
  with check (public.has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

drop policy if exists "Owners and admins update taxes" on public.business_taxes;
create policy "Owners and admins update taxes"
  on public.business_taxes for update
  to authenticated
  using (public.has_business_role(business_id, array['OWNER','ADMIN']::business_role[]))
  with check (public.has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

drop policy if exists "Owners and admins delete taxes" on public.business_taxes;
create policy "Owners and admins delete taxes"
  on public.business_taxes for delete
  to authenticated
  using (public.has_business_role(business_id, array['OWNER','ADMIN']::business_role[]));

-- ---------------------------------------------------------------------------
-- 2) get_business_revenue_report: facturación día a día de un rango
-- ---------------------------------------------------------------------------
create or replace function public.get_business_revenue_report(
  p_business_id uuid,
  p_from date default null,
  p_to date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_tz text;
  v_from date;
  v_to date;
  v_days jsonb;
begin
  if auth.uid() is null then
    raise exception 'NOT_AUTHENTICATED';
  end if;
  if not public.has_business_role(p_business_id, array['OWNER','ADMIN']::business_role[]) then
    raise exception 'NOT_AUTHORIZED';
  end if;

  select coalesce(timezone, 'America/Argentina/Buenos_Aires') into v_tz
  from public.businesses where id = p_business_id;

  -- Defaults: mes actual hasta hoy.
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
           'appointments_count', d.appointments_count
         ) order by d.day), '[]'::jsonb)
  into v_days
  from (
    select day,
           coalesce(sum(billed), 0) as billed,
           coalesce(sum(verified), 0) as verified,
           coalesce(sum(billed) filter (where auto_completed_at is not null and verified = 0), 0) as unverified_total,
           count(*) filter (where auto_completed_at is not null and verified = 0) as unverified_count,
           coalesce(sum(billed) filter (where verified = 0), 0) as pending,
           count(*) as appointments_count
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

grant execute on function public.get_business_revenue_report(uuid, date, date) to authenticated;