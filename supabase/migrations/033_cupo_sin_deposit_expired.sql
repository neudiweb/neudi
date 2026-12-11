-- 033: Los turnos DEPOSIT_EXPIRED (seña no paga) NO ocupan cupo por hora.
-- El hold de la seña venció y el turno no está garantizado hasta reactivarse
-- (confirmar transferencia/cobro), así que no debe impedir que entre otro
-- cliente en ese instante. Se agregan a la lista de estados excluidos del
-- conteo de disponibilidad:
--   - get_available_slots (reserva pública + agenda del dashboard)
--   - get_available_slots_for_date (ambas sobrecargas)
--   - create_public_appointment (validación al crear)
--   - reschedule_appointment (validación de cupo al reagendar)
-- Nota: los turnos siguen viéndose en la agenda con su badge naranja;
-- esto solo cambia el conteo de cupo (max_appointments por hora).
-- Es aditiva/no destructiva: no toca datos existentes.

do $$
declare
  v_fn record;
  v_def text;
  v_new text;
begin
  for v_fn in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'get_available_slots',
        'get_available_slots_for_date',
        'create_public_appointment',
        'reschedule_appointment'
      )
  loop
    v_def := pg_get_functiondef(v_fn.oid);
    -- Idempotente: si ya está parcheada, no se vuelve a tocar.
    if position('''REJECTED'', ''DEPOSIT_EXPIRED''' in v_def) > 0 then
      continue;
    end if;
    v_new := replace(
      v_def,
      '''CANCELLED'', ''EXPIRED'', ''REJECTED''',
      '''CANCELLED'', ''EXPIRED'', ''REJECTED'', ''DEPOSIT_EXPIRED'''
    );
    if v_new is distinct from v_def then
      execute v_new;
    end if;
  end loop;
end;
$$;