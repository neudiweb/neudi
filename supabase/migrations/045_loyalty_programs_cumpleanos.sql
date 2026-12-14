-- 045: Programa de fidelidad (estampitas) + cumpleaños opcionales.

create table public.loyalty_programs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  enabled boolean not null default false,
  start_count integer not null default 0 check (start_count >= 0),
  visits_required integer not null default 10 check (visits_required > 0),
  reward_type text not null default 'discount' check (reward_type in ('free_service','discount','custom')),
  reward_service_id uuid references public.services(id) on delete set null,
  any_service boolean not null default false,
  reward_percent integer check (reward_percent is null or (reward_percent > 0 and reward_percent <= 100)),
  custom_reward_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint loyalty_programs_one_per_business unique (business_id)
);

create table public.loyalty_redemptions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  customer_phone text not null,
  customer_name text,
  reward_type text not null check (reward_type in ('free_service','discount','custom')),
  reward_service_id uuid references public.services(id) on delete set null,
  any_service boolean not null default false,
  reward_percent integer,
  custom_reward_text text,
  visits_redeemed integer not null default 0 check (visits_redeemed >= 0),
  redeemed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index loyalty_redemptions_biz_phone_idx on public.loyalty_redemptions (business_id, customer_phone);

-- Cumples opcional (sin año).
alter table public.customers add column birth_month smallint check (birth_month is null or (birth_month >= 1 and birth_month <= 12));
alter table public.customers add column birth_day smallint check (birth_day is null or (birth_day >= 1 and birth_day <= 31));

-- updated_at
create trigger loyalty_programs_updated_at before update on public.loyalty_programs for each row execute function public.update_updated_at();

-- RLS
alter table public.loyalty_programs enable row level security;
alter table public.loyalty_redemptions enable row level security;

create policy "Members can view loyalty programs" on public.loyalty_programs for select to authenticated using (is_business_member(business_id));
create policy "Owners and admins manage loyalty programs" on public.loyalty_programs for all to authenticated using (has_business_role(business_id, array['OWNER'::business_role,'ADMIN'::business_role])) with check (has_business_role(business_id, array['OWNER'::business_role,'ADMIN'::business_role)));

create policy "Members can view redemptions" on public.loyalty_redemptions for select to authenticated using (is_business_member(business_id));
-- El canje lo puede hacer cualquier miembro con acceso (el front lo limita a agenda).
create policy "Members can redeem loyalty" on public.loyalty_redemptions for insert to authenticated with check (is_business_member(business_id));