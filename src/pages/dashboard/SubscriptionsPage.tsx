import * as React from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/contexts/AuthContext';
import { useAccess } from '@/hooks/useAccess';
import { NoAccess } from '@/components/common/NoAccess';
import { useBusiness } from '@/hooks/useBusiness';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import { ErrorModal } from '@/components/ErrorModal';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { Toast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { HelpButton, HelpModal, HelpItem } from '@/components/common/HelpHint';
import { DropdownSelect } from '@/components/common/DropdownSelect';
import { formatPrice } from '@/utils/dateTime';
import { playCheckout } from '@/lib/uiSound';
import {
  loadWspOverrides,
  setWspBizName,
  wspMessage,
} from '@/services/wspTemplateService';
import {
  getSubscriptionsOverview,
  createCustomerSubscription,
  renewCustomerSubscription,
  updateCustomerSubscription,
  createMembershipPaymentLink,
  todayISO,
  formatISODate,
  periodWord,
  STATUS_COLORS,
  type SubscriptionsOverview,
  type ClientSubscription,
  type PaymentMethod,
  type SubscriptionStatus,
} from '@/services/subscriptionClientsService';

interface CustomerOption {
  id: string;
  name: string;
  phone: string;
}

/** wa.me con prefijo 549 (mismo patrón que la campanita de Agenda). */
function waLink(phone: string, message: string): string {
  const digits = phone.replace(/\D/g, '');
  const intl = digits.startsWith('54') ? digits : `549${digits}`;
  return `https://wa.me/${intl}?text=${encodeURIComponent(message)}`;
}

type StatusChip = 'all' | 'active' | 'expiring' | 'expired' | 'inactive';
type PeriodChip = 'all' | 'month' | 'week';
type SortKey = 'expiry' | 'name';

/** Glifo real de WhatsApp (el mismo que usa la campanita de Agenda). */
function WspGlyph({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.036 6.988 2.904a9.87 9.87 0 012.896 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

/** Iniciales para el avatar de fila. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => p.charAt(0))
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export function SubscriptionsPage() {
  const { businessSlug } = useAuth();
  const access = useAccess();
  const canEdit = access.canEdit('subscriptions');
  const { business, businessId } = useBusiness(businessSlug);

  const [overview, setOverview] = React.useState<SubscriptionsOverview | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState('');
  const [statusChip, setStatusChip] = React.useState<StatusChip>('all');
  const [periodChip, setPeriodChip] = React.useState<PeriodChip>('all');
  const [sortKey, setSortKey] = React.useState<SortKey>('expiry');
  const [customers, setCustomers] = React.useState<CustomerOption[]>([]);

  const [toastTitle, setToastTitle] = React.useState<string | null>(null);
  const [helpOpen, setHelpOpen] = React.useState(false);

  // ----- Modal: nueva suscripción -----
  const [showSubForm, setShowSubForm] = React.useState(false);
  const [subCustomerId, setSubCustomerId] = React.useState('');
  const [subName, setSubName] = React.useState('');
  const [subPhone, setSubPhone] = React.useState('');
  const [subEmail, setSubEmail] = React.useState('');
  const [subPlanId, setSubPlanId] = React.useState('');
  const [subStart, setSubStart] = React.useState(todayISO());
  const [subPeriods, setSubPeriods] = React.useState('');
  const [subUnlimited, setSubUnlimited] = React.useState(false);
  const [subMethod, setSubMethod] = React.useState<PaymentMethod>('cash');
  const [subNotes, setSubNotes] = React.useState('');
  const [subError, setSubError] = React.useState<string | null>(null);
  const [savingSub, setSavingSub] = React.useState(false);

  // ----- Modal: marcar paga -----
  const [renewTarget, setRenewTarget] = React.useState<ClientSubscription | null>(null);
  const [renewPeriods, setRenewPeriods] = React.useState('1');
  const [renewMethod, setRenewMethod] = React.useState<PaymentMethod>('cash');
  const [renewError, setRenewError] = React.useState<string | null>(null);
  const [renewBusy, setRenewBusy] = React.useState(false);

  // ----- Modal: editar suscripción -----
  const [editTarget, setEditTarget] = React.useState<ClientSubscription | null>(null);
  const [editName, setEditName] = React.useState('');
  const [editPhone, setEditPhone] = React.useState('');
  const [editStart, setEditStart] = React.useState('');
  const [editEnd, setEditEnd] = React.useState('');
  const [editPeriods, setEditPeriods] = React.useState('');
  const [editUnlimited, setEditUnlimited] = React.useState(false);
  const [editMethod, setEditMethod] = React.useState<PaymentMethod>('cash');
  const [editStatus, setEditStatus] = React.useState<SubscriptionStatus>('active');
  const [editNotes, setEditNotes] = React.useState('');
  const [editError, setEditError] = React.useState<string | null>(null);
  const [editBusy, setEditBusy] = React.useState(false);

  // ----- Cancelación -----
  const [cancelSubId, setCancelSubId] = React.useState<string | null>(null);

  // ----- Modal: link de cobro automático (MP preapproval) -----
  const [mpLink, setMpLink] = React.useState<{ sub: ClientSubscription; initPoint: string; amount?: number } | null>(null);
  const [mpBusyId, setMpBusyId] = React.useState<string | null>(null);

  const refresh = React.useCallback(async () => {
    if (!businessId) return;
    const { overview: ov, error } = await getSubscriptionsOverview(businessId);
    if (error) setLoadError(error);
    else setOverview(ov);
    setLoading(false);
  }, [businessId]);

  React.useEffect(() => {
    if (!businessId) return;
    void refresh();
  }, [businessId, refresh]);

  React.useEffect(() => {
    if (business) setWspBizName(business.name);
    if (businessId) void loadWspOverrides(businessId);
  }, [business, businessId]);

  React.useEffect(() => {
    if (!businessId) return;
    let cancelled = false;
    (async () => {
      const { data } = await ((supabase as any)
        .from('customers')
        .select('id, name, phone')
        .eq('business_id', businessId)
        .is('archived_at', null)
        .order('name'));
      if (!cancelled) setCustomers((data ?? []) as CustomerOption[]);
    })();
    return () => { cancelled = true; };
  }, [businessId]);

  const resetSubForm = () => {
    setSubCustomerId('');
    setSubName('');
    setSubPhone('');
    setSubEmail('');
    setSubPlanId('');
    setSubStart(todayISO());
    setSubPeriods('');
    setSubUnlimited(false);
    setSubMethod('cash');
    setSubNotes('');
    setSubError(null);
  };

  useModalBackGesture(showSubForm, () => { setShowSubForm(false); resetSubForm(); });
  useModalBackGesture(!!renewTarget, () => setRenewTarget(null));
  useModalBackGesture(!!editTarget, () => setEditTarget(null));
  useModalBackGesture(!!mpLink, () => setMpLink(null));

  const showToast = (title: string) => {
    setToastTitle(title);
    setTimeout(() => setToastTitle(null), 1600);
  };

  const openNewSub = () => {
    if (!canEdit) return;
    resetSubForm();
    const activePlans = (overview?.plans ?? []).filter((p) => p.is_active);
    setSubPlanId(activePlans[0]?.id ?? '');
    setShowSubForm(true);
  };

  const handleCreateSub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessId || !canEdit) return;
    const isNew = subCustomerId === '';
    const name = isNew ? subName.trim() : '';
    if (!subPlanId) { setSubError('Elegí un plan.'); return; }
    if (isNew && !name) { setSubError('Falta el nombre del cliente.'); return; }
    if (isNew && !subPhone.trim()) { setSubError('Falta el teléfono del cliente (se usa para el aviso de WhatsApp).'); return; }
    let periods: number | null = null;
    if (!subUnlimited) {
      const n = Number(subPeriods);
      if (!Number.isInteger(n) || n < 1) { setSubError('Indicá cuántos períodos dura (o marcá "ilimitada").'); return; }
      periods = n;
    }
    setSavingSub(true);
    const { success, error } = await createCustomerSubscription(businessId, {
      planId: subPlanId,
      customerId: isNew ? null : subCustomerId,
      customerName: isNew ? name : undefined,
      customerPhone: isNew ? subPhone.trim() : undefined,
      customerEmail: isNew && subEmail.trim() ? subEmail.trim() : undefined,
      startDate: subStart || undefined,
      totalPeriods: periods,
      paymentMethod: subMethod,
      notes: subNotes.trim() || undefined,
    });
    setSavingSub(false);
    if (!success) { setSubError(error ?? 'No se pudo crear la suscripción.'); return; }
    setShowSubForm(false);
    resetSubForm();
    await refresh();
    showToast('Suscripción creada');
  };

  const handleRenew = async () => {
    if (!renewTarget) return;
    const periods = Math.max(1, Number(renewPeriods) || 1);
    setRenewBusy(true);
    setRenewError(null);
    const { success, error } = await renewCustomerSubscription(renewTarget.id, periods, renewMethod);
    setRenewBusy(false);
    if (!success) { setRenewError(error ?? 'No se pudo registrar el pago.'); return; }
    playCheckout();
    setRenewTarget(null);
    await refresh();
    showToast('Pago registrado');
  };

  const openEditSub = (s: ClientSubscription) => {
    if (!canEdit) return;
    setEditTarget(s);
    setEditName(s.customer_name);
    setEditPhone(s.customer_phone);
    setEditStart(s.start_date);
    setEditEnd(s.period_end);
    setEditPeriods(s.total_periods != null ? String(s.total_periods) : '');
    setEditUnlimited(s.total_periods == null);
    setEditMethod(s.payment_method);
    setEditStatus(s.status);
    setEditNotes(s.notes ?? '');
    setEditError(null);
  };

  const handleEditSub = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    let periods: number | null | undefined = undefined;
    if (editUnlimited) periods = null;
    else {
      const n = Number(editPeriods);
      if (!Number.isInteger(n) || n < 1) { setEditError('Períodos inválidos.'); return; }
      periods = n;
    }
    setEditBusy(true);
    setEditError(null);
    const { success, error } = await updateCustomerSubscription(editTarget.id, {
      customerName: editName.trim() || undefined,
      customerPhone: editPhone.trim() || undefined,
      startDate: editStart || undefined,
      periodEnd: editEnd || undefined,
      totalPeriods: periods,
      paymentMethod: editMethod,
      notes: editNotes,
      status: editStatus,
    });
    setEditBusy(false);
    if (!success) { setEditError(error ?? 'No se pudo guardar.'); return; }
    setEditTarget(null);
    await refresh();
    showToast('Suscripción actualizada');
  };

  const confirmCancelSub = async () => {
    if (!cancelSubId) return;
    const id = cancelSubId;
    setCancelSubId(null);
    const { success, error } = await updateCustomerSubscription(id, { status: 'cancelled' });
    if (success) { await refresh(); showToast('Suscripción cancelada'); }
    else setLoadError(error ?? 'No se pudo cancelar.');
  };

  // Genera el preapproval de MP y muestra el link/QR para que el cliente lo
  // autorice (el débito automático arranca recién ahí, vía webhook).
  const handleEnableMp = async (s: ClientSubscription) => {
    if (!businessId || !canEdit) return;
    setMpBusyId(s.id);
    const { success, initPoint, amount, error } = await createMembershipPaymentLink(businessId, s.id);
    setMpBusyId(null);
    if (!success || !initPoint) {
      setLoadError(error ?? 'No pudimos generar el link de Mercado Pago.');
      return;
    }
    setMpLink({ sub: s, initPoint, amount });
    await refresh();
  };

  const wspHref = (s: ClientSubscription) => {
    const message = wspMessage('subscription_expiring', {
      nombre: s.customer_name,
      servicio: s.plan_name,
      fecha: formatISODate(s.period_end),
    });
    return waLink(s.customer_phone, message);
  };

  // ---------------- Derivados ----------------

  const plans = React.useMemo(() => overview?.plans ?? [], [overview]);
  const subs = React.useMemo(() => overview?.subscriptions ?? [], [overview]);

  // Conteos para los chips (sobre TODA la lista, no sobre lo filtrado).
  const chipCounts = React.useMemo(() => {
    const active = subs.filter((s) => s.status === 'active' && s.status_color !== 'red');
    const expiring = subs.filter((s) => s.status === 'active' && s.days_left >= 0 && s.days_left <= 7 && s.status_color !== 'red');
    const expired = subs.filter((s) => s.status_color === 'red');
    const inactive = subs.filter((s) => s.status === 'paused' || s.status === 'cancelled');
    return { all: subs.length, active: active.length, expiring: expiring.length, expired: expired.length, inactive: inactive.length };
  }, [subs]);

  const q = search.trim().toLowerCase();
  const rows = React.useMemo(() => {
    let list = subs;
    if (statusChip === 'active') list = list.filter((s) => s.status === 'active' && s.status_color !== 'red');
    if (statusChip === 'expiring') list = list.filter((s) => s.status === 'active' && s.days_left >= 0 && s.days_left <= 7 && s.status_color !== 'red');
    if (statusChip === 'expired') list = list.filter((s) => s.status_color === 'red');
    if (statusChip === 'inactive') list = list.filter((s) => s.status === 'paused' || s.status === 'cancelled');
    if (periodChip !== 'all') list = list.filter((s) => s.period_type === periodChip);
    if (q) list = list.filter((s) =>
      s.customer_name.toLowerCase().includes(q)
      || s.customer_phone.includes(q)
      || s.plan_name.toLowerCase().includes(q));
    const sorted = [...list];
    if (sortKey === 'expiry') {
      sorted.sort((a, b) => a.period_end.localeCompare(b.period_end));
    } else {
      sorted.sort((a, b) => a.customer_name.localeCompare(b.customer_name, 'es'));
    }
    return sorted;
  }, [subs, statusChip, periodChip, q, sortKey]);

  if (!access.canSee('subscriptions')) {
    return <NoAccess sectionLabel="de Subscripciones" currentTab="subscriptions" />;
  }

  const statusChips: Array<{ id: StatusChip; label: string; fg: string }> = [
    { id: 'all', label: 'Todos', fg: 'var(--ed-ink)' },
    { id: 'active', label: 'Activos', fg: '#15803d' },
    { id: 'expiring', label: 'Por vencer', fg: '#b45309' },
    { id: 'expired', label: 'Vencidas', fg: '#BE123C' },
    { id: 'inactive', label: 'Inactivas', fg: 'var(--ed-muted)' },
  ];

  /** Color del texto de días según urgencia. */
  const daysColor = (s: ClientSubscription) =>
    s.status_color === 'red' ? '#BE123C'
      : s.days_left <= 3 ? '#b45309'
        : 'var(--ed-muted)';

  return (
    <DashboardLayout currentTab="subscriptions">
      <div className="ed-shell">
        <div className="ed-shell-inner">
          {toastTitle && <Toast variant="success" position="center" title={toastTitle} />}

          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5 ed-fade-in">
            <div className="flex items-center gap-4">
              <div className="ed-hero-icon" style={{ width: 48, height: 48 }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M17 2l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M3 11v-1a4 4 0 0 1 4-4h14" strokeLinecap="round" />
                  <path d="M7 22l-4-4 4-4" strokeLinecap="round" strokeLinejoin="round" />
                  <path d="M21 13v1a4 4 0 0 1-4 4H3" strokeLinecap="round" />
                </svg>
              </div>
              <div>
                <p className="ed-kicker">Membresías</p>
                <div className="flex items-center gap-2 mt-1">
                  <h1 className="ed-display" style={{ fontSize: 'clamp(1.5rem, 3vw, 2rem)', color: 'var(--ed-ink)' }}>Subscripciones</h1>
                  <HelpButton label="Cómo funcionan las suscripciones" onClick={() => setHelpOpen(true)} />
                </div>
              </div>
            </div>
            {canEdit && (
              <button onClick={openNewSub} className="ed-cta" disabled={plans.filter((p) => p.is_active).length === 0}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>
                Nueva suscripción
              </button>
            )}
          </div>

          {!canEdit && (
            <div className="flex items-center gap-2.5 rounded-2xl px-4 py-3 mb-5 text-sm ed-fade-in"
              style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" />
              </svg>
              Estás en modo solo lectura: solo el propietario o un administrador pueden modificar las suscripciones.
            </div>
          )}

          {/* Panel único: toolbar (buscador + chips) y tabla de suscriptores */}
          <div className="rounded-2xl overflow-hidden ed-fade-in"
            style={{ border: '1px solid var(--ed-hairline)', background: 'var(--ed-surface)' }}>

            {/* Toolbar */}
            <div className="px-4 sm:px-5 py-4 flex flex-col gap-3" style={{ borderBottom: '1px solid var(--ed-hairline)' }}>
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: 'var(--ed-muted)' }} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <circle cx="11" cy="11" r="8" /><path d="M21 21l-4.35-4.35" />
                  </svg>
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar por nombre, teléfono o plan…"
                    className="ed-search"
                    aria-label="Buscar suscriptores"
                  />
                </div>
                {/* Orden */}
                <button
                  onClick={() => setSortKey(sortKey === 'expiry' ? 'name' : 'expiry')}
                  className="shrink-0 px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap"
                  style={{ border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)', background: 'var(--ed-surface)' }}
                  title="Cambiar orden"
                >
                  {sortKey === 'expiry' ? '⤓ Vencimiento' : '⤓ Nombre'}
                </button>
              </div>
              {/* Chips de estado + período (desktop/tablet) */}
              <div className="hidden md:flex items-center gap-1.5 flex-wrap">
                {statusChips.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => setStatusChip(c.id)}
                    aria-pressed={statusChip === c.id}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition-colors"
                    style={statusChip === c.id
                      ? { background: 'var(--ed-ink)', color: 'var(--ed-paper)', border: '1px solid var(--ed-ink)' }
                      : { background: 'transparent', color: 'var(--ed-ink-soft)', border: '1px solid var(--ed-hairline)' }}
                  >
                    {c.id !== 'all' && <span className="w-1.5 h-1.5 rounded-full" style={{ background: statusChip === c.id ? 'var(--ed-paper)' : c.fg }} />}
                    {c.label}
                    <span className="tabular-nums font-bold" style={{ opacity: 0.75 }}>{chipCounts[c.id]}</span>
                  </button>
                ))}
                <span className="w-px h-5 mx-1" style={{ background: 'var(--ed-hairline)' }} aria-hidden="true" />
                {([['all', 'Todos'], ['month', 'Mensuales'], ['week', 'Semanales']] as const).map(([id, label]) => (
                  <button
                    key={id}
                    onClick={() => setPeriodChip(id)}
                    aria-pressed={periodChip === id}
                    className="px-3 py-1.5 rounded-full text-xs font-semibold transition-colors"
                    style={periodChip === id
                      ? { background: 'var(--ed-paper-deep)', color: 'var(--ed-ink)', border: '1.5px solid var(--ed-ink)' }
                      : { background: 'transparent', color: 'var(--ed-muted)', border: '1px solid var(--ed-hairline)' }}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {/* Filtros en móvil: un desplegable por grupo, sin envolver en 4 líneas */}
              <div className="md:hidden flex items-center gap-2">
                <DropdownSelect
                  value={statusChip}
                  onChange={(v) => setStatusChip(v as StatusChip)}
                  ariaLabel="Filtrar por estado"
                  options={statusChips.map((c) => ({ value: c.id, label: `${c.label} · ${chipCounts[c.id]}` }))}
                  triggerClassName="inline-flex items-center gap-1.5 flex-1 min-w-0 px-3.5 py-2 rounded-full text-xs font-semibold"
                  triggerStyle={statusChip !== 'all'
                    ? { background: 'var(--ed-ink)', color: 'var(--ed-paper)', border: '1px solid var(--ed-ink)' }
                    : { background: 'transparent', color: 'var(--ed-ink-soft)', border: '1px solid var(--ed-hairline)' }}
                />
                <DropdownSelect
                  value={periodChip}
                  onChange={(v) => setPeriodChip(v as PeriodChip)}
                  ariaLabel="Filtrar por período"
                  options={[
                    { value: 'all', label: 'Todos los períodos' },
                    { value: 'month', label: 'Mensuales' },
                    { value: 'week', label: 'Semanales' },
                  ]}
                  triggerClassName="inline-flex items-center gap-1.5 shrink-0 px-3.5 py-2 rounded-full text-xs font-semibold"
                  triggerStyle={periodChip !== 'all'
                    ? { background: 'var(--ed-paper-deep)', color: 'var(--ed-ink)', border: '1.5px solid var(--ed-ink)' }
                    : { background: 'transparent', color: 'var(--ed-muted)', border: '1px solid var(--ed-hairline)' }}
                />
              </div>
            </div>

            {/* Contenido */}
            {loading ? (
              <div className="flex items-center justify-center py-20"><LoadingSpinner /></div>
            ) : subs.length === 0 ? (
              <div className="px-6 py-14 text-center">
                <p className="ed-display text-xl" style={{ color: 'var(--ed-ink)' }}>Sin suscripciones</p>
                <p className="text-sm max-w-sm mx-auto leading-relaxed mt-1" style={{ color: 'var(--ed-muted)' }}>
                  {plans.length === 0
                    ? 'Primero creá un plan en Servicios → Suscripciones.'
                    : 'Cargá la primera suscripción: cliente, plan, inicio y forma de pago.'}
                </p>
                {canEdit && plans.length > 0 && (
                  <button onClick={openNewSub} className="ed-cta mt-3">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M12 5v14M5 12h14" strokeLinecap="round" /></svg>
                    Nueva suscripción
                  </button>
                )}
              </div>
            ) : rows.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink-soft)' }}>Nada coincide con la búsqueda o los filtros</p>
                <button
                  onClick={() => { setSearch(''); setStatusChip('all'); setPeriodChip('all'); }}
                  className="mt-2 text-xs font-semibold underline" style={{ color: 'var(--ed-muted)' }}
                >
                  Limpiar filtros
                </button>
              </div>
            ) : (
              <>
              {/* Desktop/tablet: tabla */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full" style={{ minWidth: 720, borderCollapse: 'collapse' }}>
                  <thead>
                    <tr style={{ background: 'var(--ed-paper-deep)' }}>
                      {(['Cliente', 'Plan', 'Estado', 'Vence', ''] as const).map((h, i) => (
                        <th key={h + i} className={`px-4 py-2.5 text-left text-[10px] font-bold uppercase tracking-wider ${i === 4 ? 'text-right' : ''}`}
                          style={{ color: 'var(--ed-muted)', borderBottom: '1px solid var(--ed-hairline)' }}>
                          {h === 'Cliente' && sortKey === 'name' ? 'Nombre ℅' : h === 'Vence' && sortKey === 'expiry' ? 'Vence ℅' : h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((s) => {
                      const c = STATUS_COLORS[s.status_color];
                      const badgeLabel =
                        s.status_color === 'amber' ? 'Último período'
                          : s.status_color === 'red' ? 'Vencida'
                            : s.status === 'cancelled' ? 'Cancelada'
                              : s.status === 'paused' ? 'Pausada'
                                : 'Al día';
                      return (
                        <tr key={s.id} className="transition-colors" style={{ borderBottom: '1px solid var(--ed-hairline-soft)' }}>
                          {/* Cliente */}
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-3">
                              <span className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0"
                                style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}>
                                {initials(s.customer_name)}
                              </span>
                              <div className="min-w-0">
                                <p className="text-sm font-semibold truncate" style={{ color: 'var(--ed-ink)' }}>{s.customer_name}</p>
                                <p className="text-[11px] tabular-nums truncate" style={{ color: 'var(--ed-muted)' }}>{s.customer_phone || '—'}</p>
                              </div>
                            </div>
                          </td>
                          {/* Plan */}
                          <td className="px-4 py-3">
                            <p className="text-sm truncate" style={{ color: 'var(--ed-ink-soft)' }}>{s.plan_name}</p>
                            <p className="text-[11px] mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                              {periodWord(s.period_type)}
                              {s.payment_method === 'mp' ? ' · auto MP' : ''}
                            </p>
                          </td>
                          {/* Estado */}
                          <td className="px-4 py-3">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold whitespace-nowrap"
                              style={{ background: c.bg, border: `1px solid ${c.border}`, color: c.fg }}>
                              <span className="w-1.5 h-1.5 rounded-full" style={{ background: c.fg }} />
                              {badgeLabel}
                            </span>
                          </td>
                          {/* Vence */}
                          <td className="px-4 py-3">
                            <p className="text-sm font-bold tabular-nums whitespace-nowrap" style={{ color: 'var(--ed-ink)' }}>{formatISODate(s.period_end)}</p>
                            <p className="text-[11px] font-semibold tabular-nums whitespace-nowrap" style={{ color: daysColor(s) }}>
                              {s.days_left < 0 ? 'vencida' : `en ${s.days_left} día${s.days_left === 1 ? '' : 's'}`}
                            </p>
                          </td>
                          {/* Acciones */}
                          <td className="px-4 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Slots fijos: si la acción no aplica se deja el
                                  hueco (invisible) para que las columnas no bailen. */}
                              <a href={wspHref(s)} target="_blank" rel="noreferrer" title="Avisar por WhatsApp"
                                aria-hidden={!s.customer_phone} tabIndex={s.customer_phone ? 0 : -1}
                                className={`inline-flex items-center justify-center w-8 h-8 rounded-lg transition-transform active:scale-95 ${s.customer_phone ? '' : 'invisible pointer-events-none'}`}
                                style={{ background: 'color-mix(in srgb, #22c55e 12%, transparent)', border: '1px solid color-mix(in srgb, #22c55e 30%, transparent)', color: '#15803d' }}>
                                <WspGlyph />
                              </a>
                              <button onClick={() => { setRenewTarget(s); setRenewPeriods('1'); setRenewMethod(s.payment_method === 'transfer' ? 'transfer' : 'cash'); setRenewError(null); }}
                                aria-hidden={!(canEdit && s.payment_method !== 'mp' && s.status !== 'cancelled')}
                                tabIndex={canEdit && s.payment_method !== 'mp' && s.status !== 'cancelled' ? 0 : -1}
                                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap ${canEdit && s.payment_method !== 'mp' && s.status !== 'cancelled' ? '' : 'invisible pointer-events-none'}`}
                                style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}>
                                Marcar paga
                              </button>
                              <button onClick={() => void handleEnableMp(s)} disabled={mpBusyId === s.id}
                                title="Activar cobro automático (MP)"
                                aria-hidden={!(canEdit && !s.mp_preapproval_id && s.status === 'active')}
                                tabIndex={canEdit && !s.mp_preapproval_id && s.status === 'active' ? 0 : -1}
                                className={`inline-flex items-center justify-center w-8 h-8 rounded-lg ${canEdit && !s.mp_preapproval_id && s.status === 'active' ? '' : 'invisible pointer-events-none'}`}
                                style={{ background: 'color-mix(in srgb, #6366f1 10%, transparent)', border: '1px solid color-mix(in srgb, #6366f1 25%, transparent)', color: '#4338ca' }}>
                                {mpBusyId === s.id ? '…' : (
                                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                    <rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" />
                                  </svg>
                                )}
                              </button>
                              <button onClick={() => openEditSub(s)} title="Editar"
                                aria-hidden={!canEdit} tabIndex={canEdit ? 0 : -1}
                                className={`inline-flex items-center justify-center w-8 h-8 rounded-lg ${canEdit ? '' : 'invisible pointer-events-none'}`}
                                style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}>
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                              </button>
                              <button onClick={() => setCancelSubId(s.id)} title="Cancelar suscripción"
                                aria-hidden={!(canEdit && s.status !== 'cancelled')}
                                tabIndex={canEdit && s.status !== 'cancelled' ? 0 : -1}
                                className={`inline-flex items-center justify-center w-8 h-8 rounded-lg ed-danger-soft ${canEdit && s.status !== 'cancelled' ? '' : 'invisible pointer-events-none'}`}>
                                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="M5.5 5.5l13 13" /></svg>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile (<768px, probado hasta 450px): filas apiladas */}
              <div className="md:hidden">
                {rows.map((s) => {
                  const c = STATUS_COLORS[s.status_color];
                  const badgeLabel =
                    s.status_color === 'amber' ? 'Último período'
                      : s.status_color === 'red' ? 'Vencida'
                        : s.status === 'cancelled' ? 'Cancelada'
                          : s.status === 'paused' ? 'Pausada'
                            : 'Al día';
                  return (
                    <div key={s.id} className="px-4 py-3" style={{ borderBottom: '1px solid var(--ed-hairline-soft)' }}>
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-8 h-8 rounded-full flex items-center justify-center text-[11px] font-bold shrink-0"
                            style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}>
                            {initials(s.customer_name)}
                          </span>
                          <div className="min-w-0">
                            <p className="text-sm font-semibold truncate" style={{ color: 'var(--ed-ink)' }}>{s.customer_name}</p>
                            <p className="text-[11px] truncate" style={{ color: 'var(--ed-muted)' }}>{s.plan_name} · {periodWord(s.period_type)}</p>
                          </div>
                        </div>
                        <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap shrink-0"
                          style={{ background: c.bg, border: `1px solid ${c.border}`, color: c.fg }}>
                          <span className="w-1.5 h-1.5 rounded-full" style={{ background: c.fg }} />
                          {badgeLabel}
                        </span>
                      </div>
                      <p className="text-xs mt-1.5 tabular-nums" style={{ color: 'var(--ed-muted)' }}>
                        Vence <span className="font-bold" style={{ color: 'var(--ed-ink)' }}>{formatISODate(s.period_end)}</span>
                        {' · '}
                        <span className="font-semibold" style={{ color: daysColor(s) }}>
                          {s.days_left < 0 ? 'vencida' : `en ${s.days_left} día${s.days_left === 1 ? '' : 's'}`}
                        </span>
                      </p>
                      <div className="flex items-center gap-1.5 mt-2">
                        <a href={wspHref(s)} target="_blank" rel="noreferrer" title="Avisar por WhatsApp"
                          aria-hidden={!s.customer_phone} tabIndex={s.customer_phone ? 0 : -1}
                          className={`inline-flex items-center justify-center w-9 h-9 rounded-lg ${s.customer_phone ? '' : 'invisible pointer-events-none'}`}
                          style={{ background: 'color-mix(in srgb, #22c55e 12%, transparent)', border: '1px solid color-mix(in srgb, #22c55e 30%, transparent)', color: '#15803d' }}>
                          <WspGlyph size={15} />
                        </a>
                        <button onClick={() => { setRenewTarget(s); setRenewPeriods('1'); setRenewMethod(s.payment_method === 'transfer' ? 'transfer' : 'cash'); setRenewError(null); }}
                          aria-hidden={!(canEdit && s.payment_method !== 'mp' && s.status !== 'cancelled')}
                          tabIndex={canEdit && s.payment_method !== 'mp' && s.status !== 'cancelled' ? 0 : -1}
                          className={`px-3 py-2 rounded-lg text-xs font-semibold ${canEdit && s.payment_method !== 'mp' && s.status !== 'cancelled' ? '' : 'invisible pointer-events-none'}`}
                          style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}>
                          Marcar paga
                        </button>
                        <button onClick={() => void handleEnableMp(s)} disabled={mpBusyId === s.id} title="Activar cobro automático (MP)"
                          aria-hidden={!(canEdit && !s.mp_preapproval_id && s.status === 'active')}
                          tabIndex={canEdit && !s.mp_preapproval_id && s.status === 'active' ? 0 : -1}
                          className={`inline-flex items-center justify-center w-9 h-9 rounded-lg ${canEdit && !s.mp_preapproval_id && s.status === 'active' ? '' : 'invisible pointer-events-none'}`}
                          style={{ background: 'color-mix(in srgb, #6366f1 10%, transparent)', border: '1px solid color-mix(in srgb, #6366f1 25%, transparent)', color: '#4338ca' }}>
                          {mpBusyId === s.id ? '…' : (
                            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                              <rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" />
                            </svg>
                          )}
                        </button>
                        <span className="flex-1" aria-hidden="true" />
                        <button onClick={() => openEditSub(s)} title="Editar"
                          aria-hidden={!canEdit} tabIndex={canEdit ? 0 : -1}
                          className={`inline-flex items-center justify-center w-9 h-9 rounded-lg ${canEdit ? '' : 'invisible pointer-events-none'}`}
                          style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" /><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" /></svg>
                        </button>
                        <button onClick={() => setCancelSubId(s.id)} title="Cancelar suscripción"
                          aria-hidden={!(canEdit && s.status !== 'cancelled')}
                          tabIndex={canEdit && s.status !== 'cancelled' ? 0 : -1}
                          className={`inline-flex items-center justify-center w-9 h-9 rounded-lg ed-danger-soft ${canEdit && s.status !== 'cancelled' ? '' : 'invisible pointer-events-none'}`}>
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><path d="M5.5 5.5l13 13" /></svg>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              </>
            )}
          </div>
          <p className="text-[11px] mt-2 text-right" style={{ color: 'var(--ed-muted)' }}>
            {rows.length} de {subs.length} suscriptores · gestión de planes en Servicios → Suscripciones
          </p>
        </div>

        {/* ===== Modal: nueva suscripción ===== */}
        {showSubForm && (
          <Modal
            backdropClassName="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
            onBackdropClick={() => { setShowSubForm(false); resetSubForm(); }}
            panelClassName="fixed inset-x-4 top-1/2 -translate-y-1/2 z-[60] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-lg"
          >
            <div className="ed-modal-panel ed-scroll-slim rounded-3xl overflow-hidden max-h-[85vh] overflow-y-auto">
              <div className="sticky top-0 px-6 py-4 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--ed-hairline)', background: 'var(--ed-paper-deep)' }}>
                <h3 className="text-base font-semibold ed-display" style={{ color: 'var(--ed-ink)' }}>Nueva suscripción</h3>
                <button type="button" onClick={() => { setShowSubForm(false); resetSubForm(); }}
                  className="w-8 h-8 flex items-center justify-center rounded-xl" style={{ color: 'var(--ed-muted)' }} aria-label="Cerrar">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" /></svg>
                </button>
              </div>
              <form onSubmit={handleCreateSub} className="p-6 space-y-5">
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Cliente</label>
                  <DropdownSelect
                    value={subCustomerId}
                    onChange={(v) => setSubCustomerId(v)}
                    options={[
                      { value: '', label: '— Nuevo cliente —' },
                      ...customers.map((c) => ({ value: c.id, label: `${c.name}${c.phone ? ` · ${c.phone}` : ''}` })),
                    ]}
                    ariaLabel="Cliente"
                    triggerClassName="ed-input flex items-center justify-between gap-2 text-left"
                  />
                  {subCustomerId === '' && (
                    <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <input type="text" value={subName} onChange={(e) => setSubName(e.target.value)} placeholder="Nombre *" className="ed-input" />
                      <input type="tel" value={subPhone} onChange={(e) => setSubPhone(e.target.value)} placeholder="Teléfono *" className="ed-input" />
                      <input type="email" value={subEmail} onChange={(e) => setSubEmail(e.target.value)} placeholder="Email (opcional)" className="ed-input sm:col-span-2" />
                    </div>
                  )}
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Plan</label>
                  <DropdownSelect
                    value={subPlanId}
                    onChange={(v) => setSubPlanId(v)}
                    options={plans.filter((p) => p.is_active).map((p) => ({ value: p.id, label: `${p.name} — ${formatPrice(p.price)}/${periodWord(p.period_type)}` }))}
                    ariaLabel="Plan"
                    triggerClassName="ed-input flex items-center justify-between gap-2 text-left"
                  />
                  {plans.filter((p) => p.is_active).length === 0 && (
                    <p className="text-[11px] mt-1" style={{ color: '#BE123C' }}>
                      No hay planes activos — creá uno en Servicios → Suscripciones.
                    </p>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Inicio</label>
                    <input type="date" value={subStart} onChange={(e) => setSubStart(e.target.value)} className="ed-input" />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Duración</label>
                    <div className="flex items-center gap-2">
                      <input type="text" inputMode="numeric" value={subPeriods} disabled={subUnlimited}
                        onChange={(e) => setSubPeriods(e.target.value.replace(/[^0-9]/g, ''))}
                        placeholder="Ej: 3" className="ed-input" style={{ maxWidth: 90, opacity: subUnlimited ? 0.5 : 1 }} />
                      <label className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer" style={{ color: 'var(--ed-ink-soft)' }}>
                        <input type="checkbox" checked={subUnlimited} onChange={(e) => setSubUnlimited(e.target.checked)} />
                        Ilimitada
                      </label>
                    </div>
                    <p className="text-[11px] mt-1" style={{ color: 'var(--ed-muted)' }}>
                      En {periodWord(plans.find((p) => p.id === subPlanId)?.period_type ?? 'month', true)}{subUnlimited ? ' (se renueva hasta cancelarla)' : ''}.
                    </p>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Forma de pago</label>
                  <DropdownSelect
                    value={subMethod}
                    onChange={(v) => setSubMethod(v as PaymentMethod)}
                    options={[
                      { value: 'cash', label: 'Efectivo' },
                      { value: 'transfer', label: 'Transferencia' },
                      { value: 'mp', label: 'Mercado Pago (débito automático)' },
                    ]}
                    ariaLabel="Forma de pago"
                    triggerClassName="ed-input flex items-center justify-between gap-2 text-left"
                  />
                  <p className="text-[11px] mt-1" style={{ color: 'var(--ed-muted)' }}>
                    {subMethod === 'mp'
                      ? 'Al crearla, apretá el ícono de MP y mandale el link/QR al cliente: MP le debita solo cada período.'
                      : 'Se registra el pago del período inicial en Economía.'}
                  </p>
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Notas (opcional)</label>
                  <input type="text" value={subNotes} onChange={(e) => setSubNotes(e.target.value)} className="ed-input" />
                </div>
                {subError && <p className="text-sm font-semibold" style={{ color: '#BE123C' }}>{subError}</p>}
                <div className="flex items-center justify-end gap-3 pt-2">
                  <button type="button" onClick={() => { setShowSubForm(false); resetSubForm(); }} className="ed-btn">Cancelar</button>
                  <button type="submit" className="ed-cta" disabled={savingSub}>{savingSub ? 'Guardando…' : 'Crear suscripción'}</button>
                </div>
              </form>
            </div>
          </Modal>
        )}

        {/* ===== Modal: marcar paga ===== */}
        {renewTarget && (
          <Modal
            backdropClassName="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
            onBackdropClick={() => setRenewTarget(null)}
            panelClassName="fixed inset-x-4 top-1/2 -translate-y-1/2 z-[60] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-sm"
          >
            <div className="ed-modal-panel rounded-3xl overflow-hidden p-6">
              <h3 className="text-base font-semibold ed-display mb-1" style={{ color: 'var(--ed-ink)' }}>Registrar pago</h3>
              <p className="text-sm mb-4" style={{ color: 'var(--ed-muted)' }}>
                {renewTarget.customer_name} · {renewTarget.plan_name} — renueva el período y entra a Economía.
              </p>
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Períodos a renovar</label>
                  <input type="text" inputMode="numeric" value={renewPeriods}
                    onChange={(e) => setRenewPeriods(e.target.value.replace(/[^0-9]/g, ''))} className="ed-input" style={{ maxWidth: 100 }} />
                </div>
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Forma de pago</label>
                  <DropdownSelect
                    value={renewMethod}
                    onChange={(v) => setRenewMethod(v as PaymentMethod)}
                    options={[
                      { value: 'cash', label: 'Efectivo' },
                      { value: 'transfer', label: 'Transferencia' },
                    ]}
                    ariaLabel="Forma de pago"
                    triggerClassName="ed-input flex items-center justify-between gap-2 text-left"
                  />
                </div>
                {renewError && <p className="text-sm font-semibold" style={{ color: '#BE123C' }}>{renewError}</p>}
                <div className="flex items-center justify-end gap-3 pt-1">
                  <button type="button" onClick={() => setRenewTarget(null)} className="ed-btn">Cancelar</button>
                  <button type="button" onClick={() => void handleRenew()} className="ed-cta" disabled={renewBusy}>
                    {renewBusy ? 'Guardando…' : 'Registrar'}
                  </button>
                </div>
              </div>
            </div>
          </Modal>
        )}

        {/* ===== Modal: editar suscripción ===== */}
        {editTarget && (
          <Modal
            backdropClassName="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
            onBackdropClick={() => setEditTarget(null)}
            panelClassName="fixed inset-x-4 top-1/2 -translate-y-1/2 z-[60] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-lg"
          >
            <div className="ed-modal-panel ed-scroll-slim rounded-3xl overflow-hidden max-h-[85vh] overflow-y-auto">
              <div className="sticky top-0 px-6 py-4 flex items-center justify-between"
                style={{ borderBottom: '1px solid var(--ed-hairline)', background: 'var(--ed-paper-deep)' }}>
                <h3 className="text-base font-semibold ed-display" style={{ color: 'var(--ed-ink)' }}>Editar suscripción</h3>
                <button type="button" onClick={() => setEditTarget(null)}
                  className="w-8 h-8 flex items-center justify-center rounded-xl" style={{ color: 'var(--ed-muted)' }} aria-label="Cerrar">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" /></svg>
                </button>
              </div>
              <form onSubmit={handleEditSub} className="p-6 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>Nombre</label>
                    <input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} className="ed-input" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>Teléfono</label>
                    <input type="tel" value={editPhone} onChange={(e) => setEditPhone(e.target.value)} className="ed-input" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>Inicio</label>
                    <input type="date" value={editStart} onChange={(e) => setEditStart(e.target.value)} className="ed-input" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>Vence</label>
                    <input type="date" value={editEnd} onChange={(e) => setEditEnd(e.target.value)} className="ed-input" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>Duración (períodos)</label>
                    <div className="flex items-center gap-2">
                      <input type="text" inputMode="numeric" value={editPeriods} disabled={editUnlimited}
                        onChange={(e) => setEditPeriods(e.target.value.replace(/[^0-9]/g, ''))}
                        className="ed-input" style={{ maxWidth: 80, opacity: editUnlimited ? 0.5 : 1 }} />
                      <label className="flex items-center gap-1.5 text-xs font-semibold cursor-pointer" style={{ color: 'var(--ed-ink-soft)' }}>
                        <input type="checkbox" checked={editUnlimited} onChange={(e) => setEditUnlimited(e.target.checked)} />
                        Ilimitada
                      </label>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>Forma de pago</label>
                    <DropdownSelect
                      value={editMethod}
                      onChange={(v) => setEditMethod(v as PaymentMethod)}
                      options={[
                        { value: 'cash', label: 'Efectivo' },
                        { value: 'transfer', label: 'Transferencia' },
                        { value: 'mp', label: 'Mercado Pago' },
                      ]}
                      ariaLabel="Forma de pago"
                      triggerClassName="ed-input flex items-center justify-between gap-2 text-left"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>Estado</label>
                    <DropdownSelect
                      value={editStatus}
                      onChange={(v) => setEditStatus(v as SubscriptionStatus)}
                      options={[
                        { value: 'active', label: 'Activa' },
                        { value: 'paused', label: 'Pausada' },
                        { value: 'cancelled', label: 'Cancelada' },
                        { value: 'expired', label: 'Vencida' },
                      ]}
                      ariaLabel="Estado"
                      triggerClassName="ed-input flex items-center justify-between gap-2 text-left"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>Notas</label>
                  <input type="text" value={editNotes} onChange={(e) => setEditNotes(e.target.value)} className="ed-input" />
                </div>
                {editError && <p className="text-sm font-semibold" style={{ color: '#BE123C' }}>{editError}</p>}
                <div className="flex items-center justify-end gap-3 pt-1">
                  <button type="button" onClick={() => setEditTarget(null)} className="ed-btn">Cancelar</button>
                  <button type="submit" className="ed-cta" disabled={editBusy}>{editBusy ? 'Guardando…' : 'Guardar cambios'}</button>
                </div>
              </form>
            </div>
          </Modal>
        )}

        {/* ===== Modal: link de cobro automático (MP) ===== */}
        {mpLink && (
          <>
            <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm" onClick={() => setMpLink(null)} />
            <div className="fixed inset-x-4 bottom-8 z-[60] sm:inset-auto sm:top-1/2 sm:left-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2 sm:w-full sm:max-w-sm">
              <div className="rounded-3xl border border-[var(--ed-hairline)] bg-[var(--ed-surface)] shadow-2xl overflow-hidden">
                <div className="p-6 text-center">
                  <h3 className="text-base font-semibold text-[var(--ed-ink)] mb-1">
                    Cobro automático
                  </h3>
                  <p className="text-sm text-[var(--ed-muted)] mb-4">
                    {mpLink.sub.customer_name} — {mpLink.sub.plan_name}
                    {mpLink.amount != null ? ` — $ ${Number(mpLink.amount).toLocaleString('es-AR')}/${periodWord(mpLink.sub.period_type)}` : ''}
                  </p>

                  <div className="inline-block bg-white p-3 rounded-2xl mb-3"
                    style={{ boxShadow: 'var(--ed-shadow-sm, 0 1px 3px rgba(0,0,0,0.1))' }}>
                    <QRCodeSVG value={mpLink.initPoint} size={168} level="M" bgColor="#FFFFFF" fgColor="#111827" />
                  </div>
                  <p className="text-xs text-[var(--ed-muted)] mb-3">
                    Mandale el QR o el link al cliente: al autorizar, MP le debita solo cada período y acá se renueva automáticamente.
                  </p>

                  <div className="flex gap-3">
                    <button type="button" onClick={() => setMpLink(null)}
                      className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-semibold text-[var(--ed-ink-soft)] bg-[var(--ed-surface-hover)] border-2 border-[var(--ed-hairline)] hover:bg-[var(--ed-paper-deep)] transition-colors active:scale-[0.97]">
                      Cerrar
                    </button>
                    <a href={mpLink.initPoint} target="_blank" rel="noreferrer"
                      className="flex-1 px-4 py-2.5 rounded-2xl text-sm font-bold text-white bg-blue-600 hover:bg-blue-700 transition-colors active:scale-[0.97] text-center">
                      Abrir link
                    </a>
                  </div>
                  <button type="button"
                    onClick={() => { void navigator.clipboard?.writeText(mpLink.initPoint); }}
                    className="mt-3 text-xs font-semibold" style={{ color: 'var(--ed-muted)' }}>
                    Copiar link
                  </button>
                </div>
              </div>
            </div>
          </>
        )}

        {/* Confirmación de cancelación */}
        {cancelSubId && (
          <ConfirmDialog
            title="¿Cancelar suscripción?"
            message="La suscripción queda cancelada y deja de contar como activa. El histórico de pagos se conserva."
            confirmLabel="Cancelar suscripción"
            onConfirm={() => void confirmCancelSub()}
            onCancel={() => setCancelSubId(null)}
          />
        )}

        {loadError && (
          <ErrorModal message={loadError} onClose={() => setLoadError(null)} />
        )}

        {/* Ayuda */}
        {helpOpen && (
          <HelpModal title="Cómo funcionan las suscripciones" onClose={() => setHelpOpen(false)} wide>
            <ul className="space-y-3">
              <HelpItem term="Planes">
                Los servicios de suscripción que ofrece tu negocio se crean en
                Servicios → Suscripciones (ej. «Gimnasio — mensual»). Cada plan
                define precio, período (mensual o semanal) y opcionalmente
                cuántas sesiones incluye.
              </HelpItem>
              <HelpItem term="La lista">
                Todos tus suscriptores en una tabla: cliente, plan, estado y
                vencimiento. Por defecto ordena «vence primero» (lo más urgente
                arriba); tocá el botón de orden para cambiar a nombre.
              </HelpItem>
              <HelpItem term="Chips">
                Los chips de arriba filtran: Activos, Por vencer (≤7 días),
                Vencidas e Inactivas, más Mensuales/Semanales. El número es
                cuántos hay de cada uno.
              </HelpItem>
              <HelpItem term="Marcar paga">
                Cuando un cliente paga en efectivo o transferencia, apretá
                «Marcar paga»: renueva su período y el cobro entra a Economía
                (cierre de caja).
              </HelpItem>
              <HelpItem term="Botón de WhatsApp">
                El ícono verde abre WhatsApp con el número del cliente y un
                mensaje avisando que su suscripción vence el {`{fecha}`} (podés
                editar el texto en Configuración → Mensajes de WhatsApp →
                «Suscripción por vencer»).
              </HelpItem>
              <HelpItem term="Mercado Pago">
                El ícono morado genera el link de cobro automático: mandale el
                QR o el link al cliente y, cuando autoriza, MP le debita solo
                cada período y acá se renueva automáticamente.
              </HelpItem>
            </ul>
          </HelpModal>
        )}
      </div>
    </DashboardLayout>
  );
}