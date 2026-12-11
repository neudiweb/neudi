-- 035: Saldos manuales con descuento (settled).
--
-- Cuando el dueño confirma "Pagó con transferencia" y el negocio tiene
-- descuento por transferencia, se registra el monto CON descuento y el turno
-- queda saldado (settle_full). Sin algo que lo marque, el cálculo de "cuánto
-- debe" volvería a mostrar la diferencia (el descuento) como saldo pendiente
-- para siempre.
--
-- Solución aditiva: columna `settled` en manual_payments. Un pago con
-- settle_full=true se marca settled; si el turno tiene ALGÚN pago settled,
-- ya no debe nada (record_manual_payment responde NOTHING_OWED) y el
-- historial expone la clave 'settled' para que el front oculte los botones.
-- No toca datos existentes (default false) ni el contrato de las funciones.

-- 1. Columna settled ----------------------------------------------------------
alter table public.manual_payments
  add column if not exists settled boolean not null default false;

-- 2. RPC: registrar un pago manual (con guarda de "ya saldado") --------------
create or replace function public.record_manual_payment(
  p_appointment_id uuid,
  p_method text,
  p_amount_paid numeric,
  p_settle_full boolean default false,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_appt public.appointments%rowtype;
  v_total numeric;
  v_mp_deposit numeric;
  v_mp_total numeric;
  v_manual numeric;
  v_deposit_paid numeric;
  v_paid numeric;
  v_owed numeric;
  v_change numeric;
  v_fully_paid boolean;
  v_remaining numeric;
begin
  if p_method is null or p_method not in ('cash','transfer') then
    return jsonb_build_object('success', false, 'error', 'INVALID_METHOD', 'message', 'Método de pago inválido');
  end if;
  if p_amount_paid is null or p_amount_paid <= 0 then
    return jsonb_build_object('success', false, 'error', 'INVALID_AMOUNT', 'message', 'El monto pagado debe ser mayor a cero');
  end if;

  select * into v_appt from public.appointments where id = p_appointment_id;
  if not found then
    return jsonb_build_object('success', false, 'error', 'NOT_FOUND', 'message', 'Turno no encontrado');
  end if;

  if not has_business_role(v_appt.business_id, array['OWNER','ADMIN']::business_role[]) then
    return jsonb_build_object('success', false, 'error', 'FORBIDDEN', 'message', 'Solo el dueño o un administrador puede registrar pagos');
  end if;

  if v_appt.status not in ('PENDING','REQUIRES_DEPOSIT','DEPOSIT_EXPIRED','CONFIRMED','COMPLETED') then
    return jsonb_build_object('success', false, 'error', 'INVALID_STATUS', 'message', 'Este turno no admite registrar pagos');
  end if;

  -- Turno ya saldado a mano (p. ej. transferencia con descuento): no debe
  -- nada más, aunque la suma de pagos recibidos sea menor al total.
  if exists (
    select 1 from public.manual_payments m
    where m.appointment_id = p_appointment_id and m.settled
  ) then
    return jsonb_build_object('success', false, 'error', 'NOTHING_OWED', 'message', 'Este turno ya está pago');
  end if;

  select coalesce(sum(price), 0) into v_total
  from public.appointment_services
  where appointment_id = p_appointment_id;

  if v_total <= 0 then
    return jsonb_build_object('success', false, 'error', 'NO_PRICE', 'message', 'El turno no tiene precio cargado');
  end if;

  select
    coalesce(sum(amount) filter (where kind = 'deposit' and status = 'approved'), 0),
    coalesce(sum(amount) filter (where kind = 'total' and status = 'approved'), 0)
  into v_mp_deposit, v_mp_total
  from public.mp_payments
  where appointment_id = p_appointment_id;

  select coalesce(sum(amount_paid), 0) into v_manual
  from public.manual_payments
  where appointment_id = p_appointment_id;

  v_deposit_paid := case
    when v_mp_deposit > 0 then v_mp_deposit
    when v_appt.payment_status in ('paid','manual_transfer') then coalesce(v_appt.deposit_amount, 0)
    else 0
  end;

  v_paid := v_deposit_paid + v_mp_total + v_manual;
  v_owed := greatest(0, v_total - v_paid);

  if v_owed <= 0 then
    return jsonb_build_object('success', false, 'error', 'NOTHING_OWED', 'message', 'Este turno ya está pago');
  end if;

  -- El vuelto solo aplica en efectivo; en transferencia el dueño confirma
  -- que recibió (puede registrar el monto con descuento y saldar el turno).
  v_change := case when p_method = 'cash' then greatest(0, p_amount_paid - v_owed) else 0 end;
  v_fully_paid := p_settle_full or (v_paid + p_amount_paid) >= v_total;
  v_remaining := case when v_fully_paid then 0 else greatest(0, v_total - v_paid - p_amount_paid) end;

  insert into public.manual_payments (business_id, appointment_id, method, amount_paid, change_amount, note, collected_by, settled)
  values (v_appt.business_id, p_appointment_id, p_method, p_amount_paid, v_change, p_note, auth.uid(), p_settle_full);

  if v_fully_paid then
    if v_appt.payment_status not in ('paid','manual_transfer') then
      if p_method = 'transfer' then
        -- Equivale a mark_deposit_paid_by_transfer: seña por transferencia +
        -- reactivación del turno (PENDING/REQUIRES_DEPOSIT/DEPOSIT_EXPIRED).
        update public.appointments
        set payment_status = 'manual_transfer',
            deposit_channel = 'transfer',
            deposit_paid_at = now(),
            status = case when v_appt.status in ('PENDING','REQUIRES_DEPOSIT','DEPOSIT_EXPIRED')
                          then 'CONFIRMED'::appointment_status
                          else v_appt.status end,
            updated_at = now()
        where id = p_appointment_id;
      else
        update public.appointments
        set payment_status = 'paid',
            deposit_paid_at = now(),
            status = case when v_appt.status in ('PENDING','REQUIRES_DEPOSIT','DEPOSIT_EXPIRED')
                          then 'CONFIRMED'::appointment_status
                          else v_appt.status end,
            updated_at = now()
        where id = p_appointment_id;
      end if;
    else
      -- La seña ya estaba paga: el pago queda registrado contra el resto/total.
      update public.appointments set updated_at = now() where id = p_appointment_id;
    end if;
  end if;

  return jsonb_build_object(
    'success', true,
    'amount_paid', p_amount_paid,
    'change', v_change,
    'owed', v_owed,
    'fully_paid', v_fully_paid,
    'remaining', v_remaining,
    'message', case when v_fully_paid then 'Pago registrado' else 'Pago parcial registrado' end
  );
end;
$$;

revoke all on function public.record_manual_payment(uuid, text, numeric, boolean, text) from public;
grant execute on function public.record_manual_payment(uuid, text, numeric, boolean, text) to authenticated;

-- 3. Historial: exponer 'settled' en los pagos manuales -----------------------
create or replace function public.get_appointment_payment_history(p_appointment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_business_id uuid;
begin
  select business_id into v_business_id from public.appointments where id = p_appointment_id;
  if v_business_id is null then
    return '[]'::jsonb;
  end if;

  if not is_business_member(v_business_id) then
    raise exception 'No sos miembro de este negocio';
  end if;

  return coalesce((
    select jsonb_agg(u.row order by u.created_at)
    from (
      select
        jsonb_build_object(
          'mp_payment_id', p.mp_payment_id,
          'kind', p.kind,
          'amount', p.amount,
          'status', p.status,
          'external_reference', p.external_reference,
          'created_at', p.created_at
        ) as row,
        p.created_at
      from public.mp_payments p
      where p.appointment_id = p_appointment_id
      union all
      select
        jsonb_build_object(
          'mp_payment_id', null,
          'kind', case when m.method = 'cash' then 'cash' else 'transfer' end,
          'amount', m.amount_paid,
          'status', 'approved',
          'external_reference', null,
          'change', m.change_amount,
          'settled', m.settled,
          'created_at', m.created_at
        ) as row,
        m.created_at
      from public.manual_payments m
      where m.appointment_id = p_appointment_id
    ) u
  ), '[]'::jsonb);
end;
$$;

revoke all on function public.get_appointment_payment_history(uuid) from public;
grant execute on function public.get_appointment_payment_history(uuid) to authenticated;