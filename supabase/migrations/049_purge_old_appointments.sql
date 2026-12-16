-- 049: Purga mensual de turnos antiguos (borrado SECO, decidido por el usuario).
--
-- Regla: una vez por mes (día 1, 04:00 UTC) se borran los turnos con end_at
-- hace más de 90 días Y en estado terminal (COMPLETED, CANCELLED, EXPIRED,
-- REJECTED, NO_SHOW). Nunca toca PENDING/CONFIRMED/REQUIRES_DEPOSIT (esos los
-- gestiona neudi-appointment-maintenance, 048).
--
-- Efecto en cascada (FK ON DELETE CASCADE, verificadas): se borran también
-- appointment_services, mp_payments, manual_payments y app_refunds de esos
-- turnos. Aceptado: a los 90 días la ventana de refunds del panel de MP (60
-- días) ya venció y economía/cierre de caja solo muestra el período reciente.
-- El histórico "3 meses para atrás" se consulta en la web (Economía/Clientes).
--
-- El informe mensual por email (idea 2 de ideas-futuras.md) debe correr ANTES
-- de este job (propuesto: día 1, 03:00 UTC) para incluir el mes cerrado.

create or replace function public.purge_old_appointments(p_retention_days integer default 90)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => p_retention_days);
  v_count integer := 0;
begin
  with deleted as (
    delete from public.appointments
    where end_at < v_cutoff
      and status in ('COMPLETED', 'CANCELLED', 'EXPIRED', 'REJECTED', 'NO_SHOW')
    returning 1
  )
  select count(*) into v_count from deleted;

  return jsonb_build_object(
    'success', true,
    'deleted_count', v_count,
    'cutoff', v_cutoff,
    'executed_at', now()
  );
end;
$$;

-- Agendar el cron (idempotente por nombre, patrón 025/048).
do $$
begin
  if not exists (select 1 from cron.job where jobname = 'neudi-purge-old-appointments') then
    perform cron.schedule(
      'neudi-purge-old-appointments',
      '0 4 1 * *',
      $cron$select public.purge_old_appointments();$cron$
    );
  end if;
end;
$$;