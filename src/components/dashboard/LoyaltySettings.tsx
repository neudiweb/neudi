import * as React from 'react';
import { supabase, type Service } from '@/lib/supabase';
import { DropdownSelect } from '@/components/common/DropdownSelect';
import {
  type LoyaltyProgramInput,
  getLoyaltyProgram,
  saveLoyaltyProgram,
  rewardLabel,
} from '@/services/loyaltyService';

/**
 * "Programa de fidelidad" (Configuración): estampitas automáticas por turno
 * completado. El dueño decide desde dónde arranca el contador, cada cuántas
 * visitas se gana el premio y cuál es (servicio gratis —uno puntual o
 * "cualquiera"—, % de descuento o premio textual). Tabla loyalty_programs
 * (escritura solo OWNER/ADMIN, lo valida RLS).
 */
export function LoyaltySettings({ businessId }: { businessId: string }) {
  const [enabled, setEnabled] = React.useState(false);
  const [startCount, setStartCount] = React.useState('0');
  const [visitsRequired, setVisitsRequired] = React.useState('10');
  const [rewardType, setRewardType] = React.useState<'free_service' | 'discount' | 'custom'>('discount');
  const [services, setServices] = React.useState<Service[]>([]);
  const [rewardServiceId, setRewardServiceId] = React.useState('');
  const [anyService, setAnyService] = React.useState(false);
  const [rewardPercent, setRewardPercent] = React.useState('10');
  const [customText, setCustomText] = React.useState('');

  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [program, svcs] = await Promise.all([
          getLoyaltyProgram(businessId),
          supabase
            .from('services')
            .select('*')
            .eq('business_id', businessId)
            .eq('is_active', true)
            .eq('is_deleted', false)
            .order('name') as unknown as Promise<{ data: Service[] | null }>,
        ]);
        if (cancelled) return;
        setServices(svcs.data ?? []);
        if (program) {
          setEnabled(program.enabled);
          setStartCount(String(program.start_count));
          setVisitsRequired(String(program.visits_required));
          setRewardType(program.reward_type);
          setRewardServiceId(program.reward_service_id ?? '');
          setAnyService(program.any_service);
          setRewardPercent(program.reward_percent != null ? String(program.reward_percent) : '10');
          setCustomText(program.custom_reward_text ?? '');
        }
      } catch (e) {
        console.error('Error cargando programa de fidelidad:', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [businessId]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const start = parseInt(startCount, 10);
    const req = parseInt(visitsRequired, 10);
    const pct = parseInt(rewardPercent.replace(',', '.'), 10);
    if (!Number.isFinite(start) || start < 0) { setError('El contador inicial tiene que ser 0 o más.'); return; }
    if (!Number.isFinite(req) || req <= 0) { setError('Las visitas necesarias tienen que ser más de 0.'); return; }
    if (rewardType === 'discount' && (!Number.isFinite(pct) || pct <= 0 || pct > 100)) {
      setError('El porcentaje de descuento tiene que ser entre 1 y 100.'); return;
    }
    if (rewardType === 'free_service' && !anyService && !rewardServiceId) {
      setError('Elegí el servicio premiado o marcá "cualquiera".'); return;
    }
    if (rewardType === 'custom' && !customText.trim()) {
      setError('Escribí el premio (ej. "1 masaje de 20 min").'); return;
    }
    setSaving(true);
    try {
      const input: LoyaltyProgramInput = {
        enabled,
        start_count: start,
        visits_required: req,
        reward_type: rewardType,
        reward_service_id: rewardType === 'free_service' && !anyService ? rewardServiceId : null,
        any_service: rewardType === 'free_service' ? anyService : false,
        reward_percent: rewardType === 'discount' ? pct : null,
        custom_reward_text: rewardType === 'custom' ? customText.trim() : null,
      };
      await saveLoyaltyProgram(businessId, input);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      console.error('Error guardando programa de fidelidad:', e);
      setError('No se pudo guardar. ¿Tenés permiso de propietario/admin?');
    } finally {
      setSaving(false);
    }
  };

  const svcName = (id: string) => services.find((s) => s.id === id)?.name ?? null;

  if (loading) {
    return (
      <div className="ed-card p-6" style={{ color: 'var(--ed-muted)' }}>
        Cargando programa de fidelidad…
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="ed-card p-6 space-y-5">
      {/* Activar / desactivar */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>Programa de fidelidad</p>
          <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>
            Estampitas automáticas: cada turno completado suma 1 al contador del cliente.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEnabled((v) => !v)}
          data-on={enabled}
          className="ed-switch"
          aria-label={enabled ? 'Desactivar programa' : 'Activar programa'}
          role="switch"
          aria-checked={enabled}
        />
      </div>

      {enabled && (
        <>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="ed-section-label">Arranca el contador en</label>
              <input
                type="number"
                min={0}
                value={startCount}
                onChange={(e) => setStartCount(e.target.value)}
                className="ed-input"
              />
              <p className="text-[11px] mt-1" style={{ color: 'var(--ed-muted)' }}>
                Empezar con ventaja motiva al cliente (ej. 3).
              </p>
            </div>
            <div>
              <label className="ed-section-label">Premio cada N visitas</label>
              <input
                type="number"
                min={1}
                value={visitsRequired}
                onChange={(e) => setVisitsRequired(e.target.value)}
                className="ed-input"
              />
            </div>
          </div>

          {/* Tipo de premio */}
          <div>
            <label className="ed-section-label mb-2">Premio</label>
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--ed-ink)' }}>
                <input
                  type="radio"
                  name="rewardType"
                  checked={rewardType === 'free_service'}
                  onChange={() => setRewardType('free_service')}
                />
                Servicio gratis
              </label>
              {rewardType === 'free_service' && (
                <div className="ml-6 flex flex-col gap-2">
                  <DropdownSelect
                    value={anyService ? '' : rewardServiceId}
                    onChange={(v) => { setRewardServiceId(v); setAnyService(false); }}
                    ariaLabel="Servicio premiado"
                    options={[
                      { value: '', label: 'Elegí un servicio…' },
                      ...services.map((s) => ({ value: s.id, label: s.name })),
                    ]}
                  />
                  <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--ed-ink-soft)' }}>
                    <input
                      type="checkbox"
                      checked={anyService}
                      onChange={(e) => setAnyService(e.target.checked)}
                    />
                    Cualquiera (el cliente elige)
                  </label>
                </div>
              )}
              <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--ed-ink)' }}>
                <input
                  type="radio"
                  name="rewardType"
                  checked={rewardType === 'discount'}
                  onChange={() => setRewardType('discount')}
                />
                Descuento en el próximo turno
              </label>
              {rewardType === 'discount' && (
                <div className="ml-6 flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={rewardPercent}
                    onChange={(e) => setRewardPercent(e.target.value)}
                    className="ed-input"
                    style={{ width: 90 }}
                  />
                  <span className="text-sm" style={{ color: 'var(--ed-muted)' }}>%</span>
                </div>
              )}
              <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--ed-ink)' }}>
                <input
                  type="radio"
                  name="rewardType"
                  checked={rewardType === 'custom'}
                  onChange={() => setRewardType('custom')}
                />
                Otro premio
              </label>
              {rewardType === 'custom' && (
                <input
                  type="text"
                  value={customText}
                  onChange={(e) => setCustomText(e.target.value)}
                  placeholder='Ej. "1 masaje de 20 min"'
                  className="ed-input ml-6"
                  style={{ maxWidth: 320 }}
                />
              )}
            </div>
          </div>

          {/* Vista previa */}
          <p className="text-xs" style={{ color: 'var(--ed-muted)' }}>
            El cliente verá:{" "}
            <span className="font-semibold" style={{ color: 'var(--ed-ink-soft)' }}>
              {rewardLabel(
                {
                  id: '', business_id: businessId, enabled, start_count: 0,
                  visits_required: parseInt(visitsRequired, 10) || 10,
                  reward_type: rewardType,
                  reward_service_id: rewardServiceId || null,
                  any_service: anyService,
                  reward_percent: rewardType === 'discount' ? parseInt(rewardPercent, 10) || null : null,
                  custom_reward_text: customText || null,
                },
                svcName(rewardServiceId),
              )}
            </span>{' '}
            cada {visitsRequired || 'N'} visitas.
          </p>
        </>
      )}

      {error && (
        <p className="text-sm" style={{ color: 'var(--color-accent-700)' }}>{error}</p>
      )}
      {saved && (
        <p className="text-sm font-semibold" style={{ color: 'var(--color-accent-ink)' }}>
          Programa guardado.
        </p>
      )}

      <button type="submit" disabled={saving} className="ed-cta">
        {saving ? 'Guardando…' : 'Guardar programa'}
      </button>
    </form>
  );
}