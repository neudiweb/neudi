-- ============================================================
-- 058: Almacenes — permisos de sección por miembro y venta
-- con stock insuficiente permitido (stock en negativo + aviso)
-- ============================================================

alter table public.business_members add column if not exists section_perms text[];

-- el stock puede quedar en negativo (venta de lo que no estaba cargado)
alter table public.business_products drop constraint if exists business_products_stock_check;

create or replace function public.alm_set_member_perms(
  p_business_id uuid,
  p_member_user_id uuid,
  p_perms text[]
)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_role text;
begin
  select role into v_role
    from public.business_members
   where business_id = p_business_id and user_id = auth.uid();
  if v_role is null or v_role not in ('OWNER', 'ADMIN') then
    raise exception 'NOT_OWNER';
  end if;
  update public.business_members
     set section_perms = p_perms
   where business_id = p_business_id and user_id = p_member_user_id;
end;
$function$;

create or replace function public.alm_member_perms(p_business_id uuid)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  return coalesce(
    (select jsonb_agg(jsonb_build_object('user_id', user_id, 'perms', section_perms))
       from public.business_members
      where business_id = p_business_id),
    '[]'::jsonb);
end;
$function$;

revoke execute on function public.alm_set_member_perms(uuid, uuid, text[]) from public;
grant execute on function public.alm_set_member_perms(uuid, uuid, text[]) to authenticated;
revoke execute on function public.alm_member_perms(uuid) from public;
grant execute on function public.alm_member_perms(uuid) to authenticated;

-- ------------------------------------------------------------
-- alm_create_sale: el stock NO bloquea la venta. Si falta,
-- se descuenta igual (puede quedar negativo) y se devuelve
-- low_stock con los nombres para avisar en la caja.
-- ------------------------------------------------------------
create or replace function public.alm_create_sale(
  p_business_id uuid,
  p_items jsonb,
  p_payment jsonb default '{}'::jsonb,
  p_customer_id uuid default null,
  p_customer_name text default '',
  p_notes text default '',
  p_till integer default 1
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_sale_id uuid;
  v_item jsonb;
  v_pid uuid;
  v_qty numeric;
  v_precio numeric;
  v_stock integer;
  v_nombre text;
  v_subtotal numeric := 0;
  v_descuento numeric := coalesce((p_payment->>'descuento')::numeric, 0);
  v_impuesto numeric := coalesce((p_payment->>'impuesto')::numeric, 0);
  v_total numeric;
  v_method text := coalesce(p_payment->>'method', 'efectivo');
  v_customer uuid := p_customer_id;
  v_name text := trim(coalesce(p_customer_name, ''));
  v_low jsonb := '[]'::jsonb;
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'SELL_VACIA';
  end if;

  if v_method = 'fiado' then
    if v_customer is null then
      if v_name = '' then
        raise exception 'CLIENTE_REQUERIDO_FIADO';
      end if;
      select id into v_customer
        from public.customers
       where business_id = p_business_id and lower(trim(name)) = lower(v_name)
       limit 1;
      if v_customer is null then
        insert into public.customers (business_id, name)
        values (p_business_id, v_name)
        returning id into v_customer;
      end if;
    end if;
  end if;

  insert into public.sales
    (business_id, user_id, customer_id, customer_name, status, payment_method, fiado, notes, till)
  values
    (p_business_id, auth.uid(), v_customer,
     coalesce(v_name, (select name from public.customers where id = v_customer), ''),
     'completed', v_method, v_method = 'fiado', coalesce(p_notes, ''), coalesce(p_till, 1))
  returning id into v_sale_id;

  for v_item in select * from jsonb_array_elements(p_items) loop
    v_pid := (v_item->>'product_id')::uuid;
    v_qty := coalesce((v_item->>'cantidad')::numeric, 1);
    if v_qty <= 0 then
      raise exception 'CANTIDAD_INVALIDA';
    end if;

    select bp.precio, bp.stock, c.nombre
      into v_precio, v_stock, v_nombre
      from public.business_products bp
      join public.catalog_global c on c.id = bp.catalog_id
     where bp.id = v_pid
       and bp.business_id = p_business_id
       and bp.activo;

    if not found then
      raise exception 'PRODUCTO_NO_ENCONTRADO:%', v_pid;
    end if;

    if v_stock < v_qty then
      v_low := v_low || jsonb_build_array(v_nombre);
    end if;

    update public.business_products
       set stock = stock - v_qty
     where id = v_pid
       and business_id = p_business_id;

    insert into public.sale_items
      (sale_id, business_id, catalog_id, product_name, codigo, cantidad, precio_unit, subtotal)
    values
      (v_sale_id, p_business_id,
       (select bp.catalog_id from public.business_products bp where bp.id = v_pid),
       v_nombre,
       coalesce((v_item->>'codigo'), ''),
       v_qty, v_precio, v_qty * v_precio);

    v_subtotal := v_subtotal + v_qty * v_precio;
  end loop;

  v_total := greatest(v_subtotal - v_descuento + v_impuesto, 0);

  update public.sales
     set subtotal = v_subtotal,
         descuento = v_descuento,
         impuesto = v_impuesto,
         total = v_total,
         pagado = coalesce((p_payment->>'pagado')::numeric, v_total),
         vuelto = greatest(coalesce((p_payment->>'pagado')::numeric, v_total) - v_total, 0)
   where id = v_sale_id;

  return jsonb_build_object('sale_id', v_sale_id, 'total', v_total, 'subtotal', v_subtotal, 'low_stock', v_low);
end;
$function$;

revoke execute on function public.alm_create_sale(uuid, jsonb, jsonb, uuid, text, text, integer) from public;
grant execute on function public.alm_create_sale(uuid, jsonb, jsonb, uuid, text, text, integer) to authenticated;