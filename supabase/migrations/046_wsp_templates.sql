-- 046: Plantillas de mensajes de WhatsApp por negocio (cumpleaños,
-- recordatorio de turno; futuras claves se agregan sin migración).
create table public.wsp_templates (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  template_key text not null,
  message text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint wsp_templates_one_per_key unique (business_id, template_key)
);

create trigger wsp_templates_updated_at before update on public.wsp_templates for each row execute function public.update_updated_at();

alter table public.wsp_templates enable row level security;

create policy "Members can view wsp templates" on public.wsp_templates for select to authenticated using (is_business_member(business_id));
create policy "Owners and admins manage wsp templates" on public.wsp_templates for all to authenticated using (has_business_role(business_id, array['OWNER'::business_role,'ADMIN'::business_role])) with check (has_business_role(business_id, array['OWNER'::business_role,'ADMIN'::business_role]));