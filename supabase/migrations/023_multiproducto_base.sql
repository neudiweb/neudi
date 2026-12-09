-- ============================================================
-- 023: Base multi-producto (Fase A0 del plan de pagos v5)
--
-- 1. products: catálogo de productos Neudi (agenda: $29.273/mes,
--    trial 14 días). Lanzar un producto = insertar una fila.
-- 2. business_product_access: accesos por negocio+producto
--    (reemplaza al viejo plan binario; businesses.plan queda por
--    compatibilidad hasta la Fase A3).
-- 3. businesses.product_code: el tipo de negocio que se elige al
--    crear (= primer producto). Fuente para el guard (nombre+tipo).
-- 4. create_business_for_current_user v2: p_product_code, guard
--    (nombre+tipo) único por cuenta, slug auto-único (-2, -3…)
--    y fila de acceso con trial.
-- 5. get_user_businesses v2: agrega product_code/product_name
--    (el onboarding usa esto para grisear combinaciones usadas).
-- 6. Backfill: las cuentas PRO actuales son de PRUEBAS → agenda
--    activa hasta 2099 (siguen funcionando sin acción manual).
-- ============================================================

-- ------------------------------------------------------------
-- 1. Catálogo de productos
-- ------------------------------------------------------------
create table if not exists public.products (
  code text primary key,                -- 'agenda', 'restaurantes', ...
  name text not null,
  description text,
  price_ars numeric(12,2) not null,
  trial_days integer not null default 14,
  is_active boolean not null default true,
  sort_order integer not null default 0
);

alter table public.products enable row level security;

-- El catálogo es público (la página de reservas y el onboarding lo leen).
drop policy if exists "products_select_public" on public.products;
create policy "products_select_public" on public.products
  for select to anon, authenticated using (true);

insert into public.products (code, name, description, price_ars, trial_days, is_active, sort_order)
values ('agenda', 'Neudi Agenda', 'Gestión de turnos y reservas', 29273, 14, true, 1)
on conflict (code) do nothing;

-- ------------------------------------------------------------
-- 2. Accesos por negocio + producto
-- ------------------------------------------------------------
create table if not exists public.business_product_access (
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_code text not null references public.products(code),
  status text not null default 'trial'
    check (status in ('trial','active','grace','expired','cancelled')),
  trial_until timestamptz,              -- trial de N días POR producto
  valid_until timestamptz,              -- activo hasta (webhook approved: +30 días)
  updated_at timestamptz not null default now(),
  primary key (business_id, product_code)
);

-- RLS sin policies: el acceso se lee sólo vía RPCs SECURITY DEFINER.
alter table public.business_product_access enable row level security;

-- ------------------------------------------------------------
-- 3. businesses.product_code — tipo de negocio (= primer producto)
-- ------------------------------------------------------------
alter table public.businesses
  add column if not exists product_code text not null default 'agenda'
  references public.products(code);

-- ------------------------------------------------------------
-- 4. create_business_for_current_user v2
--    - p_product_code: tipo de negocio elegido en el onboarding.
--    - Guard (nombre + tipo) único por cuenta: la misma cuenta no
--      puede tener dos negocios con el mismo nombre Y mismo tipo;
--      el mismo nombre con otro tipo sí se permite.
--    - Slug auto-único en el server (colisión → -2, -3, …; si se
--      agotan, sufijo aleatorio). Hoy la colisión revienta.
--    - Crea la fila de acceso con el trial del producto.
-- ------------------------------------------------------------
drop function if exists public.create_business_for_current_user(text, text, text, text) cascade;

