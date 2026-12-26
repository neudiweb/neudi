-- ============================================================
-- 053: Neudi Almacenes — base (Fase F1)
--
-- PURAMENTE ADITIVO: no modifica tablas ni funciones existentes.
-- Crea las tablas del módulo POS (catálogo global + stock por
-- negocio + ventas + caja), sus RPCs y registra el producto
-- 'almacenes' en el catálogo de productos Neudi.
--
-- Todo es idempotente (if not exists / on conflict do nothing /
-- create or replace) para que un re-push futuro no rompa nada.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Producto Neudi: Almacenes ($49.000/mes, trial 14 días)
-- ------------------------------------------------------------
insert into public.products (code, name, description, price_ars, trial_days, is_active, sort_order)
values ('almacenes', 'Neudi Almacenes', 'Punto de venta con escáner de código de barras/QR, stock y caja', 49000, 14, true, 2)
on conflict (code) do nothing;

-- ------------------------------------------------------------
-- 2. Catálogo global: una fila por código (EAN/UPC/interno).
--    Compartido por todos los negocios Almacenes.
-- ------------------------------------------------------------
create table if not exists public.catalog_global (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  nombre text not null,
  marca text not null default '',
  presentacion text not null default '',
  categoria text not null default '',
  imagen_url text not null default '',
  fuente text not null default 'manual' check (fuente in ('manual', 'xlsx', 'api')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_catalog_global_nombre on public.catalog_global (nombre);

drop trigger if exists catalog_global_updated_at on public.catalog_global;
create trigger catalog_global_updated_at before update on public.catalog_global
  for each row execute function public.update_updated_at();

-- ------------------------------------------------------------
-- 3. Stock por negocio (tabla chica: solo lo que ESE negocio vende)
-- ------------------------------------------------------------
create table if not exists public.business_products (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  catalog_id uuid not null references public.catalog_global(id) on delete restrict,
  precio numeric(12,2) not null default 0 check (precio >= 0),
  costo numeric(12,2) not null default 0 check (costo >= 0),
  stock integer not null default 0 check (stock >= 0),
  stock_minimo integer not null default 0 check (stock_minimo >= 0),
  activo boolean not null default true,
  codigo_interno text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (business_id, catalog_id)
);

create index if not exists idx_business_products_business on public.business_products (business_id);
create index if not exists idx_business_products_interno on public.business_products (business_id, codigo_interno);

drop trigger if exists business_products_updated_at on public.business_products;
create trigger business_products_updated_at before update on public.business_products
  for each row execute function public.update_updated_at();

-- ------------------------------------------------------------
-- 4. Ventas y detalles (con snapshot de nombre/precio: las ventas
--    viejas siguen siendo legibles aunque cambie el catálogo)
-- ------------------------------------------------------------
create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid,
  customer_id uuid,
  customer_name text not null default '',
  status text not null default 'completed'
    check (status in ('completed', 'held', 'voided', 'refunded')),
  subtotal numeric(12,2) not null default 0,
  descuento numeric(12,2) not null default 0,
  impuesto numeric(12,2) not null default 0,
  total numeric(12,2) not null default 0,
  pagado numeric(12,2) not null default 0,
  vuelto numeric(12,2) not null default 0,
  payment_method text not null default 'efectivo'
    check (payment_method in ('efectivo', 'transferencia', 'tarjeta', 'mixto', 'fiado')),
  fiado boolean not null default false,
  notes text not null default '',
  till integer not null default 1,
  created_at timestamptz not null default now()
);

create index if not exists idx_sales_business_date on public.sales (business_id, created_at desc);
create index if not exists idx_sales_status on public.sales (business_id, status);

create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  business_id uuid not null,
  catalog_id uuid,
  product_name text not null,
  codigo text not null default '',
  cantidad numeric(10,3) not null default 1 check (cantidad > 0),
  precio_unit numeric(12,2) not null,
  subtotal numeric(12,2) not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_sale_items_sale on public.sale_items (sale_id);

-- ------------------------------------------------------------
-- 5. Caja: turnos y movimientos
-- ------------------------------------------------------------
create table if not exists public.cash_shifts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid,
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  opening_float numeric(12,2) not null default 0,
  expected_cash numeric(12,2) not null default 0,
  counted_cash numeric(12,2),
  difference numeric(12,2),
  cash_sales numeric(12,2) not null default 0,
  transfer_sales numeric(12,2) not null default 0,
  card_sales numeric(12,2) not null default 0,
  fiado_sales numeric(12,2) not null default 0,
  total_sales numeric(12,2) not null default 0,
  sales_count integer not null default 0,
  note text not null default ''
);

create index if not exists idx_cash_shifts_business on public.cash_shifts (business_id, opened_at desc);

create table if not exists public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  shift_id uuid references public.cash_shifts(id) on delete set null,
  kind text not null check (kind in ('in', 'out')),
  amount numeric(12,2) not null check (amount >= 0),
  reason text not null default '',
  user_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_cash_movements_business on public.cash_movements (business_id, created_at desc);

