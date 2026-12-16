-- 048: Cron de mantenimiento de turnos (neudi-appointment-maintenance).
--
-- Contexto: la migración 036 documenta que complete_past_confirmed_appointments()
-- corre "en el mismo cron neudi-appointment-maintenance, cada hora", pero ese job
-- NO existe en este proyecto (solo hay neudi-upcoming-reminders,
-- neudi-expire-deposits y neudi-subscriptions). Consecuencia: los turnos
-- CONFIRMED cuya fecha pasó no se completan solos, los PENDING pasados no
-- expiran y auto_completed_at (cierre de caja, migración 036) nunca se marca.
--
-- Esta migración AGENDA el job faltante. Es aditivo: no toca datos, solo
-- crea un cron.job que invoca las dos funciones ya existentes (007/036).
-- Idempotente por nombre, mismo patrón que 025 (neudi-expire-deposits).

do $$
begin
  if not exists (select 1 from cron.job where jobname = 'neudi-appointment-maintenance') then
    perform cron.schedule(
      'neudi-appointment-maintenance',
      '5 * * * *',
      $cron$select public.complete_past_confirmed_appointments(); select public.expire_past_pending_appointments();$cron$
    );
  end if;
end;
$$;