import * as React from 'react';
import {
  type BusinessTax,
  getBusinessTaxes,
  saveBusinessTax,
  deleteBusinessTax,
} from '@/services/economyService';

/**
 * "Mis impuestos" (Configuración): el dueño carga UNA vez sus impuestos y
 * comisiones (IVA 21% incluido, tasa municipal 2%, comisión MP 8%…) y el
 * resumen de Economía los usa para estimar cuánto se paga de impuesto por
 * período. Tabla business_taxes (solo OWNER/ADMIN, lo valida RLS).
 */

type CalcKind = 'iva_incluido' | 'adicional';

export function TaxesSettings({ businessId }: { businessId: string }) {
  const [taxes, setTaxes] = React.useState<BusinessTax[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  // Formulario nuevo/edición
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [name, setName] = React.useState('');
  const [pct, setPct] = React.useState('');
  const [kind, setKind] = React.useState<CalcKind>('iva_incluido');
  const [saving, setSaving] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);
  // Ayuda "?" de las dos formas de cálculo (se muestra debajo del selector).
  const [calcHelpOpen, setCalcHelpOpen] = React.useState(false);

  const reload = React.useCallback(async () => {
    setLoading(true);
    const { taxes: data, error: err } = await getBusinessTaxes(businessId);
    setTaxes(data);
    setError(err ?? null);
    setLoading(false);
  }, [businessId]);

  React.useEffect(() => {
    void reload();
  }, [reload]);

  const startEdit = (t: BusinessTax) => {
    setEditingId(t.id);
    setName(t.name);
    setPct(String(t.pct));
    setKind(t.calc_kind === 'iva_incluido' ? 'iva_incluido' : 'adicional');
    setFormError(null);
  };

  const cancelEdit = () => {
    setEditingId(null);
    setName('');
    setPct('');
    setKind('iva_incluido');
    setFormError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const pctNum = parseFloat(String(pct).replace(',', '.'));
    if (!name.trim()) {
      setFormError('Poné un nombre (ej. "IVA", "Tasa municipal").');
      return;
    }
    if (!Number.isFinite(pctNum) || pctNum <= 0 || pctNum >= 100) {
      setFormError('El porcentaje tiene que ser un número entre 0 y 100.');
      return;
    }
    setSaving(true);
    setFormError(null);
    const { success, error: err } = await saveBusinessTax(businessId, {
      id: editingId ?? undefined,
      name: name.trim(),
      pct: pctNum,
      calc_kind: kind,
    });
    setSaving(false);
    if (!success) {
      setFormError(err ?? 'No se pudo guardar.');
      return;
    }
    cancelEdit();
    void reload();
  };

  const handleDelete = async (t: BusinessTax) => {
    if (!window.confirm(`¿Borrar "${t.name}"?`)) return;
    const { error: err } = await deleteBusinessTax(t.id);
    if (err) {
      setError(err);
      return;
    }
    if (editingId === t.id) cancelEdit();
    void reload();
  };

  const inputStyle: React.CSSProperties = {
    background: 'var(--ed-surface-hover)',
    border: '1px solid var(--ed-hairline)',
    color: 'var(--ed-ink)',
  };

  return (
    <div className="mb-10 max-w-2xl">
      <h2 className="ed-section-label mb-2">Mis impuestos</h2>
      <p className="text-sm mb-1" style={{ color: 'var(--ed-muted)' }}>
        Cargá tus impuestos y comisiones (IVA, tasa municipal, comisión de
        Mercado Pago…). El resumen de Economía usa estos porcentajes para
        estimar cuánto pagás de impuesto por día, semana y mes.
      </p>
      <p className="text-sm mb-4" style={{ color: 'var(--ed-muted)' }}>
        Esto sirve <strong style={{ color: 'var(--ed-ink-soft)' }}>solo para mostrar los impuestos
        visualmente en Economía</strong>: no descuentan nada de tus precios ni de
        tus turnos. Son estimaciones para que lleves tus cuentas al día.
      </p>

      <div className="ed-card p-6">
        {loading ? (
          <p className="text-sm" style={{ color: 'var(--ed-muted)' }}>Cargando…</p>
        ) : (
          <>
            {error && (
              <p className="text-sm mb-3" style={{ color: 'var(--ed-danger, #e11d48)' }}>{error}</p>
            )}
            {taxes.length === 0 ? (
              <p className="text-sm mb-4" style={{ color: 'var(--ed-muted)' }}>
                Todavía no cargaste ninguno. Ejemplo: "IVA" 21% (IVA incluido),
                "Tasa municipal" 2%.
              </p>
            ) : (
              <ul className="mb-4">
                {taxes.map((t) => (
                  <li
                    key={t.id}
                    className="flex items-center justify-between gap-3 py-2.5"
                    style={{ borderTop: '1px solid var(--ed-hairline)' }}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
                        {t.name} · {t.pct}%
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                        {t.calc_kind === 'iva_incluido'
                          ? 'Incluido en el precio (se saca de adentro)'
                          : 'Se aplica sobre el total'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEdit(t)}
                        className="rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                        style={{
                          background: 'var(--ed-surface-hover)',
                          border: '1px solid var(--ed-hairline)',
                          color: 'var(--ed-ink-soft)',
                        }}
                      >
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(t)}
                        className="rounded-lg px-2.5 py-1.5 text-xs font-semibold"
                        style={{
                          background: 'color-mix(in srgb, var(--ed-danger, #e11d48) 10%, transparent)',
                          border: '1px solid color-mix(in srgb, var(--ed-danger, #e11d48) 30%, transparent)',
                          color: 'var(--ed-danger, #e11d48)',
                        }}
                      >
                        Borrar
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            <form onSubmit={handleSave} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-[1fr_100px] gap-3">
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nombre (ej. IVA)"
                  aria-label="Nombre del impuesto"
                  className="rounded-xl px-3 py-2 text-sm"
                  style={inputStyle}
                />
                <input
                  type="text"
                  inputMode="decimal"
                  value={pct}
                  onChange={(e) => setPct(e.target.value)}
                  placeholder="%"
                  aria-label="Porcentaje"
                  className="rounded-xl px-3 py-2 text-sm tabular-nums"
                  style={inputStyle}
                />
              </div>
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-2" role="radiogroup" aria-label="Tipo de cálculo">
                  {(
                    [
                      ['iva_incluido', 'IVA incluido (dentro del precio)'],
                      ['adicional', 'Sobre el total'],
                    ] as Array<[CalcKind, string]>
                  ).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={kind === value}
                      onClick={() => setKind(value)}
                      className="rounded-xl px-3 py-1.5 text-xs font-semibold transition-opacity"
                      style={{
                        background:
                          kind === value
                            ? 'color-mix(in srgb, var(--color-accent-fill) 15%, var(--ed-surface))'
                            : 'var(--ed-surface-hover)',
                        border: '1px solid var(--ed-hairline)',
                        color: kind === value ? 'var(--color-accent-fill)' : 'var(--ed-ink-soft)',
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setCalcHelpOpen((v) => !v)}
                  aria-expanded={calcHelpOpen}
                  aria-label="Qué significa cada forma de cálculo?"
                  title="¿Qué significa cada forma de cálculo?"
                  className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 transition-opacity hover:opacity-70"
                  style={{ border: '1px solid var(--ed-hairline)', color: 'var(--ed-muted)', background: 'var(--ed-surface)' }}
                >
                  ?
                </button>
              </div>
              {calcHelpOpen && (
                <div
                  className="rounded-2xl p-4 text-xs leading-relaxed space-y-2.5"
                  style={{
                    background: 'var(--ed-surface-hover)',
                    border: '1px solid var(--ed-hairline)',
                    color: 'var(--ed-ink-soft)',
                  }}
                >
                  <p>
                    <strong style={{ color: 'var(--ed-ink)' }}>IVA incluido (dentro del precio):</strong>{' '}
                    el impuesto ya está DENTRO del precio que cobrás, así que se saca de
                    adentro. Ejemplo: IVA 21% sobre $10.000 → $10.000 × 21 ÷ 121 ={' '}
                    <strong style={{ color: 'var(--ed-ink)' }}>$1.736</strong> de IVA (la base
                    imponible queda en $8.264). Usalo para el IVA.
                  </p>
                  <p>
                    <strong style={{ color: 'var(--ed-ink)' }}>Sobre el total:</strong> el porcentaje
                    se aplica ENCIMA del total facturado. Ejemplo: tasa municipal 2% sobre
                    $10.000 → <strong style={{ color: 'var(--ed-ink)' }}>$200</strong>. Usalo para
                    tasas municipales u otros impuestos que se suman al precio.
                  </p>
                  <p style={{ color: 'var(--ed-muted)' }}>
                    En Economía vas a ver cuánto daría cada impuesto sobre la facturación del
                    día, la semana y el mes.
                  </p>
                </div>
              )}
              {formError && (
                <p className="text-xs font-semibold" style={{ color: 'var(--ed-danger, #e11d48)' }}>
                  {formError}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button type="submit" disabled={saving} className="ed-btn">
                  {saving ? '…' : editingId ? 'Guardar cambios' : 'Agregar impuesto'}
                </button>
                {editingId && (
                  <button
                    type="button"
                    onClick={cancelEdit}
                    className="rounded-xl px-3 py-2 text-sm font-semibold"
                    style={{ color: 'var(--ed-muted)' }}
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}