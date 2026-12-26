-- ============================================================
-- 054: Neudi Almacenes — Fase F5
-- Turnos de caja (abrir/cerrar/arqueo), movimientos de caja,
-- saldo de clientes por fiado y alta automática de cliente
-- cuando una venta es fiado.
--
-- PURAMENTE ADITIVO (create or replace de alm_create_sale con
-- el mismo signature). Idempotente.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Abrir turno de caja (uno abierto por negocio a la vez)
-- ------------------------------------------------------------
create or replace function public.alm_open_shift(
  p_business_id uuid,
  p_opening_float numeric default 0
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if coalesce(p_opening_float, 0) < 0 then
    raise exception 'FLOAT_INVALIDO';
  end if;

  if exists (
    select 1 from public.cash_shifts
     where business_id = p_business_id and closed_at is null
  ) then
    raise exception 'CAJA_ABIERTA';
  end if;

  insert into public.cash_shifts (business_id, user_id, opening_float)
  values (p_business_id, auth.uid(), coalesce(p_opening_float, 0))
  returning id into v_id;

  return jsonb_build_object('shift_id', v_id);
end;
$function$;

revoke execute on function public.alm_open_shift(uuid, numeric) from public;
grant execute on function public.alm_open_shift(uuid, numeric) to authenticated;

-- ------------------------------------------------------------
-- 2. Movimiento de caja (ingreso/egreso) sobre el turno abierto
-- ------------------------------------------------------------
create or replace function public.alm_add_movement(
  p_business_id uuid,
  p_kind text,
  p_amount numeric,
  p_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_shift uuid;
  v_user text := '';
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if p_kind not in ('in', 'out') then
    raise exception 'KIND_INVALIDO';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'MONTO_INVALIDO';
  end if;

  select id into v_shift
    from public.cash_shifts
   where business_id = p_business_id and closed_at is null
   order by opened_at desc
   limit 1;

  if v_shift is null then
    raise exception 'CAJA_CERRADA';
  end if;

  select coalesce(trim(p.full_name), '') into v_user
    from public.profiles p where p.id = auth.uid();

  insert into public.cash_movements
    (business_id, shift_id, kind, amount, reason, user_name)
  values
    (p_business_id, v_shift, p_kind, p_amount, coalesce(trim(p_reason), ''), v_user);

  return jsonb_build_object('ok', true);
end;
$function$;

revoke execute on function public.alm_add_movement(uuid, text, numeric, text) from public;
grant execute on function public.alm_add_movement(uuid, text, numeric, text) to authenticated;

-- ------------------------------------------------------------
-- 3. Cerrar turno: arma el arqueo (esperado vs contado)
--    esperado = float inicial + ingresos - egresos + ventas en
--    efectivo. Transferencia/tarjeta/fiado NO entran en la caja.
-- ------------------------------------------------------------
create or replace function public.alm_close_shift(
  p_shift_id uuid,
  p_counted_cash numeric
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_shift public.cash_shifts;
  v_now timestamptz := now();
  v_cash numeric := 0;
  v_transfer numeric := 0;
  v_card numeric := 0;
  v_fiado numeric := 0;
  v_count integer := 0;
  v_in numeric := 0;
  v_out numeric := 0;
  v_expected numeric;
begin
  if not public.is_business_member((select business_id from public.cash_shifts where id = p_shift_id)) then
    raise exception 'NOT_MEMBER';
  end if;
  if p_counted_cash is null or p_counted_cash < 0 then
    raise exception 'CONTADO_INVALIDO';
  end if;

  select * into v_shift from public.cash_shifts where id = p_shift_id;
  if v_shift.id is null then
    raise exception 'TURNO_NO_ENCONTRADO';
  end if;
  if v_shift.closed_at is not null then
    raise exception 'TURNO_YA_CERRADO';
  end if;

  select coalesce(sum(total), 0), count(*)
    into v_cash, v_count
    from public.sales
   where business_id = v_shift.business_id
     and status = 'completed'
     and payment_method = 'efectivo'
     and created_at >= v_shift.opened_at
     and created_at < v_now;

  select coalesce(sum(total), 0) into v_transfer
    from public.sales
   where business_id = v_shift.business_id
     and status = 'completed'
     and payment_method = 'transferencia'
     and created_at >= v_shift.opened_at
     and created_at < v_now;

  select coalesce(sum(total), 0) into v_card
    from public.sales
   where business_id = v_shift.business_id
     and status = 'completed'
     and payment_method = 'tarjeta'
     and created_at >= v_shift.opened_at
     and created_at < v_now;

  select coalesce(sum(total), 0) into v_fiado
    from public.sales
   where business_id = v_shift.business_id
     and status = 'completed'
     and payment_method = 'fiado'
     and created_at >= v_shift.opened_at
     and created_at < v_now;

  select coalesce(sum(amount) filter (where kind = 'in'), 0),
         coalesce(sum(amount) filter (where kind = 'out'), 0)
    into v_in, v_out
    from public.cash_movements
   where business_id = v_shift.business_id
     and created_at >= v_shift.opened_at
     and created_at < v_now;

  v_expected := v_shift.opening_float + v_in - v_out + v_cash;

  update public.cash_shifts
     set closed_at = v_now,
         expected_cash = v_expected,
         counted_cash = p_counted_cash,
         difference = p_counted_cash - v_expected,
         cash_sales = v_cash,
         transfer_sales = v_transfer,
         card_sales = v_card,
         fiado_sales = v_fiado,
         total_sales = v_cash + v_transfer + v_card + v_fiado,
         sales_count = v_count
   where id = p_shift_id;

  return jsonb_build_object(
    'expected', v_expected, 'counted', p_counted_cash,
    'difference', p_counted_cash - v_expected,
    'cash_sales', v_cash, 'transfer_sales', v_transfer,
    'card_sales', v_card, 'fiado_sales', v_fiado,
    'total_sales', v_cash + v_transfer + v_card + v_fiado,
    'sales_count', v_count, 'movements_in', v_in, 'movements_out', v_out
  );
end;
$function$;

revoke execute on function public.alm_close_shift(uuid, numeric) from public;
grant execute on function public.alm_close_shift(uuid, numeric) to authenticated;

-- ------------------------------------------------------------
-- 4. Saldos de clientes (fiado vendido − pagos registrados)
-- ------------------------------------------------------------
create or replace function public.alm_customer_balances(p_business_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_rows jsonb;
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;

  select coalesce(jsonb_agg(r order by r.debt desc), '[]'::jsonb) into v_rows
  from (
    select c.id as customer_id,
           c.name,
           coalesce(f.total, 0) - coalesce(p.total, 0) as debt,
           greatest(coalesce(f.last_at, '-infinity'::timestamptz),
                    coalesce(p.last_at, '-infinity'::timestamptz)) as last_at
      from public.customers c
      left join (
        select customer_id, sum(total) as total, max(created_at) as last_at
          from public.sales
         where business_id = p_business_id and fiado and status = 'completed'
           and customer_id is not null
         group by customer_id
      ) f on f.customer_id = c.id
      left join (
        select customer_id, sum(amount) as total, max(created_at) as last_at
          from public.customer_payments
         where business_id = p_business_id
         group by customer_id
      ) p on p.customer_id = c.id
     where c.business_id = p_business_id
       and c.archived_at is null
       and (coalesce(f.total, 0) > 0 or coalesce(p.total, 0) > 0)
  ) r;

  return v_rows;
end;
$function$;

revoke execute on function public.alm_customer_balances(uuid) from public;
grant execute on function public.alm_customer_balances(uuid) to authenticated;

-- ------------------------------------------------------------
-- 5. alm_create_sale (mismo signature): si el cobro es fiado,
--    resuelve el cliente por nombre y lo crea si no existe.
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

    update public.business_products
       set stock = stock - v_qty
     where id = v_pid
       and business_id = p_business_id
       and stock >= v_qty;

    if not found then
      raise exception 'STOCK_INSUFICIENTE:%', v_nombre;
    end if;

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

  return jsonb_build_object('sale_id', v_sale_id, 'total', v_total, 'subtotal', v_subtotal);
end;
$function$;

revoke execute on function public.alm_create_sale(uuid, jsonb, jsonb, uuid, text, text, integer) from public;
grant execute on function public.alm_create_sale(uuid, jsonb, jsonb, uuid, text, text, integer) to authenticated;