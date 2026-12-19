import * as React from 'react';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { getBusinessTaxes, saveBusinessTax, type BusinessTax } from '@/services/economyService';

/**
 * Calculadora de precios (modelo v6 "precio real", plan-pagos.md v6).
 *
 * El precio del servicio ES el precio real que paga el cliente: no se suma
 * ningún recargo automático. Esta calculadora le permite al dueño proyectar
 * impuestos y comisiones (IVA incluido, comisión de MP, impuestos o descuentos
 * propios) para fijar el precio del servicio él mismo, o bien partir de lo
 * que quiere recibir neto y obtener el precio a cobrar.
 *
 * Dos modos (toggle segmentado):
 *   - "Precio del servicio": el dueño ingresa lo que va a cobrar; la
 *     calculadora desglosa IVA incluido, comisión MP y extras, y muestra
 *     cuánto recibe neto.
 *   - "Quiero recibir": el dueño ingresa lo que quiere recibir neto; la
 *     calculadora obtiene el precio a cobrar con la fórmula inversa:
 *       P = N / (1 − comisión − iva/121 − Σt)
 *     (el IVA "incluido" de tasa T representa P·T/(1+T) del precio, p. ej.
 *     21% → P·21/121 ≈ 17,36% del precio).
 *
 * Guard: si la suma de tasas (comisión + IVA + extras) llega al 100% o más,
 * no se puede calcular el modo "quiero recibir" (denominador ≤ 0).
 *
 * "Usar este precio": solo se muestra cuando se pasa onUsePrice (se abre
 * desde el formulario de servicio); devuelve el precio redondeado para
 * completar el campo Precio del formulario.
 */

interface PriceCalculatorProps {
  open: boolean;
  onClose: () => void;
  /** Si se pasa, muestra "Usar este precio" y devuelve el precio a cobrar. */
  onUsePrice?: (price: number) => void;
  /** Precio inicial para el modo "Precio del servicio" (ej. el del formulario). */
  initialPrice?: number;
  /** Si se pasa, carga los impuestos de Configuración → Mis impuestos y
   *  permite guardarlos (globales o solo para este servicio). */
  businessId?: string;
}

type Mode = 'gross' | 'net';

interface ExtraRow {
  id: number;
  name: string;
  pct: string;
}

/** Parsea un número con coma o punto decimal. Devuelve null si es inválido. */
function parseNum(raw: string): number | null {
  const v = parseFloat(String(raw).replace(',', '.'));
  return Number.isFinite(v) ? v : null;
}

