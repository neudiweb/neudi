import * as React from 'react';
import { supabase } from '@/lib/supabase';
import type { Business } from '@/lib/supabase';

type MpStatus = { connected: boolean; environment?: string; mp_user_id?: string | null; last_validated_at?: string | null };

interface Props {
  business: Business;
  businessId: string;
  role: 'OWNER' | 'ADMIN' | 'STAFF' | undefined;
}

/**
 * Sección "Pagos" de Configuración (fase A1 — plan-pagos.md §6.1):
 * - Tarjeta "Mercado Pago": conectar Access Token (Edge fn mp-validate),
 *   badge conectado, desconectar, toggle "acepto MP" + % de comisión editable.
 * - Tarjeta "Señas": toggle transferencia + alias/CBU + toggle descuento
 *   por transferencia con % default = comisión MP (editable).
 * Solo OWNER/ADMIN gestionan; el resto ve el estado en solo lectura.
 * Responsive ≥460px y 100% vía tokens de tema (clases ed-*).
 */
export function PaymentsSettings({ business, businessId, role: userRole }: Props) {
  const [mpStatus, setMpStatus] = React.useState<MpStatus | null>(null);

  // Formulario de pagos
  const [mpEnabled, setMpEnabled] = React.useState(business.mp_enabled);
  const [mpFeePercent, setMpFeePercent] = React.useState(String(business.mp_fee_percent ?? 8));
  const [transferEnabled, setTransferEnabled] = React.useState(business.deposit_transfer_enabled);
  const [alias, setAlias] = React.useState(business.payment_alias ?? '');
  const [cbu, setCbu] = React.useState(business.payment_cbu ?? '');
  const [discountEnabled, setDiscountEnabled] = React.useState(business.deposit_transfer_discount_enabled);
  const [discountPercent, setDiscountPercent] = React.useState(String(business.deposit_transfer_discount_percent ?? 8));
  const [discountTouched, setDiscountTouched] = React.useState(false);

  const [saving, setSaving] = React.useState(false);
  const [saveMsg, setSaveMsg] = React.useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Conexión MP
  const [token, setToken] = React.useState('');
  const [connecting, setConnecting] = React.useState(false);
  const [connectMsg, setConnectMsg] = React.useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [guideOpen, setGuideOpen] = React.useState(false);

  const canManage = userRole === 'OWNER' || userRole === 'ADMIN';

  const loadStatus = React.useCallback(async () => {
    const { data, error } = await (supabase as any).rpc('get_business_mp_status', {
      p_business_id: businessId,
    });
    if (!error) setMpStatus(data as MpStatus);
  }, [businessId]);

  React.useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  // Sincroniza el form si cambia el negocio (switcher de negocios)
  React.useEffect(() => {
    setMpEnabled(business.mp_enabled);
    setMpFeePercent(String(business.mp_fee_percent ?? 8));
    setTransferEnabled(business.deposit_transfer_enabled);
    setAlias(business.payment_alias ?? '');
    setCbu(business.payment_cbu ?? '');
    setDiscountEnabled(business.deposit_transfer_discount_enabled);
    setDiscountPercent(String(business.deposit_transfer_discount_percent ?? 8));
    setDiscountTouched(false);
    setSaveMsg(null);
    setConnectMsg(null);
    setToken('');
  }, [business.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleConnect = async () => {
    if (connecting || !token.trim()) return;
    setConnecting(true);
    setConnectMsg(null);
    try {
      const { data, error } = await supabase.functions.invoke('mp-validate', {
        body: { business_id: businessId, token: token.trim() },
      });
      if (error) {
        // El body del error puede venir como Response (FunctionsHttpError)
        let msg = 'No se pudo conectar. Intentá de nuevo.';
        try {
          const body = (error as any).context && typeof (error as any).context.json === 'function'
            ? await (error as any).context.json()
            : null;
          if (body?.message) msg = body.message;
          else if (body?.error === 'forbidden') msg = 'Solo el dueño o un administrador puede conectar Mercado Pago.';
        } catch { /* keep default */ }
        setConnectMsg({ kind: 'err', text: msg });
        return;
      }
      const res = data as { ok?: boolean; nickname?: string | null } | null;
      setToken('');
      setConnectMsg({
        kind: 'ok',
        text: res?.ok
          ? `Conectado ✓${res.nickname ? ` (cuenta "${res.nickname}")` : ''}. Ya podés activar los pagos.`
          : 'Conectado ✓',
      });
      await loadStatus();
    } finally {
      setConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    if (!window.confirm('¿Desconectar tu cuenta de Mercado Pago? Los clientes ya no podrán pagar con MP.')) return;
    const { error } = await (supabase as any).rpc('disconnect_business_mp', { p_business_id: businessId });
    if (error) {
      setConnectMsg({ kind: 'err', text: error.message });
      return;
    }
    setMpEnabled(false);
    await loadStatus();
    setConnectMsg({ kind: 'ok', text: 'Cuenta desconectada.' });
  };

  const handleToggleDiscount = (value: boolean) => {
    setDiscountEnabled(value);
    // Al activarse, carga por default el % de comisión MP (decisión v4 #15)
    if (value && !discountTouched) {
      const fee = parseFloat(mpFeePercent.replace(',', '.'));
      if (!Number.isNaN(fee) && fee > 0) setDiscountPercent(String(fee));
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setSaveMsg(null);

    const fee = parseFloat(mpFeePercent.replace(',', '.'));
    const disc = parseFloat(discountPercent.replace(',', '.'));

    const { error } = await (supabase as any).rpc('set_business_payment_settings', {
      p_business_id: businessId,
      p_mp_enabled: mpEnabled,
      p_mp_fee_percent: Number.isNaN(fee) ? null : fee,
      p_transfer_enabled: transferEnabled,
      p_alias: alias.trim() || null,
      p_cbu: cbu.trim() || null,
      p_transfer_discount_enabled: discountEnabled,
      p_transfer_discount_percent: discountEnabled && !Number.isNaN(disc) ? disc : null,
    });

    if (error) {
      setSaveMsg({ kind: 'err', text: error.message.replace(/^.*:\s*/, '') || 'No se pudo guardar.' });
    } else {
      setSaveMsg({ kind: 'ok', text: 'Configuración de pagos guardada.' });
      setTimeout(() => setSaveMsg(null), 3000);
    }
    setSaving(false);
  };

  const hairline = { borderTop: '1px solid var(--ed-hairline, rgba(0,0,0,0.06))' };

  return (
    <div className="mb-10 max-w-2xl">
      <h2 className="ed-section-label mb-4">Pagos</h2>

      {/* ---- Tarjeta Mercado Pago ---- */}
      <div className="ed-card p-6 mb-6">
        <div className="flex items-center justify-between gap-3 mb-4">
          <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>Mercado Pago</p>
          {mpStatus?.connected ? (
            <span
              className="shrink-0 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full"
              style={{
                color: 'var(--color-accent-ink, var(--color-accent-700))',
                background: 'var(--ed-accent-tint)',
                border: '1px solid color-mix(in srgb, var(--color-accent-fill) 28%, transparent)',
              }}
            >
              Conectado ✓
            </span>
          ) : (
            <span
              className="shrink-0 text-[11px] font-semibold uppercase tracking-wider px-2.5 py-1 rounded-full"
              style={{
                color: 'var(--ed-muted)',
                background: 'var(--ed-paper-deep, rgba(0,0,0,0.04))',
                border: '1px solid var(--ed-hairline, rgba(0,0,0,0.08))',
              }}
            >
              Sin conectar
            </span>
          )}
        </div>

        {mpStatus?.connected ? (
          <div className="space-y-4">
            <p className="text-xs" style={{ color: 'var(--ed-muted)' }}>
              Cuenta MP conectada{mpStatus.mp_user_id ? ` (ID ${mpStatus.mp_user_id})` : ''}
              {mpStatus.environment === 'test' ? ' · entorno de PRUEBA' : ' · producción'}.
              Los cobros por Mercado Pago te llegan directo a tu cuenta.
            </p>

            {canManage && (
              <>
                {/* Toggle acepto MP + aviso de comisión (decisión #11) */}
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
                      Acepto pagos con Mercado Pago
                    </p>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                      Tarjeta, dinero en cuenta MP, Rapipago/Pago Fácil y más.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMpEnabled(!mpEnabled)}
                    data-on={mpEnabled}
                    className="ed-switch shrink-0"
                    role="switch"
                    aria-checked={mpEnabled}
                    aria-label="Acepto pagos con Mercado Pago"
                  />
                </div>

                {mpEnabled && (
                  <div
                    className="rounded-xl px-4 py-3 text-xs leading-relaxed"
                    style={{
                      color: 'var(--color-warning-ink, #92400e)',
                      background: 'color-mix(in srgb, var(--color-warning-fill, #f59e0b) 12%, transparent)',
                      border: '1px solid color-mix(in srgb, var(--color-warning-fill, #f59e0b) 30%, transparent)',
                    }}
                  >
                    ⚠️ Mercado Pago cobra una comisión por cada cobro (varía según el medio de pago y tu
                    provincia; con el dinero disponible al instante es aproximadamente 6,6% + IVA ≈ 8%).
                    El "%" de abajo es tu estimación para el recargo que se suma al precio de las señas
                    cuando el servicio lo lleva. Verificala en tu panel de MP.
                  </div>
                )}

                {/* % de comisión */}
                <div>
                  <label htmlFor="mpFeePercent" className="ed-section-label">% de comisión MP</label>
                  <div className="flex items-center gap-2">
                    <input
                      id="mpFeePercent"
                      type="text"
                      inputMode="decimal"
                      value={mpFeePercent}
                      onChange={(e) => setMpFeePercent(e.target.value)}
                      className="ed-input"
                      style={{ maxWidth: '120px' }}
                    />
                    <span className="text-sm" style={{ color: 'var(--ed-muted)' }}>%</span>
                  </div>
                  <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
                    Si lo ponés en 0% nunca se suma recargo (la comisión igual te la descuenta MP de lo
                    que recibís). Este % solo afecta a las señas, nunca al plan de Neudi.
                  </p>
                </div>

                <div style={hairline} />

                <button type="button" onClick={handleDisconnect} className="ed-btn-danger">
                  Desconectar Mercado Pago
                </button>
              </>
            )}
          </div>
        ) : canManage ? (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
              Conectá tu cuenta de Mercado Pago para cobrar señas con tarjeta y más. Las señas van
              directo a tu cuenta: Neudi nunca ve ni toca tu dinero.
            </p>

            <div>
              <label htmlFor="mpToken" className="ed-section-label">Access Token</label>
              <input
                id="mpToken"
                type="password"
                autoComplete="off"
                placeholder="APP_USR-…"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                className="ed-input"
                style={{ fontFamily: 'var(--ed-font-mono)', fontSize: '12px' }}
              />
              <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
                🔒 Se guarda cifrado. Es como una clave: no la compartas con nadie.
                Para probar sin plata real, pegá el Access Token del entorno <strong>Prueba</strong>
                (no procesa pagos reales).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleConnect}
                disabled={connecting || token.trim().length < 10}
                className="ed-btn"
              >
                {connecting ? 'Validando…' : 'Conectar'}
              </button>
              <button
                type="button"
                onClick={() => setGuideOpen(!guideOpen)}
                className="text-xs font-semibold underline"
                style={{ color: 'var(--color-accent-ink, var(--color-accent-700))', background: 'none', border: 'none', cursor: 'pointer', padding: 0 }}
              >
                {guideOpen ? 'Ocultar guía' : '¿Cómo consigo el token?'}
              </button>
            </div>

            {guideOpen && (
              <ol
                className="rounded-xl px-4 py-3 text-xs leading-relaxed space-y-1.5 list-decimal list-inside"
                style={{
                  color: 'var(--ed-ink)',
                  background: 'var(--ed-paper-deep, rgba(0,0,0,0.03))',
                  border: '1px solid var(--ed-hairline, rgba(0,0,0,0.08))',
                }}
              >
                <li>
                  Entrá al{' '}
                  <a
                    href="https://www.mercadopago.com/developers/panel/app"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold underline"
                    style={{ color: 'var(--color-accent-ink, var(--color-accent-700))' }}
                  >
                    panel de desarrolladores de Mercado Pago
                  </a>{' '}
                  e iniciá sesión con tu cuenta de MP.
                </li>
                <li>
                  En <strong>Integraciones</strong>, entrá a tu aplicación (o creá una nueva con
                  "Crear aplicación" y agregale el producto <strong>"Pagos online"</strong>).
                </li>
                <li>
                  Arriba, en el selector de entorno, elegí <strong>Prueba</strong> (para probar sin
                  plata real) o <strong>Producción</strong> (cuando quieras cobrar de verdad).
                </li>
                <li>
                  Andá a <strong>Credenciales</strong> y copiá el <strong>Access Token</strong>{' '}
                  (empieza con <code>APP_USR-…</code>). Ojo: verificá que el selector diga el
                  entorno que querés usar antes de copiarlo.
                </li>
                <li>Pegalo acá y apretá Conectar. Neudi lo valida al instante.</li>
              </ol>
            )}

            {connectMsg && (
              <p
                className="text-xs font-semibold"
                style={{ color: connectMsg.kind === 'ok' ? 'var(--color-success-ink, var(--color-success-700))' : 'var(--ed-danger, #e11d48)' }}
              >
                {connectMsg.text}
              </p>
            )}
          </div>
        ) : (
          <p className="text-xs" style={{ color: 'var(--ed-muted)' }}>
            Solo el dueño o un administrador pueden conectar Mercado Pago.
          </p>
        )}
      </div>

      {/* ---- Tarjeta Señas / transferencia ---- */}
      <form onSubmit={handleSave} className="ed-card p-6">
        <p className="text-sm font-semibold mb-4" style={{ color: 'var(--ed-ink)' }}>Señas por transferencia</p>

        {canManage ? (
          <div className="space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
                  Acepto transferencia
                </p>
                <p className="text-xs mt-0.5 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
                  El cliente transfiere a tu alias/CBU y te avisa por WhatsApp; vos confirmás el pago
                  desde el turno.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransferEnabled(!transferEnabled)}
                data-on={transferEnabled}
                className="ed-switch shrink-0"
                role="switch"
                aria-checked={transferEnabled}
                aria-label="Acepto transferencia"
              />
            </div>

            {transferEnabled && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="paymentAlias" className="ed-section-label">Alias</label>
                    <input
                      id="paymentAlias"
                      type="text"
                      placeholder="mi.alias.mp"
                      value={alias}
                      onChange={(e) => setAlias(e.target.value)}
                      className="ed-input"
                    />
                  </div>
                  <div>
                    <label htmlFor="paymentCbu" className="ed-section-label">CBU</label>
                    <input
                      id="paymentCbu"
                      type="text"
                      inputMode="numeric"
                      placeholder="0000000000000000000000"
                      value={cbu}
                      onChange={(e) => setCbu(e.target.value)}
                      className="ed-input"
                      style={{ fontFamily: 'var(--ed-font-mono)', fontSize: '12px' }}
                    />
                  </div>
                </div>
                <p className="text-xs -mt-2" style={{ color: 'var(--ed-muted)' }}>
                  Con al menos uno de los dos alcanza; cargalos los dos para que el cliente elija.
                </p>

                <div style={hairline} />

                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
                      Ofrecer descuento por transferencia
                    </p>
                    <p className="text-xs mt-0.5 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
                      El cliente que transfiere ve un precio menor que pagando con Mercado Pago — él elige.
                      Si lo desactivás, ambos canales muestran el mismo precio.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleToggleDiscount(!discountEnabled)}
                    data-on={discountEnabled}
                    className="ed-switch shrink-0"
                    role="switch"
                    aria-checked={discountEnabled}
                    aria-label="Ofrecer descuento por transferencia"
                  />
                </div>

                {discountEnabled && (
                  <div>
                    <label htmlFor="discountPercent" className="ed-section-label">% de descuento</label>
                    <div className="flex items-center gap-2">
                      <input
                        id="discountPercent"
                        type="text"
                        inputMode="decimal"
                        value={discountPercent}
                        onChange={(e) => { setDiscountPercent(e.target.value); setDiscountTouched(true); }}
                        className="ed-input"
                        style={{ maxWidth: '120px' }}
                      />
                      <span className="text-sm" style={{ color: 'var(--ed-muted)' }}>%</span>
                    </div>
                    <p className="text-xs mt-1.5 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
                      Por defecto traemos la comisión que cobra MP para que el descuento le gane al recargo.
                      Subilo o bajalo según lo que quieras ofrecer.
                    </p>
                  </div>
                )}
              </>
            )}

            {saveMsg && (
              <p
                className="text-xs font-semibold"
                style={{ color: saveMsg.kind === 'ok' ? 'var(--color-success-ink, var(--color-success-700))' : 'var(--ed-danger, #e11d48)' }}
              >
                {saveMsg.kind === 'ok' ? '✓ ' : ''}{saveMsg.text}
              </p>
            )}

            <div className="pt-1">
              <button type="submit" disabled={saving} className="ed-cta">
                {saving ? 'Guardando…' : 'Guardar cambios de pagos'}
              </button>
            </div>
          </div>
        ) : (
          <p className="text-xs" style={{ color: 'var(--ed-muted)' }}>
            Solo el dueño o un administrador pueden configurar las señas.
            {business.deposit_transfer_enabled && ' Este negocio acepta transferencias por WhatsApp.'}
          </p>
        )}
      </form>
    </div>
  );
}