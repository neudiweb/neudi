-- 037: Descuento configurable también en EFECTIVO (p_amount_due).
--
-- El descuento de configuración (Configuración → Pagos:
-- deposit_transfer_discount_enabled / _percent) hasta ahora solo se
-- aplicaba a la transferencia: "Pagó con transferencia" registra el
-- monto con descuento y salda el turno (settled). Ahora el dueño puede
-- aplicarlo también al cobrar en efectivo: el front manda el monto con
-- descuento que realmente se debe en ESE cobro (p_amount_due) y el
-- servidor calcula el vuelto y el "queda pago" contra ese monto.
--
-- Aditivo: parámetro opcional con default null. Sin p_amount_due el
-- comportamiento es idéntico al anterior (vuelto contra lo que debe el
-- turno). Un pago parcial sigue registrándose sin descuento y el saldo
-- restante se calcula contra el total (el descuento solo salda).

drop function if exists public.record_manual_payment(uuid, text, numeric, boolean, text);

create or replace function public.record_manual_payment(
  p_appointment_id uuid,
  p_method text,
  p_amount_paid numeric,
  p_settle_full boolean default false,
  p_note text default null,
  p_amount_due numeric default null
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
  v_due numeric;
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

  -- Monto que realmente se debe en este cobro: con descuento configurado
  -- el front manda el monto con descuento (p_amount_due); sin él, lo que
  -- debe el turno. Nunca puede superar lo que se debe.
  v_due := case
    when p_amount_due is null or p_amount_due <= 0 then v_owed
    else least(p_amount_due, v_owed)
  end;

  -- El vuelto solo aplica en efectivo; se calcula contra el monto con
  -- descuento (si lo hay). En transferencia el dueño confirma que recibió.
  v_change := case when p_method = 'cash' then greatest(0, p_amount_paid - v_due) else 0 end;
  v_fully_paid := p_settle_full or p_amount_paid >= v_due;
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

revoke all on function public.record_manual_payment(uuid, text, numeric, boolean, text, numeric) from public;
grant execute on function public.record_manual_payment(uuid, text, numeric, boolean, text, numeric) to authenticated;