const fmtMoney = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`;

export function PriceCalculator({ open, onClose, onUsePrice, initialPrice, businessId }: PriceCalculatorProps) {
  const [mode, setMode] = React.useState<Mode>('gross');
  const [grossPrice, setGrossPrice] = React.useState('');
  const [netAmount, setNetAmount] = React.useState('');
  const [ivaPct, setIvaPct] = React.useState('21');
  const [mpFeePct, setMpFeePct] = React.useState('0');
  const [extras, setExtras] = React.useState<ExtraRow[]>([]);
  const nextId = React.useRef(1);
  // Impuestos cargados en Configuración → Mis impuestos (para precargar y
  // guardar desde acá).
  const [configTaxes, setConfigTaxes] = React.useState<BusinessTax[]>([]);
  const [saveToConfig, setSaveToConfig] = React.useState(true);
  const [savingTaxes, setSavingTaxes] = React.useState(false);
  const [saveMsg, setSaveMsg] = React.useState<string | null>(null);

  useModalBackGesture(open, onClose);

  // Al abrir, resetea a valores por defecto (IVA 21% incluido, comisión 0%)
  // y carga los impuestos de Configuración (el de tipo "IVA incluido" va al
  // campo IVA; los demás quedan como filas de impuestos).
  React.useEffect(() => {
    if (!open) return;
    setMode('gross');
    setGrossPrice(initialPrice && initialPrice > 0 ? String(initialPrice) : '');
    setNetAmount('');
    setIvaPct('21');
    setMpFeePct('0');
    setExtras([]);
    setSaveMsg(null);
    setConfigTaxes([]);
    if (!businessId) return;
    let cancelled = false;
    (async () => {
      const { taxes } = await getBusinessTaxes(businessId);
      if (cancelled) return;
      setConfigTaxes(taxes);
      const ivaTax = taxes.find((t) => t.calc_kind === 'iva_incluido');
      if (ivaTax) setIvaPct(String(ivaTax.pct));
      setExtras(
        taxes
          .filter((t) => t.calc_kind !== 'iva_incluido')
          .map((t) => ({ id: nextId.current++, name: t.name, pct: String(t.pct) })),
      );
    })();
    return () => { cancelled = true; };
  }, [open, initialPrice, businessId]);

  if (!open) return null;

  const iva = parseNum(ivaPct) ?? 0;                 // ej: 21
  const feeRate = (parseNum(mpFeePct) ?? 0) / 100;  // ej: 0.05
  // Cuota de IVA "incluido" sobre el precio: T/(1+T). 21% → 21/121 ≈ 0.1736.
  const ivaShare = iva > 0 ? (iva / 100) / (1 + iva / 100) : 0;
  const extrasRate = extras.reduce((s, r) => s + (parseNum(r.pct) ?? 0) / 100, 0);
  const denominator = 1 - feeRate - ivaShare - extrasRate;
  const invalidDenominator = denominator <= 0;

  const gross = parseNum(grossPrice);
  const net = parseNum(netAmount);

  // Precio a cobrar según el modo.
  let computedPrice: number | null = null;
  if (mode === 'gross') {
    if (gross !== null && gross > 0) computedPrice = Math.round(gross);
  } else if (!invalidDenominator && net !== null && net > 0) {
    computedPrice = Math.round(net / denominator);
  }

  // Desglose sobre el precio a cobrar.
  const breakdown = computedPrice !== null
    ? {
        iva: computedPrice * ivaShare,
        fee: computedPrice * feeRate,
        extras: extras.map((r) => ({
          name: r.name.trim() || 'Impuesto o descuento',
          amount: computedPrice! * ((parseNum(r.pct) ?? 0) / 100),
        })),
        net:
          computedPrice -
          computedPrice * ivaShare -
          computedPrice * feeRate -
          computedPrice * extrasRate,
      }
    : null;

  const addExtra = () => {
    setExtras((rows) => [...rows, { id: nextId.current++, name: '', pct: '' }]);
  };
  const updateExtra = (id: number, patch: Partial<ExtraRow>) => {
    setExtras((rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };
  const removeExtra = (id: number) => {
    setExtras((rows) => rows.filter((r) => r.id !== id));
  };

  /**
   * Guarda los impuestos de la calculadora en Configuración → Mis impuestos
   * (solo si saveToConfig está activo). El campo IVA se guarda como
   * "iva_incluido"; cada fila extra como "adicional". Si un impuesto ya
    * existe con el mismo nombre se actualiza (la BD es unique por nombre).
   */
  const handleSaveTaxes = async () => {
    if (!businessId || savingTaxes) return;
    setSavingTaxes(true);
    setSaveMsg(null);
    const items: Array<{ name: string; pct: number; calc_kind: string }> = [];
    const iva = parseNum(ivaPct) ?? 0;
    if (iva > 0) items.push({ name: 'IVA', pct: iva, calc_kind: 'iva_incluido' });
    for (const row of extras) {
      const pct = parseNum(row.pct) ?? 0;
      const name = row.name.trim();
      if (!name || pct === 0) continue;
      items.push({ name, pct, calc_kind: 'adicional' });
    }
    let failed = false;
    let firstError: string | null = null;
    for (const item of items) {
      // Si ya existe un impuesto con ese nombre, lo actualizamos en vez de
      // insertar (nombre unique en la BD).
      const existing = configTaxes.find((t) => t.name.toLowerCase() === item.name.toLowerCase());
      const { success, error } = await saveBusinessTax(businessId, {
        id: existing?.id,
        name: item.name,
        pct: item.pct,
        calc_kind: item.calc_kind,
      });
      if (!success) {
        failed = true;
        firstError = error ?? 'No se pudo guardar.';
        break;
      }
    }
    setSavingTaxes(false);
    if (failed) {
      setSaveMsg(firstError);
      return;
    }
    // Refresca la lista local para que una segunda edición no duplique.
    const { taxes } = await getBusinessTaxes(businessId);
    setConfigTaxes(taxes);
    setSaveMsg(items.length > 0 ? 'Impuestos guardados en Configuración ✓' : 'Nada para guardar (revisá los porcentajes).');
  };

  const segBtn = (active: boolean): React.CSSProperties => ({
    flex: 1,
    padding: '8px 10px',
    borderRadius: 10,
    fontSize: 12,
    fontWeight: 700,
    border: 'none',
    cursor: 'pointer',
    background: active ? 'var(--ed-ink)' : 'transparent',
    color: active ? 'var(--ed-paper)' : 'var(--ed-muted)',
    transition: 'all 120ms ease',
  });

  return (
    <Modal
      backdropClassName="fixed inset-0 z-[70] bg-black/40 backdrop-blur-sm"
      onBackdropClick={onClose}
      panelClassName="fixed inset-x-4 top-1/2 -translate-y-1/2 z-[80] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-lg"
      testId="price-calculator"
    >
      <div className="ed-modal-panel ed-scroll-slim rounded-3xl overflow-hidden max-h-[85vh] overflow-y-auto">
        {/* Header */}
        <div
          className="sticky top-0 px-6 py-4 flex items-center justify-between"
          style={{ borderBottom: '1px solid var(--ed-hairline)', background: 'var(--ed-paper-deep)' }}
        >
          <div className="flex items-center gap-3">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center"
              style={{ background: 'linear-gradient(140deg, var(--color-accent-600), var(--color-accent-700))', color: '#fff', boxShadow: 'var(--ed-shadow-md)' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                <rect x="4" y="2" width="16" height="20" rx="2" />
                <path d="M8 6h8M8 10h2m4 0h2M8 14h2m4 0h2M8 18h2m4 0h2" strokeLinecap="round" />
              </svg>
            </div>
            <div>
              <h3 className="text-base font-semibold ed-display" style={{ color: 'var(--ed-ink)' }}>
                Calculadora de impuestos
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--ed-muted)' }}>
                Incluí impuestos y comisiones en el precio del servicio
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-xl transition-colors"
            style={{ color: 'var(--ed-muted)' }}
            aria-label="Cerrar calculadora"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Explicación (venía del formulario de servicio): la única comisión
              real es la de MP; el resto proyecta impuestos dentro del precio. */}
          <div
            className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed"
            style={{
              background: 'color-mix(in srgb, var(--ed-danger, #e11d48) 8%, transparent)',
              border: '1px solid color-mix(in srgb, var(--ed-danger, #e11d48) 28%, transparent)',
              color: 'var(--ed-ink-soft)',
            }}
            role="note"
          >
            La única comisión que se cobra es la de <strong>Mercado Pago</strong> cuando el
            cliente paga con MP. El resto es para proyectar impuestos dentro del precio del
            servicio y llevar tus cuentas al día si estás tributando.
          </div>

          {/* Toggle segmentado */}
          <div
            className="flex items-center gap-1 rounded-xl p-1"
            style={{ border: '1px solid var(--ed-hairline)', background: 'var(--ed-paper-deep)' }}
            role="tablist"
            aria-label="Modo de la calculadora"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'gross'}
              onClick={() => setMode('gross')}
              style={segBtn(mode === 'gross')}
            >
              Precio del servicio
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'net'}
              onClick={() => setMode('net')}
              style={segBtn(mode === 'net')}
            >
              Quiero recibir
            </button>
          </div>

          {/* Entrada principal según modo */}
          {mode === 'gross' ? (
            <div>
              <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>
                ¿Cuánto vas a cobrarle al cliente?
              </label>
              <div className="relative" style={{ maxWidth: 220 }}>
                <input
                  type="text"
                  inputMode="decimal"
                  value={grossPrice}
                  onChange={(e) => setGrossPrice(e.target.value)}
                  placeholder="Ej: 25000"
                  aria-label="Precio del servicio"
                  className="ed-input pr-12"
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold pointer-events-none" style={{ color: 'var(--ed-muted)' }}>ARS</span>
              </div>
              <p className="text-[11px] mt-1.5" style={{ color: 'var(--ed-muted)' }}>
                Es el precio real que paga el cliente. Abajo ves cuánto te queda neto.
              </p>
            </div>
          ) : (
            <div>
              <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>
                ¿Cuánto querés recibir (neto)?
              </label>
              <div className="relative" style={{ maxWidth: 220 }}>
                <input
                  type="text"
                  inputMode="decimal"
                  value={netAmount}
                  onChange={(e) => setNetAmount(e.target.value)}
                  placeholder="Ej: 20000"
                  aria-label="Monto neto a recibir"
                  className="ed-input pr-12"
                />
                <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold pointer-events-none" style={{ color: 'var(--ed-muted)' }}>ARS</span>
              </div>
              <p className="text-[11px] mt-1.5" style={{ color: 'var(--ed-muted)' }}>
                La calculadora obtiene el precio que tenés que cobrar para que te quede ese monto.
              </p>
            </div>
          )}

          {/* Parámetros: IVA + comisión MP */}
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>
                IVA (%) — incluido en el precio
              </label>
              <div className="relative" style={{ maxWidth: 140 }}>
                <input
                  type="text"
                  inputMode="decimal"
                  value={ivaPct}
                  onChange={(e) => setIvaPct(e.target.value)}
                  aria-label="Porcentaje de IVA"
                  className="ed-input pr-8"
                  style={{ color: 'var(--ed-muted)' }}
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold pointer-events-none" style={{ color: 'var(--ed-muted)' }}>%</span>
              </div>
              <p className="text-[10px] mt-1 leading-snug" style={{ color: 'var(--ed-muted)' }}>
                Se calcula como P × {ivaPct || 21}/(100+{ivaPct || 21}) ≈ {iva > 0 ? ((iva / 100) / (1 + iva / 100) * 100).toFixed(2).replace('.', ',') : '0'}% del precio. Editable.
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>
                Comisión MP (%)
              </label>
              <div className="relative" style={{ maxWidth: 140 }}>
                <input
                  type="text"
                  inputMode="decimal"
                  value={mpFeePct}
                  onChange={(e) => setMpFeePct(e.target.value)}
                  aria-label="Porcentaje de comisión de Mercado Pago"
                  className="ed-input pr-8"
                />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold pointer-events-none" style={{ color: 'var(--ed-muted)' }}>%</span>
              </div>
              <p className="text-[10px] mt-1 leading-snug" style={{ color: 'var(--ed-muted)' }}>
                La que cobra Mercado Pago cuando el cliente paga con MP. Poné 0 si no la proyectás.
              </p>
            </div>
          </div>

          {/* Filas de impuestos/descuentos propios */}
          {extras.length > 0 && (
            <div className="space-y-2">
              {extras.map((row) => (
                <div key={row.id} className="flex items-center gap-2">
                  <input
                    type="text"
                    value={row.name}
                    onChange={(e) => updateExtra(row.id, { name: e.target.value })}
                    placeholder="Nombre (ej: tasa municipal)"
                    aria-label="Nombre del impuesto o descuento"
                    className="ed-input flex-1 min-w-0"
                    style={{ fontSize: 12 }}
                  />
                  <div className="relative" style={{ width: 110 }}>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={row.pct}
                      onChange={(e) => updateExtra(row.id, { pct: e.target.value })}
                      placeholder="%"
                      aria-label="Porcentaje del impuesto o descuento"
                      className="ed-input pr-7"
                      style={{ fontSize: 12 }}
                    />
                    <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold pointer-events-none" style={{ color: 'var(--ed-muted)' }}>%</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeExtra(row.id)}
                    className="w-8 h-8 flex-shrink-0 flex items-center justify-center rounded-lg transition-colors"
                    style={{ color: 'var(--ed-muted)', border: '1px solid var(--ed-hairline)' }}
                    aria-label="Quitar fila"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
                    </svg>
                  </button>
                </div>
              ))}
              <p className="text-[10px]" style={{ color: 'var(--ed-muted)' }}>
                Los descuentos se cargan con % negativo (ej: −5).
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={addExtra}
            className="ed-btn w-full"
            style={{ fontSize: 12 }}
          >
            + Agregar impuesto o descuento
          </button>

          {/* Guard: suma ≥ 100% */}
          {invalidDenominator && (
            <div
              className="rounded-xl px-3 py-2.5 text-[11px] leading-relaxed"
              style={{
                background: 'color-mix(in srgb, var(--ed-danger, #e11d48) 10%, transparent)',
                border: '1px solid color-mix(in srgb, var(--ed-danger, #e11d48) 30%, transparent)',
                color: 'var(--ed-ink-soft)',
              }}
              role="alert"
            >
              La suma de comisiones, impuestos y descuentos llega al 100% o más: no se puede
              calcular un precio a partir de lo que querés recibir. Revisá los porcentajes.
            </div>
          )}

          {/* Resultado */}
          {computedPrice !== null && breakdown && (
            <div
              className="rounded-2xl p-4 space-y-2"
              style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline-soft)' }}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold" style={{ color: 'var(--ed-ink-soft)' }}>
                  {mode === 'gross' ? 'Precio del servicio' : 'Precio a cobrar'}
                </span>
                <span className="text-xl font-bold ed-display" style={{ color: 'var(--ed-ink)' }}>
                  {fmtMoney(computedPrice)}
                </span>
              </div>
              <div className="space-y-1 pt-2" style={{ borderTop: '1px solid var(--ed-hairline-soft)' }}>
                {iva > 0 && (
                  <div className="flex items-center justify-between text-xs">
                    <span style={{ color: 'var(--ed-muted)' }}>IVA incluido ({ivaPct}%)</span>
                    <span className="font-mono" style={{ color: 'var(--ed-ink-soft)' }}>−{fmtMoney(breakdown.iva)}</span>
                  </div>
                )}
                {feeRate > 0 && (
                  <div className="flex items-center justify-between text-xs">
                    <span style={{ color: 'var(--ed-muted)' }}>Comisión MP ({mpFeePct}%)</span>
                    <span className="font-mono" style={{ color: 'var(--ed-ink-soft)' }}>−{fmtMoney(breakdown.fee)}</span>
                  </div>
                )}
                {breakdown.extras.map((row, i) => (
                  <div key={i} className="flex items-center justify-between text-xs">
                    <span style={{ color: 'var(--ed-muted)' }}>{row.name}</span>
                    <span className="font-mono" style={{ color: 'var(--ed-ink-soft)' }}>
                      {row.amount < 0 ? '+' : '−'}{fmtMoney(Math.abs(row.amount))}
                    </span>
                  </div>
                ))}
                <div className="flex items-center justify-between text-xs font-semibold pt-1" style={{ borderTop: '1px solid var(--ed-hairline-soft)' }}>
                  <span style={{ color: 'var(--ed-ink)' }}>Vos recibís</span>
                  <span className="font-mono" style={{ color: 'var(--color-accent-ink, var(--color-accent-700))' }}>
                    {fmtMoney(breakdown.net)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {computedPrice === null && (
            <p className="text-xs text-center" style={{ color: 'var(--ed-muted)' }}>
              {mode === 'gross'
                ? 'Ingresá el precio que vas a cobrar para ver el desglose.'
                : 'Ingresá el monto neto que querés recibir para calcular el precio.'}
            </p>
          )}

          {/* Guardar impuestos en Configuración → Mis impuestos (opcional) */}
          {businessId && (
            <div
              className="rounded-2xl p-4"
              style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline-soft)' }}
            >
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveToConfig}
                  onChange={(e) => setSaveToConfig(e.target.checked)}
                  className="mt-0.5"
                  aria-label="Guardar impuestos en Mis impuestos"
                />
                <span>
                  <span className="block text-sm font-semibold" style={{ color: 'var(--ed-ink-soft)' }}>
                    Guardar impuestos en Mis impuestos
                  </span>
                  <span className="block text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--ed-muted)' }}>
                    Guarda el IVA y los impuestos de esta calculadora en Configuración → Mis impuestos
                    (se usan después en Economía). Desmarcalo si esto es solo para este servicio.
                  </span>
                </span>
              </label>
              {saveToConfig && (
                <button
                  type="button"
                  onClick={handleSaveTaxes}
                  disabled={savingTaxes}
                  className="ed-btn w-full mt-3"
                  style={{ fontSize: 12 }}
                >
                  {savingTaxes ? 'Guardando…' : 'Guardar impuestos'}
                </button>
              )}
              {saveMsg && (
                <p
                  className="text-[11px] mt-2 font-semibold"
                  style={{ color: saveMsg.includes('✓') ? 'var(--color-accent-ink, #15803d)' : 'var(--ed-danger, #e11d48)' }}
                  role="status"
                >
                  {saveMsg}
                </p>
              )}
            </div>
          )}

          {/* Acciones */}
          <div className="flex items-center justify-end gap-3 pt-1">
            {onUsePrice && computedPrice !== null && (
              <button
                type="button"
                onClick={() => onUsePrice(computedPrice!)}
                className="ed-cta"
              >
                Usar este precio
              </button>
            )}
            <button type="button" onClick={onClose} className="ed-btn">
              Cerrar
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}