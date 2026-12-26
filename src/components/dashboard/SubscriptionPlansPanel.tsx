import * as React from 'react';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { DropdownSelect } from '@/components/common/DropdownSelect';
import { formatPrice } from '@/utils/dateTime';
import {
  saveSubscriptionPlan,
  deleteSubscriptionPlan,
  toggleSubscriptionPlan,
  periodWord,
  type SubscriptionPlan,
  type PeriodType,
} from '@/services/subscriptionClientsService';

/**
 * Panel de planes de suscripción (gestión de membresías que ofrece el negocio).
 * Vive en la pestaña Servicios como segunda vista del segmentado
 * "Servicios | Suscripciones" (decisión 26/12/2026).
 */
export function SubscriptionPlansPanel({
  businessId,
  plans,
  canEdit,
  onChanged,
}: {
  businessId: string | null;
  plans: SubscriptionPlan[];
  canEdit: boolean;
  onChanged: () => void;
}) {
  const [search, setSearch] = React.useState('');

  // ----- Modal: nuevo/editar plan -----
  const [showForm, setShowForm] = React.useState(false);
  const [editing, setEditing] = React.useState<SubscriptionPlan | null>(null);
  const [name, setName] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [price, setPrice] = React.useState('');
  const [period, setPeriod] = React.useState<PeriodType>('month');
  const [sessions, setSessions] = React.useState('');
  const [formError, setFormError] = React.useState<string | null>(null);
  const [saving, setSaving] = React.useState(false);

  const [deleteId, setDeleteId] = React.useState<string | null>(null);

  useModalBackGesture(showForm, closeForm);
  function closeForm() {
    setShowForm(false);
    setEditing(null);
    setName('');
    setDescription('');
    setPrice('');
    setPeriod('month');
    setSessions('');
    setFormError(null);
  }

  const q = search.trim().toLowerCase();
  const filtered = q
    ? plans.filter((p) => p.name.toLowerCase().includes(q) || (p.description ?? '').toLowerCase().includes(q))
    : plans;

  const openNew = () => {
    if (!canEdit) return;
    setEditing(null);
    setName('');
    setDescription('');
    setPrice('');
    setPeriod('month');
    setSessions('');
    setFormError(null);
    setShowForm(true);
  };

  const openEdit = (plan: SubscriptionPlan) => {
    if (!canEdit) return;
    setEditing(plan);
    setName(plan.name);
    setDescription(plan.description ?? '');
    setPrice(String(plan.price));
    setPeriod(plan.period_type);
    setSessions(plan.sessions_included != null ? String(plan.sessions_included) : '');
    setFormError(null);
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessId || !canEdit) return;
    const trimmed = name.trim();
    const priceNum = Number(price.replace(',', '.'));
    if (!trimmed) { setFormError('Ponéle un nombre al plan.'); return; }
    if (!Number.isFinite(priceNum) || priceNum < 0) { setFormError('Precio inválido.'); return; }
    let sessionsNum: number | null = null;
    if (sessions.trim() !== '') {
      const n = Number(sessions);
      if (!Number.isInteger(n) || n < 1) { setFormError('Las sesiones incluidas deben ser un entero ≥ 1 (o dejá vacío).'); return; }
      sessionsNum = n;
    }
    setSaving(true);
    const { success, error } = await saveSubscriptionPlan(
      businessId,
      {
        name: trimmed,
        description: description.trim(),
        price: Math.round(priceNum * 100) / 100,
        period_type: period,
        sessions_included: sessionsNum,
        mp_enabled: editing?.mp_enabled ?? false,
        is_active: editing?.is_active ?? true,
      },
      editing?.id ?? null,
    );
    setSaving(false);
    if (!success) { setFormError(error ?? 'No se pudo guardar el plan.'); return; }
    closeForm();
    onChanged();
  };

  const confirmDelete = async () => {
    if (!deleteId || !businessId || !canEdit) return;
    const id = deleteId;
    setDeleteId(null);
    await deleteSubscriptionPlan(businessId, id);
    onChanged();
  };

  const handleToggle = async (plan: SubscriptionPlan) => {
    if (!businessId || !canEdit) return;
    await toggleSubscriptionPlan(businessId, plan.id, plan.is_active);
    onChanged();
  };

  return (
    <div>
      {/* Toolbar: búsqueda + CTA */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 mb-5">
        <div className="relative flex-1 min-w-0">
          <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: 'var(--ed-muted)' }} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar planes..."
            className="ed-search"
            aria-label="Buscar planes"
          />
        </div>
        {canEdit && (
          <button onClick={openNew} className="ed-cta shrink-0">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>
            Nuevo plan
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="ed-empty" style={{ borderRadius: '1.5rem', border: '1.5px dashed var(--ed-hairline)', padding: '3.5rem 1.5rem' }}>
          <p className="ed-display text-xl" style={{ color: 'var(--ed-ink)' }}>
            {plans.length === 0 ? 'Sin planes todavía' : 'Nada coincide con la búsqueda'}
          </p>
          <p className="text-sm max-w-sm leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
            {plans.length === 0
              ? 'Creá tu primer plan de suscripción (ej. «Gimnasio — mensual») y después cargá quién está subscribe.'
              : 'Probá con otro nombre.'}
          </p>
          {plans.length === 0 && canEdit && (
            <button onClick={openNew} className="ed-cta mt-2">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>
              Crear primer plan
            </button>
          )}
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((plan) => (
            <div key={plan.id} className="ed-card p-5" style={{ opacity: plan.is_active ? 1 : 0.6 }}>
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="min-w-0">
                  <h3 className="text-base font-semibold leading-tight truncate" style={{ color: 'var(--ed-ink)', fontFamily: 'var(--ed-font-display)' }}>{plan.name}</h3>
                  {plan.description && (
                    <p className="text-xs mt-1 line-clamp-2" style={{ color: 'var(--ed-muted)' }}>{plan.description}</p>
                  )}
                </div>
                <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap shrink-0"
                  style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline-soft)', color: 'var(--ed-ink-soft)' }}>
                  {formatPrice(plan.price)}/{periodWord(plan.period_type)}
                </span>
              </div>
              <div className="flex items-center gap-3 text-xs mb-4" style={{ color: 'var(--ed-muted)' }}>
                {plan.sessions_included != null && (
                  <span className="inline-flex items-center gap-1">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg>
                    {plan.sessions_included} sesiones/{periodWord(plan.period_type)}
                  </span>
                )}
                <span className="inline-flex items-center gap-1 font-semibold" style={{ color: 'var(--ed-ink-soft)' }}>
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /></svg>
                  {plan.active_subscribers} activo{plan.active_subscribers === 1 ? '' : 's'}
                </span>
              </div>
              {canEdit && (
                <div className="flex items-center gap-2 pt-3" style={{ borderTop: '1px solid var(--ed-hairline)' }}>
                  <button onClick={() => openEdit(plan)}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-sm font-semibold"
                    style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}>
                    Editar
                  </button>
                  <button onClick={() => setDeleteId(plan.id)} title="Eliminar"
                    className="inline-flex items-center justify-center w-10 h-10 rounded-xl ed-danger-soft">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V7h14z" strokeLinecap="round" /></svg>
                  </button>
                  <button onClick={() => handleToggle(plan)} data-on={plan.is_active} className="ed-switch"
                    role="switch" aria-checked={plan.is_active} aria-label={plan.is_active ? 'Desactivar plan' : 'Activar plan'} />
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Modal: plan */}
      {showForm && (
        <Modal
          backdropClassName="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
          onBackdropClick={closeForm}
          panelClassName="fixed inset-x-4 top-1/2 -translate-y-1/2 z-[60] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-lg"
        >
          <div className="ed-modal-panel ed-scroll-slim rounded-3xl overflow-hidden max-h-[85vh] overflow-y-auto">
            <div className="sticky top-0 px-6 py-4 flex items-center justify-between"
              style={{ borderBottom: '1px solid var(--ed-hairline)', background: 'var(--ed-paper-deep)' }}>
              <h3 className="text-base font-semibold ed-display" style={{ color: 'var(--ed-ink)' }}>
                {editing ? 'Editar plan' : 'Nuevo plan de suscripción'}
              </h3>
              <button type="button" onClick={closeForm}
                className="w-8 h-8 flex items-center justify-center rounded-xl" style={{ color: 'var(--ed-muted)' }} aria-label="Cerrar">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" /></svg>
              </button>
            </div>
            <form onSubmit={handleSave} className="p-6 space-y-5">
              <div>
                <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Nombre del plan</label>
                <input type="text" value={name} onChange={(e) => setName(e.target.value)} required
                  placeholder="Ej: Gimnasio — mensual" className="ed-input" />
              </div>
              <div>
                <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Descripción</label>
                <input type="text" value={description} onChange={(e) => setDescription(e.target.value)}
                  placeholder="Qué incluye" className="ed-input" />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Precio por período</label>
                  <div className="relative">
                    <input type="number" min={0} step="0.01" value={price}
                      onChange={(e) => setPrice(e.target.value)} className="ed-input pr-12" />
                    <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold pointer-events-none" style={{ color: 'var(--ed-muted)' }}>ARS</span>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Período</label>
                  <DropdownSelect
                    value={period}
                    onChange={(v) => setPeriod(v as PeriodType)}
                    options={[
                      { value: 'month', label: 'Mensual' },
                      { value: 'week', label: 'Semanal' },
                    ]}
                    ariaLabel="Período del plan"
                    triggerClassName="ed-input flex items-center justify-between gap-2 text-left"
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Sesiones incluidas por período (opcional)</label>
                <input type="text" inputMode="numeric" value={sessions}
                  onChange={(e) => setSessions(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="Ej: 4 (dejá vacío si no aplica)" className="ed-input" style={{ maxWidth: 240 }} />
              </div>
              {formError && <p className="text-sm font-semibold" style={{ color: '#BE123C' }}>{formError}</p>}
              <div className="flex items-center justify-end gap-3 pt-2">
                <button type="button" onClick={closeForm} className="ed-btn">Cancelar</button>
                <button type="submit" className="ed-cta" disabled={saving}>{saving ? 'Guardando…' : (editing ? 'Guardar cambios' : 'Crear plan')}</button>
              </div>
            </form>
          </div>
        </Modal>
      )}

      {deleteId && (
        <ConfirmDialog
          title="¿Eliminar plan?"
          message="El plan dejará de ofrecerse para nuevas suscripciones. Las suscripciones existentes se conservan."
          confirmLabel="Eliminar"
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleteId(null)}
        />
      )}
    </div>
  );
}