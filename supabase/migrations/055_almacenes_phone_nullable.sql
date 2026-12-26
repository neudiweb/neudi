-- ============================================================
-- 055: Almacenes F5 — phone de customers nullable
-- El alta automática de clientes por fiado (054) no tiene
-- teléfono; en agenda el teléfono siempre se envía, así que
-- relajar el NOT NULL no afecta al módulo agenda.
-- ============================================================
alter table public.customers alter column phone drop not null;