import * as React from 'react';
import {
  WSP_TEMPLATE_DEFS,
  getWspTemplate,
  saveWspTemplate,
  invalidateWspOverrides,
} from '@/services/wspTemplateService';

/**
 * "Mensajes de WhatsApp" (Configuración): el dueño carga el texto
 * predeterminado de cada tipo de mensaje (cumpleaños, recordatorio de
 * turno y los que vengan). Variables tipo {nombre} se reemplazan al
 * enviar. Tabla wsp_templates (escritura solo OWNER/ADMIN, lo valida RLS).
 */
export function WspSettings({ businessId }: { businessId: string }) {
  const [texts, setTexts] = React.useState<Record<string, string>>({});
  const [savedKey, setSavedKey] = React.useState<string | null>(null);
  const [savingKey, setSavingKey] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const entries = await Promise.all(
          WSP_TEMPLATE_DEFS.map(async (d) => [d.key, await getWspTemplate(businessId, d.key)] as const),
        );
        if (cancelled) return;
        setTexts(Object.fromEntries(entries));
      } catch (e) {
        console.error('Error cargando plantillas WhatsApp:', e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [businessId]);

  const handleSave = async (key: string) => {
    setSavingKey(key);
    setError(null);
    try {
      await saveWspTemplate(businessId, key, texts[key] ?? '');
      // Invalidar el override en memoria para que Agenda use el nuevo texto.
      invalidateWspOverrides();
      setSavedKey(key);
      setTimeout(() => setSavedKey((k) => (k === key ? null : k)), 2500);
    } catch (e) {
      console.error('Error guardando plantilla WhatsApp:', e);
      setError('No se pudo guardar. ¿Tenés permiso de propietario/admin?');
    } finally {
      setSavingKey(null);
    }
  };

  if (loading) {
    return (
      <div className="ed-card p-6" style={{ color: 'var(--ed-muted)' }}>
        Cargando mensajes…
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {WSP_TEMPLATE_DEFS.map((d) => (
        <div key={d.key} className="ed-card p-6 space-y-3">
          <div>
            <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>{d.label}</p>
            <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>{d.hint}</p>
          </div>
          <textarea
            value={texts[d.key] ?? ''}
            onChange={(e) => setTexts((prev) => ({ ...prev, [d.key]: e.target.value }))}
            rows={3}
            placeholder={d.defaultMessage}
            style={{
              width: '100%', padding: '10px 12px', fontSize: 14, fontWeight: 500,
              color: 'var(--ed-ink)', background: 'transparent',
              border: '1px solid var(--ed-hairline)', borderRadius: 12, outline: 'none',
              resize: 'vertical',
            }}
          />
          <p className="text-[11px]" style={{ color: 'var(--ed-muted)' }}>
            Variables:{' '}
            {d.vars.map((v) => <code key={v} className="mr-2 font-semibold" style={{ color: 'var(--ed-ink-soft)' }}>{v}</code>)}
            · dejalo asi para usar el predeterminado.
          </p>
          {savedKey === d.key && (
            <p className="text-sm font-semibold" style={{ color: 'var(--color-accent-ink)' }}>Guardado.</p>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleSave(d.key)}
              disabled={savingKey === d.key}
              className="ed-cta"
              style={{ opacity: savingKey === d.key ? 0.6 : 1 }}
            >
              {savingKey === d.key ? 'Guardando…' : 'Guardar'}
            </button>
            {/* Restaura el texto predeterminado en el editor (sin guardar
                hasta que presiones Guardar). */}
            <button
              type="button"
              onClick={() => setTexts((prev) => ({ ...prev, [d.key]: d.defaultMessage }))}
              style={{
                padding: '10px 16px', fontSize: 13, fontWeight: 600, borderRadius: 12,
                cursor: 'pointer', background: 'transparent',
                color: 'var(--ed-ink-soft)', border: '1px solid var(--ed-hairline)',
              }}
            >
              Restaurar
            </button>
          </div>
        </div>
      ))}
      {error && (
        <p className="text-sm" style={{ color: 'var(--color-accent-700)' }}>{error}</p>
      )}
    </div>
  );
}