create function public.create_business_for_current_user(
    p_name text,
    p_slug text,
    p_product_code text default 'agenda',
    p_timezone text default 'America/Argentina/Buenos_Aires',
    p_currency text default 'ARS'
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
    v_user_id uuid;
    v_business_id uuid;
    v_base_slug text;
    v_slug text;
    v_product record;
    v_i int;
begin
    v_user_id := auth.uid();
    if v_user_id is null then raise exception 'NOT_AUTHENTICATED'; end if;
    if trim(p_name) = '' then raise exception 'BUSINESS_NAME_REQUIRED'; end if;
    if trim(coalesce(p_slug, '')) = '' then raise exception 'BUSINESS_SLUG_REQUIRED'; end if;

    -- El producto (tipo de negocio) debe existir y estar activo.
    select code, name, trial_days, is_active into v_product
    from public.products where code = coalesce(p_product_code, 'agenda');
    if v_product is null then raise exception 'PRODUCT_NOT_FOUND'; end if;
    if not v_product.is_active then raise exception 'PRODUCT_NOT_AVAILABLE'; end if;

    -- Guard (nombre + tipo) único por cuenta.
    if exists (
        select 1
        from public.business_members bm
        join public.businesses b on b.id = bm.business_id
        where bm.user_id = v_user_id
          and b.product_code = v_product.code
          and lower(btrim(b.name)) = lower(btrim(p_name))
    ) then
        raise exception 'DUPLICATE_NAME_TYPE:%', v_product.name;
    end if;

    -- Slug auto-único.
    v_base_slug := lower(btrim(p_slug));
    v_slug := v_base_slug;
    if exists (select 1 from public.businesses where slug = v_slug) then
        v_slug := null;
        for v_i in 2..99 loop
            if not exists (
                select 1 from public.businesses where slug = v_base_slug || '-' || v_i
            ) then
                v_slug := v_base_slug || '-' || v_i;
                exit;
            end if;
        end loop;
        if v_slug is null then
            v_slug := v_base_slug || '-' || substr(md5(random()::text), 1, 6);
        end if;
    end if;

    insert into public.businesses (name, slug, product_code, timezone, currency)
    values (trim(p_name), v_slug, v_product.code, p_timezone, p_currency)
    returning id into v_business_id;

    insert into public.business_members (business_id, user_id, role)
    values (v_business_id, v_user_id, 'OWNER');

    -- Acceso al producto con el trial del catálogo (Fase A0: sólo el dato;
    -- el gating lo hace la Fase A3).
    insert into public.business_product_access (business_id, product_code, status, trial_until)
    values (v_business_id, v_product.code, 'trial',
            now() + make_interval(days => v_product.trial_days));

    return v_business_id;
end;
$function$;

revoke execute on function public.create_business_for_current_user(text, text, text, text, text) from public;
grant execute on function public.create_business_for_current_user(text, text, text, text, text) to authenticated;

-- ------------------------------------------------------------
-- 5. get_user_businesses v2 — agrega el tipo de negocio.
--    El onboarding lo usa para grisear (nombre+tipo) ya usados.
-- ------------------------------------------------------------
drop function if exists public.get_user_businesses();

create function public.get_user_businesses()
returns table(business_id uuid, name text, slug text, plan text,
              product_code text, product_name text,
              is_active boolean, role business_role)
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
    return query
    select
        b.id,
        b.name,
        b.slug,
        b.plan,
        b.product_code,
        p.name,
        b.is_active,
        bm.role
    from public.business_members bm
    join public.businesses b on b.id = bm.business_id
    left join public.products p on p.code = b.product_code
    where bm.user_id = auth.uid()
    order by b.created_at desc;
end;
$function$;

revoke execute on function public.get_user_businesses() from public;
grant execute on function public.get_user_businesses() to authenticated, anon;

-- ------------------------------------------------------------
-- 6. Lectura de accesos (para Fase A3 y Configuración).
-- ------------------------------------------------------------
create or replace function public.get_business_product_access(p_business_id uuid)
returns table(product_code text, product_name text, status text,
              trial_until timestamptz, valid_until timestamptz, price_ars numeric)
language sql
stable security definer
set search_path to 'public'
as $function$
  select a.product_code, p.name, a.status, a.trial_until, a.valid_until, p.price_ars
  from public.business_product_access a
  join public.products p on p.code = a.product_code
  where a.business_id = p_business_id
    and public.is_business_member(p_business_id);
$function$;

create or replace function public.has_product_access(p_business_id uuid, p_product_code text)
returns boolean
language sql
stable security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
    from public.business_product_access a
    where a.business_id = p_business_id
      and a.product_code = p_product_code
      and public.is_business_member(p_business_id)
      and (
        (a.trial_until is not null and a.trial_until > now())
        or (a.valid_until is not null and a.valid_until + interval '3 days' > now())  -- grace 3 días
        or a.status in ('active', 'grace')
      )
  );
$function$;

revoke execute on function public.get_business_product_access(uuid) from public;
grant execute on function public.get_business_product_access(uuid) to authenticated;

revoke execute on function public.has_product_access(uuid, text) from public;
grant execute on function public.has_product_access(uuid, text) to authenticated;

-- ------------------------------------------------------------
-- 7. Backfill (decisión 2026-12-09): las cuentas PRO actuales son
--    de PRUEBAS → agenda activa hasta 2099, sin acción manual.
-- ------------------------------------------------------------
insert into public.business_product_access (business_id, product_code, status, valid_until)
select b.id, 'agenda', 'active', '2099-01-01T00:00:00+00'
from public.businesses b
where b.plan = 'PRO'
on conflict (business_id, product_code) do nothing;