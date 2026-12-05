-- 019_push_webhook_secret.sql
-- El rol postgres de Supabase no puede hacer ALTER DATABASE SET (no es
-- superusuario), así que el secreto para firmar las llamadas DB -> Edge
-- Function vive en una tabla bloqueada con RLS (sin policies): solo la leen
-- las funciones SECURITY DEFINER dueño de la tabla.
-- El VALOR del secreto se inserta aparte (fuera del repo).

create table if not exists public.push_webhook_config (
  id boolean primary key default true unique,
  webhook_secret text not null
);

alter table public.push_webhook_config enable row level security;

revoke all on public.push_webhook_config from anon, authenticated;

-- (El reemplazo de las funciones para leer de esta tabla vive en la
--  migración 020_push_functions_secret.sql.)