-- ------------------------------------------------------------
-- 6. Ajustes de stock y pagos de clientes (fiado)
-- ------------------------------------------------------------
create table if not exists public.stock_adjustments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid not null references public.business_products(id) on delete cascade,
  product_name text not null default '',
  old_quantity integer not null default 0,
  new_quantity integer not null default 0,
  reason text not null default '',
  user_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_stock_adjustments_business on public.stock_adjustments (business_id, created_at desc);

create table if not exists public.customer_payments (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_id uuid not null references public.customers(id) on delete cascade,
  customer_name text not null default '',
  amount numeric(12,2) not null check (amount > 0),
  note text not null default '',
  user_name text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_customer_payments_business on public.customer_payments (business_id, created_at desc);

-- ------------------------------------------------------------
-- 7. RLS
--    - catalog_global: lectura para autenticados; escritura solo
--      vía RPC (sin policy de escritura).
--    - Tablas de negocio: lectura para miembros del negocio;
--      escritura oficial vía RPC (security definer). Excepción:
--      sales/sale_items permiten INSERT de miembros (ventas en
--      espera y borradores offline).
-- ------------------------------------------------------------
alter table public.catalog_global enable row level security;
alter table public.business_products enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.cash_shifts enable row level security;
alter table public.cash_movements enable row level security;
alter table public.stock_adjustments enable row level security;
alter table public.customer_payments enable row level security;

drop policy if exists "alm_catalog_read" on public.catalog_global;
create policy "alm_catalog_read" on public.catalog_global
  for select to authenticated using (true);

drop policy if exists "alm_bp_select" on public.business_products;
create policy "alm_bp_select" on public.business_products
  for select to authenticated using (is_business_member(business_id));

drop policy if exists "alm_sales_select" on public.sales;
create policy "alm_sales_select" on public.sales
  for select to authenticated using (is_business_member(business_id));

drop policy if exists "alm_sales_insert" on public.sales;
create policy "alm_sales_insert" on public.sales
  for insert to authenticated with check (is_business_member(business_id));

drop policy if exists "alm_sale_items_select" on public.sale_items;
create policy "alm_sale_items_select" on public.sale_items
  for select to authenticated using (is_business_member(business_id));

drop policy if exists "alm_sale_items_insert" on public.sale_items;
create policy "alm_sale_items_insert" on public.sale_items
  for insert to authenticated with check (is_business_member(business_id));

drop policy if exists "alm_cash_shifts_select" on public.cash_shifts;
create policy "alm_cash_shifts_select" on public.cash_shifts
  for select to authenticated using (is_business_member(business_id));

drop policy if exists "alm_cash_movements_select" on public.cash_movements;
create policy "alm_cash_movements_select" on public.cash_movements
  for select to authenticated using (is_business_member(business_id));

drop policy if exists "alm_stock_adjustments_select" on public.stock_adjustments;
create policy "alm_stock_adjustments_select" on public.stock_adjustments
  for select to authenticated using (is_business_member(business_id));

drop policy if exists "alm_customer_payments_select" on public.customer_payments;
create policy "alm_customer_payments_select" on public.customer_payments
  for select to authenticated using (is_business_member(business_id));

-- ------------------------------------------------------------
-- 8. RPCs del módulo (security definer, patrón neudi)
-- ------------------------------------------------------------

-- 8a. Buscar un código en el catálogo global + estado en el negocio.
create or replace function public.alm_lookup_codigo(p_business_id uuid, p_codigo text)
returns jsonb
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_codigo text := trim(p_codigo);
  v_catalog jsonb;
  v_bp jsonb;
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;

  select jsonb_build_object(
           'id', id, 'codigo', codigo, 'nombre', nombre, 'marca', marca,
           'presentacion', presentacion, 'categoria', categoria,
           'imagen_url', imagen_url, 'fuente', fuente
         )
    into v_catalog
    from public.catalog_global
   where codigo = v_codigo;

  if v_catalog is null then
    return jsonb_build_object('found', false, 'catalog', null, 'business_product', null);
  end if;

  select jsonb_build_object(
           'id', bp.id, 'precio', bp.precio, 'stock', bp.stock,
           'stock_minimo', bp.stock_minimo, 'activo', bp.activo,
           'codigo_interno', bp.codigo_interno
         )
    into v_bp
    from public.business_products bp
   where bp.business_id = p_business_id
     and bp.catalog_id = (v_catalog->>'id')::uuid;

  return jsonb_build_object('found', true, 'catalog', v_catalog, 'business_product', v_bp);
end;
$function$;

revoke execute on function public.alm_lookup_codigo(uuid, text) from public;
grant execute on function public.alm_lookup_codigo(uuid, text) to authenticated;

-- 8b. Alta/actualización de producto: upsert en catálogo global +
--     alta en el negocio (no pisa stock existente).
create or replace function public.alm_upsert_product(
  p_business_id uuid,
  p_codigo text,
  p_nombre text,
  p_marca text default '',
  p_presentacion text default '',
  p_categoria text default '',
  p_precio numeric default null,
  p_costo numeric default null,
  p_stock integer default null,
  p_imagen_url text default ''
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_codigo text := trim(p_codigo);
  v_catalog_id uuid;
  v_bp_id uuid;
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if v_codigo = '' or trim(coalesce(p_nombre, '')) = '' then
    raise exception 'CODIGO_Y_NOMBRE_REQUERIDOS';
  end if;

  insert into public.catalog_global (codigo, nombre, marca, presentacion, categoria, imagen_url)
  values (v_codigo, trim(p_nombre), coalesce(trim(p_marca), ''), coalesce(trim(p_presentacion), ''),
          coalesce(trim(p_categoria), ''), coalesce(trim(p_imagen_url), ''))
  on conflict (codigo) do update set
    nombre = excluded.nombre,
    marca = case when excluded.marca <> '' then excluded.marca else catalog_global.marca end,
    presentacion = case when excluded.presentacion <> '' then excluded.presentacion else catalog_global.presentacion end,
    categoria = case when excluded.categoria <> '' then excluded.categoria else catalog_global.categoria end,
    imagen_url = case when excluded.imagen_url <> '' then excluded.imagen_url else catalog_global.imagen_url end
  returning id into v_catalog_id;

  insert into public.business_products (business_id, catalog_id, precio, costo, stock)
  values (p_business_id, v_catalog_id, coalesce(p_precio, 0), coalesce(p_costo, 0), coalesce(p_stock, 0))
  on conflict (business_id, catalog_id) do update set
    precio = coalesce(p_precio, business_products.precio),
    costo = coalesce(p_costo, business_products.costo)
  returning id into v_bp_id;

  return jsonb_build_object('catalog_id', v_catalog_id, 'business_product_id', v_bp_id);
end;
$function$;

revoke execute on function public.alm_upsert_product(uuid, text, text, text, text, text, numeric, numeric, integer, text) from public;
grant execute on function public.alm_upsert_product(uuid, text, text, text, text, text, numeric, numeric, integer, text) to authenticated;

-- 8c. Crear venta: precios del servidor, descuento de stock atómico
--     (un solo dispositivo puede vender el mismo stock).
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
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if p_items is null or jsonb_array_length(p_items) = 0 then
    raise exception 'SELL_VACIA';
  end if;

  insert into public.sales
    (business_id, user_id, customer_id, customer_name, status, payment_method, fiado, notes, till)
  values
    (p_business_id, auth.uid(), p_customer_id, coalesce(trim(p_customer_name), ''),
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

-- 8d. Ajuste de stock con motivo (queda registrado en stock_adjustments).
create or replace function public.alm_adjust_stock(
  p_business_id uuid,
  p_product_id uuid,
  p_new_quantity integer,
  p_reason text
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_old integer;
  v_nombre text;
  v_user text := '';
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if trim(coalesce(p_reason, '')) = '' then
    raise exception 'MOTIVO_REQUERIDO';
  end if;

  select bp.stock, c.nombre into v_old, v_nombre
    from public.business_products bp
    join public.catalog_global c on c.id = bp.catalog_id
   where bp.id = p_product_id and bp.business_id = p_business_id;

  if not found then
    raise exception 'PRODUCTO_NO_ENCONTRADO';
  end if;

  select coalesce(trim(p.full_name), '') into v_user
    from public.profiles p where p.id = auth.uid();

  update public.business_products set stock = p_new_quantity
   where id = p_product_id and business_id = p_business_id;

  insert into public.stock_adjustments
    (business_id, product_id, product_name, old_quantity, new_quantity, reason, user_name)
  values
    (p_business_id, p_product_id, v_nombre, v_old, p_new_quantity, trim(p_reason), v_user);

  return jsonb_build_object('ok', true, 'old', v_old, 'new', p_new_quantity);
end;
$function$;

revoke execute on function public.alm_adjust_stock(uuid, uuid, integer, text) from public;
grant execute on function public.alm_adjust_stock(uuid, uuid, integer, text) to authenticated;

-- 8e. Pago de cliente (cobro de fiado).
create or replace function public.alm_customer_payment(
  p_business_id uuid,
  p_customer_id uuid,
  p_amount numeric,
  p_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_nombre text;
  v_user text := '';
begin
  if not public.is_business_member(p_business_id) then
    raise exception 'NOT_MEMBER';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'MONTO_INVALIDO';
  end if;

  select name into v_nombre from public.customers
   where id = p_customer_id and business_id = p_business_id;

  if v_nombre is null then
    raise exception 'CLIENTE_NO_ENCONTRADO';
  end if;

  select coalesce(trim(p.full_name), '') into v_user
    from public.profiles p where p.id = auth.uid();

  insert into public.customer_payments
    (business_id, customer_id, customer_name, amount, note, user_name)
  values
    (p_business_id, p_customer_id, v_nombre, p_amount, coalesce(trim(p_note), ''), v_user);

  return jsonb_build_object('ok', true);
end;
$function$;

revoke execute on function public.alm_customer_payment(uuid, uuid, numeric, text) from public;
grant execute on function public.alm_customer_payment(uuid, uuid, numeric, text) to authenticated;