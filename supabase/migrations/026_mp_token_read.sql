-- 026_mp_token_read.sql
-- Fase A2 — RPC de descifrado del token de MP para las Edge Functions.
-- Solo service_role (lo llama mp-create-preference / mp-webhook).
-- El token NUNCA se expone al cliente: la función chequea el claim de rol.

create or replace function public.get_business_mp_token(p_business_id uuid)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_key text;
  v_token text;
begin
  if nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role'
     is distinct from 'service_role' then
    raise exception 'No autorizado';
  end if;

  select encryption_key into v_key
  from public.mp_encryption_config
  limit 1;

  if v_key is null then
    raise exception 'Falta configurar la clave de cifrado MP';
  end if;

  select pgp_sym_decrypt(access_token_enc, v_key) into v_token
  from public.business_mp_configs
  where business_id = p_business_id;

  return v_token;
end;
$$;

revoke all on function public.get_business_mp_token(uuid) from public, anon, authenticated;
-- service_role conserva execute por defecto (no se otorga explícitamente en
-- Supabase; el chequeo de rol adentro es la segunda barrera).
