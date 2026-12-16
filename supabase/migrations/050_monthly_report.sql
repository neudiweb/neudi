-- 050: Informe mensual por email (decisión 15/12/2026, ideas-futuras.md §2).
--
-- Cron `neudi-monthly-reports`: día 1, 03:00 UTC — ANTES de la purga
-- (neudi-purge-old-appointments, 04:00) para incluir el mes que recién cerró.
-- Invoca la edge function send-monthly-report (Resend, remitente
-- informes@neudiweb.com) con el secreto compartido x-neudi-webhook-secret,
-- mismo patrón que 020/025.
--
-- get_monthly_report_data(p_business_id, p_tz, p_start, p_end): arma los datos
-- del informe de UN negocio para el período [p_start, p_end) en la timezone
-- del negocio (comparación por fecha local, sin depender de offsets):
--  - rows: un objeto por turno (fecha, estado, cliente, servicios, facturado,
--    cobrado MP aprobado, cobrado manual, métodos, devoluciones).
--  - totals: conteos por estado + sumas.
-- Solo lectura (STABLE, SECURITY DEFINER). No toca datos.

create or replace function public.get_monthly_report_data(
  p_business_id uuid,
  p_tz text,
  p_start date,
  p_end date
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rows jsonb;
  v_totals jsonb;
begin
  select coalesce(jsonb_agg(x order by x->>'start_at'), '[]'::jsonb)
  into v_rows
  from (
    select jsonb_build_object(
      'id', a.id,
      'start_at', a.start_at,
      'status', a.status,
      'customer_name', a.customer_name,
      'customer_phone', a.customer_phone,
      'services', coalesce((
        select jsonb_agg(jsonb_build_object('name', s.service_name, 'price', s.price))
        from public.appointment_services s
        where s.appointment_id = a.id
      ), '[]'::jsonb),
      'billed', coalesce((
        select sum(s.price) from public.appointment_services s
        where s.appointment_id = a.id
      ), 0),
      'mp_collected', coalesce((
        select sum(p.amount) from public.mp_payments p
        where p.appointment_id = a.id and p.status = 'approved'
      ), 0),
      'manual_collected', coalesce((
        select sum(p.amount_paid) from public.manual_payments p
        where p.appointment_id = a.id
      ), 0),
      'methods', coalesce((
        select string_agg(distinct p.method::text, ', ')
        from public.manual_payments p
        where p.appointment_id = a.id
      ), ''),
      'refunded', coalesce((
        select sum(r.amount) from public.app_refunds r
        where r.appointment_id = a.id
      ), 0)
    ) as x
    from public.appointments a
    where a.business_id = p_business_id
      and (a.start_at at time zone p_tz)::date >= p_start
      and (a.start_at at time zone p_tz)::date < p_end
  ) t;

  select jsonb_build_object(
    'total', count(*),
    'completed', count(*) filter (where status = 'COMPLETED'),
    'confirmed', count(*) filter (where status = 'CONFIRMED'),
    'no_show', count(*) filter (where status = 'NO_SHOW'),
    'cancelled', count(*) filter (where status in ('CANCELLED', 'REJECTED')),
    'expired', count(*) filter (where status = 'EXPIRED'),
    'pending', count(*) filter (where status in ('PENDING', 'REQUIRES_DEPOSIT'))
  )
  into v_totals
  from public.appointments a
  where a.business_id = p_business_id
    and (a.start_at at time zone p_tz)::date >= p_start
    and (a.start_at at time zone p_tz)::date < p_end;

  return jsonb_build_object('rows', v_rows, 'totals', v_totals);
end;
$$;

-- Agendar el cron (idempotente por nombre, patrón 025/048/049).
do $$
declare
  v_secret text;
begin
  select webhook_secret into v_secret from public.push_webhook_config limit 1;
  if v_secret is null then
    raise exception 'push_webhook_config sin webhook_secret';
  end if;

  if not exists (select 1 from cron.job where jobname = 'neudi-monthly-reports') then
    perform cron.schedule(
      'neudi-monthly-reports',
      '0 3 1 * *',
      $cron$select net.http_post(
        url := 'https://ylpuhvwmtqjleyuaiglz.supabase.co/functions/v1/send-monthly-report',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-neudi-webhook-secret', (select webhook_secret from public.push_webhook_config limit 1)
        ),
        body := '{}'::jsonb
      );$cron$
    );
  end if;
end;
$$;