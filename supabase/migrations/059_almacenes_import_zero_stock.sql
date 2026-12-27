-- ============================================================
-- 059: el importador acepta forzar stock 0 (p_zero_stock),
-- también en re-importaciones (antes el stock solo se fijaba
-- en el alta y la casilla no tenía efecto si el producto ya
-- existía). Sin la bandera, el stock se conserva intacto.
-- ============================================================

create or replace function public.alm_import_products(
  p_business_id uuid,
  p_rows jsonb,
  p_zero_stock boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_row jsonb;
  v_codigo text;
  v_nombre text;
  v_catalog uuid;
  v_is_new boolean;
  v_inserted integer := 0;
  v_updated integer := 0;
  v_skipped integer := 0;
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_codigo := trim(coalesce(v_row->>'codigo', ''));
    v_nombre := trim(coalesce(v_row->>'nombre', ''));
    if v_codigo = '' or v_nombre = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    insert into public.catalog_global (codigo, nombre, marca, presentacion)
    values (
      v_codigo, v_nombre,
      coalesce(trim(v_row->>'marca'), ''),
      coalesce(trim(v_row->>'presentacion'), '')
    )
    on conflict (codigo) do update set
      nombre = excluded.nombre,
      marca = case when excluded.marca <> '' then excluded.marca else catalog_global.marca end,
      presentacion = case when excluded.presentacion <> '' then excluded.presentacion else catalog_global.presentacion end
    returning id into v_catalog;

    insert into public.business_products (business_id, catalog_id, precio, costo, stock, stock_minimo)
    values (
      p_business_id, v_catalog,
      coalesce(nullif(v_row->>'precio', '')::numeric, 0),
      coalesce(nullif(v_row->>'costo', '')::numeric, 0),
      coalesce(nullif(v_row->>'stock', '')::integer, 0),
      coalesce(nullif(v_row->>'stock_minimo', '')::integer, 0)
    )
    on conflict (business_id, catalog_id) do update set
      precio = excluded.precio,
      costo = case when excluded.costo > 0 then excluded.costo else business_products.costo end,
      stock_minimo = case when excluded.stock_minimo > 0 then excluded.stock_minimo else business_products.stock_minimo end,
      stock = case when p_zero_stock then 0 else business_products.stock end
    returning (xmax = 0) into v_is_new;

    if v_is_new then
      v_inserted := v_inserted + 1;
    else
      v_updated := v_updated + 1;
    end if;
  end loop;

  return jsonb_build_object('inserted', v_inserted, 'updated', v_updated, 'skipped', v_skipped);
end;
$function$;

drop function if exists public.alm_import_products(uuid, jsonb);
revoke execute on function public.alm_import_products(uuid, jsonb, boolean) from public;
grant execute on function public.alm_import_products(uuid, jsonb, boolean) to authenticated;