-- 044_assigned_staff.sql
-- Personal asignado a turnos: appointments.assigned_employee_id existe desde
-- la migración 014 pero nunca se usó. Esta migración la consolida:
--  1) Limpia referencias colgadas (usuarios que ya no existen en profiles):
--     esas filas pasan a NULL (no se borra nada más).
--  2) FK a profiles(id) ON DELETE SET NULL: si alguien sale del equipo, sus
--     turnos asignados quedan "sin asignar" en vez de colgados.
--  3) Índice para buscar "mis turnos" rápido.
-- Todo aditivo/no destructivo.

update public.appointments set assigned_employee_id = null
where assigned_employee_id is not null
  and not exists (select 1 from public.profiles p where p.id = assigned_employee_id);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'appointments_assigned_employee_id_fkey'
  ) then
    alter table public.appointments
      add constraint appointments_assigned_employee_id_fkey
      foreign key (assigned_employee_id) references public.profiles(id)
      on delete set null;
  end if;
end $$;

create index if not exists idx_appointments_assigned_employee
  on public.appointments (assigned_employee_id);