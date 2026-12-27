-- Almacenes: eliminar productos (papelera por fila y borrado masivo, sin confirmación).
-- Mismo guardiamiento que alm_upsert_product: miembros del negocio.

create or replace function public.alm_delete_products(p_business_id uuid, p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_n integer := 0;
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  delete from public.business_products
   where business_id = p_business_id and id = any (p_ids);
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;

revoke execute on function public.alm_delete_products(uuid, uuid[]) from public;
grant execute on function public.alm_delete_products(uuid, uuid[]) to authenticated;