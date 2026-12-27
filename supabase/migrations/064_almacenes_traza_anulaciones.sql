-- Almacenes: trazabilidad de anulaciones (quien/cuando/motivo) en sales.
-- stock_adjustments ya existe (053) con user_name/old/new/reason; aqui solo
-- agregamos columnas de anulado y las llenamos desde alm_void_sale.

alter table public.sales add column if not exists voided_by uuid;
alter table public.sales add column if not exists voided_at timestamptz;
alter table public.sales add column if not exists void_reason text;

create or replace function public.alm_void_sale(p_sale_id uuid, p_reason text default '')
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_sale public.sales%rowtype;
  v_role text;
  v_qty numeric;
  v_catalog uuid;
  v_pid uuid;
begin
  select * into v_sale from public.sales where id = p_sale_id;
  if not found then
    raise exception 'VENTA_NO_ENCONTRADA';
  end if;

  select role into v_role
    from public.business_members
   where business_id = v_sale.business_id and user_id = auth.uid();
  if v_role is null or v_role not in ('OWNER', 'ADMIN') then
    raise exception 'SOLO_OWNER_ADMIN';
  end if;

  if v_sale.status <> 'completed' then
    raise exception 'VENTA_NO_ANULABLE';
  end if;

  update public.sales
     set status = 'voided',
         voided_by = auth.uid(),
         voided_at = now(),
         void_reason = trim(coalesce(p_reason, '')),
         notes = trim(coalesce(notes, '') || ' | Anulada' ||
           case when coalesce(trim(p_reason), '') <> '' then ': ' || trim(p_reason) else '' end)
   where id = p_sale_id;

  for v_qty, v_catalog in
    select si.cantidad, si.catalog_id
      from public.sale_items si
     where si.sale_id = p_sale_id
  loop
    select bp.id into v_pid
      from public.business_products bp
     where bp.business_id = v_sale.business_id and bp.catalog_id = v_catalog
     limit 1;
    if v_pid is not null then
      update public.business_products
         set stock = stock + v_qty
       where id = v_pid and business_id = v_sale.business_id;
    end if;
  end loop;

  return jsonb_build_object('ok', true);
end;
$function$;

revoke execute on function public.alm_void_sale(uuid, text) from public;
grant execute on function public.alm_void_sale(uuid, text) to authenticated;