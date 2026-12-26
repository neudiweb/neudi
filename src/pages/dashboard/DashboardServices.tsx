import * as React from 'react';
import { supabase, type Service } from '@/lib/supabase';
import { SubscriptionPlansPanel } from '@/components/dashboard/SubscriptionPlansPanel';
import { getSubscriptionsOverview, type SubscriptionPlan } from '@/services/subscriptionClientsService';
import { useAuth } from '@/contexts/AuthContext';
import { useAccess } from '@/hooks/useAccess';
import { NoAccess } from '@/components/common/NoAccess';
import { useBusiness } from '@/hooks/useBusiness';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import { FloatingActionButtons } from '@/components/common/FloatingActionButtons';
import { FloatingSearchBar } from '@/components/common/FloatingSearchBar';
import { ErrorModal } from '@/components/ErrorModal';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { Toast } from '@/components/ui/Toast';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { HelpButton, HelpModal, HelpItem, HelpShot } from '@/components/common/HelpHint';
import { DropdownSelect } from '@/components/common/DropdownSelect';
import { PriceCalculator } from '@/components/dashboard/PriceCalculator';
import { getBusinessTaxes, estimateTaxAmount, type BusinessTax } from '@/services/economyService';
import { formatPrice } from '@/utils/dateTime';

interface ServiceItem {
  id: string;
  name: string;
  description: string;
  durationMinutes: number;
  price: number;
  is_active: boolean;
  deposit_mode: 'none' | 'optional' | 'mandatory';
  deposit_percent: number | null;
}

const serviceIcon = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5"><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0 2-2h-2" /><rect x="9" y="5" width="6" height="3" rx="1" /></svg>
);

/** "120" → "2:00 hs", "90" → "1:30 hs"; menos de 1 h → "0:30 min". */
function durationToHours(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `0:${String(m).padStart(2, '0')} min`;
  return `${h}:${String(m).padStart(2, '0')} hs`;
}

export function DashboardServices() {
  const { businessSlug } = useAuth();
  const access = useAccess();
  // Solo lectura: ven los servicios pero no los modifican.
  const canEdit = access.canEdit('services');
  const { business, businessId } = useBusiness(businessSlug);
  const [services, setServices] = React.useState<ServiceItem[]>([]);
  const [showForm, setShowForm] = React.useState(false);
  const [showSuccess, setShowSuccess] = React.useState(false);
  const [deleteConfirmId, setDeleteConfirmId] = React.useState<string | null>(null);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [deleteError, setDeleteError] = React.useState<string | null>(null);
  const [viewMode, setViewMode] = React.useState<'grid' | 'list'>(() => {
    try {
      const saved = localStorage.getItem('services-view-mode');
      if (saved === 'grid' || saved === 'list') return saved;
    } catch { /* localStorage no disponible */ }
    return window.innerWidth < 768 ? 'list' : 'grid';
  });
  const [searchQuery, setSearchQuery] = React.useState('');
  const [searchOpen, setSearchOpen] = React.useState(false);
  const [helpOpen, setHelpOpen] = React.useState(false);
  // Segmentado del catálogo: servicios clásicos | planes de suscripción (051).
  // La gestión de planes vive acá (decisión 26/12/2026); la pestaña
  // Subscripciones queda para los suscriptores.
  const [catalogTab, setCatalogTab] = React.useState<'services' | 'subscriptions'>(() => {
    try {
      if (localStorage.getItem('services-catalog-tab') === 'subscriptions') return 'subscriptions';
    } catch { /* localStorage no disponible */ }
    return 'services';
  });
  const [subPlans, setSubPlans] = React.useState<SubscriptionPlan[]>([]);

  const [formName, setFormName] = React.useState('');
  const [formDescription, setFormDescription] = React.useState('');
  const [formDuration, setFormDuration] = React.useState('30');
  const [formPrice, setFormPrice] = React.useState(0);
  // Seña por servicio (plan-pagos.md §4.1)
  const [formDepositMode, setFormDepositMode] = React.useState<'none' | 'optional' | 'mandatory'>('none');
  const [formDepositPercent, setFormDepositPercent] = React.useState('');
  // Calculadora de precios (modelo v6 "precio real"): se puede abrir desde el
  // header de la pestaña o desde el formulario de servicio (desde ahí "Usar
  // este precio" completa el campo Precio).
  const [showPriceCalc, setShowPriceCalc] = React.useState(false);
  const [priceCalcFromForm, setPriceCalcFromForm] = React.useState(false);
  // Impuestos del negocio (Configuración → Mis impuestos) para mostrar en la
  // vista lista el precio real, sin impuestos y en efectivo (con descuento).
  const [taxes, setTaxes] = React.useState<BusinessTax[]>([]);

  React.useEffect(() => {
    if (!businessId) return;
    let cancelled = false;
    (async () => {
      const { taxes: data } = await getBusinessTaxes(businessId);
      if (!cancelled) setTaxes(data);
    })();
    return () => { cancelled = true; };
  }, [businessId]);

  // Carga los planes de suscripción para la vista "Suscripciones" del catálogo.
  const reloadSubPlans = React.useCallback(async () => {
    if (!businessId) return;
    const { overview } = await getSubscriptionsOverview(businessId);
    setSubPlans(overview?.plans ?? []);
  }, [businessId]);

  React.useEffect(() => {
    void reloadSubPlans();
  }, [reloadSubPlans]);

  /**
   * Desglose de precios de un servicio para la vista lista:
   *   - precio real: el que está colocado;
   *   - sin impuestos: al que queda restándole los impuestos de Mis impuestos;
   *   - en efectivo: con el descuento de Configuración → Pagos (solo
   *     transferencia/efectivo; Posnet no lo lleva).
   */
  const priceBreakdown = React.useCallback((price: number) => {
    const taxTotal = taxes.reduce((s, t) => s + estimateTaxAmount(price, t), 0);
    const discountOn = business?.deposit_transfer_discount_enabled === true;
    const discPct = discountOn ? Number(business?.deposit_transfer_discount_percent ?? 0) : 0;
    const cashPrice = discountOn && discPct > 0 ? Math.round(price * (1 - discPct / 100)) : price;
    return { taxTotal, sinImpuestos: Math.round(price - taxTotal), cashPrice, discPct: discountOn ? discPct : 0 };
  }, [taxes, business]);

  const fetchServices = React.useCallback(async (bizId: string) => {
    if (!bizId) return;
    try {
      const { data, error } = await supabase
        .from('services')
        .select('*')
        .eq('business_id', bizId)
        .eq('is_deleted', false)
        .order('name', { ascending: true }) as { data: Service[] | null; error: string | null };

      if (error) throw error;

      setServices((data || []).map((s: Service) => ({
        id: s.id,
        name: s.name,
        description: s.description ?? '',
        durationMinutes: s.duration_minutes,
        price: s.price,
        is_active: s.is_active ?? true,
        deposit_mode: s.deposit_mode ?? 'none',
        deposit_percent: s.deposit_percent ?? null,
      })));
    } catch (e) {
      console.error('Error fetching services:', e);
    } finally {
      setLoading(false);
    }
  }, [businessId]);

  React.useEffect(() => {
    if (businessId) fetchServices(businessId);
  }, [businessId, fetchServices]);

  React.useEffect(() => {
    if (!businessId) return;
    const channel = supabase
      .channel('services-changes')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'services',
          filter: `business_id=eq.${businessId}`,
        },
        () => fetchServices(businessId)
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [businessId, fetchServices]);

  const refreshServices = async () => {
    if (businessId) {
      await fetchServices(businessId);
    }
  };

  const toggleService = async (id: string, currentActive: boolean) => {
    if (!businessId || !canEdit) return;
    try {
      const { error } = await ((supabase as any).from('services').update({ is_active: !currentActive }).eq('id', id));
      if (error) {
        console.error('Error toggling service:', error);
        return;
      }
      await refreshServices();
    } catch (e) {
      console.error('Error toggling service:', e);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setFormName('');
    setFormDescription('');
    setFormDuration('30');
    setFormPrice(0);
    setFormDepositMode('none');
    setFormDepositPercent('');
    setSaveError(null);
  };

  // System back gesture closes the service form instead of navigating
  // away (it stacks over nothing, but ErrorModal/ConfirmDialog can sit
  // on top — the hook handles the ordering).
  useModalBackGesture(showForm, () => {
    setShowForm(false);
    resetForm();
  });
  // Same for the floating search overlay.
  useModalBackGesture(searchOpen, () => setSearchOpen(false));

  const openEdit = (service: ServiceItem) => {
    if (!canEdit) return;
    setEditingId(service.id);
    setFormName(service.name);
    setFormDescription(service.description);
    setFormDuration(String(service.durationMinutes));
    setFormPrice(service.price);
    setFormDepositMode(service.deposit_mode);
    setFormDepositPercent(
      service.deposit_percent != null ? String(service.deposit_percent) : ''
    );
    setShowForm(true);
  };

  const openNew = () => {
    if (!canEdit) return;
    resetForm();
    setShowForm(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!businessId || !canEdit || !formName.trim()) return;
    setSaveError(null);

    const duration = formDuration.trim() === '' ? NaN : Number(formDuration);
    if (!Number.isFinite(duration) || !Number.isInteger(duration) || duration < 1) {
      setSaveError('Ingresá una duración válida (en minutos).');
      return;
    }

    // Seña: el porcentaje es obligatorio si el servicio pide seña.
    let depositPercent: number | null = null;
    if (formDepositMode !== 'none') {
      const trimmed = formDepositPercent.trim().replace(',', '.');
      const pct = Number(trimmed);
      if (trimmed === '' || Number.isNaN(pct) || pct < 1 || pct > 100) {
        setSaveError('El porcentaje de la seña debe ser un número entre 1 y 100.');
        return;
      }
      depositPercent = Math.round(pct * 100) / 100;
    }

    const serviceData = {
      name: formName,
      description: formDescription || null,
      duration_minutes: duration,
      price: formPrice,
      deposit_mode: formDepositMode,
      deposit_percent: depositPercent,
    };

    try {
      if (editingId) {
        const { error: deleteOldError } = await ((supabase as any).from('services').update({ is_deleted: true }).eq('id', editingId));
        if (deleteOldError) {
          console.error('Error deactivating old service:', deleteOldError);
          setSaveError('No se pudo guardar el servicio. Intentá de nuevo.');
          return;
        }
        const { error: insertError } = await ((supabase as any).from('services').insert({ ...serviceData, business_id: businessId }));
        if (insertError) {
          console.error('Error saving service:', insertError);
          setSaveError('No se pudo guardar el servicio. Intentá de nuevo.');
          return;
        }
      } else {
        const { error: insertError } = await ((supabase as any).from('services').insert({ ...serviceData, business_id: businessId }));
        if (insertError) {
          console.error('Error saving service:', insertError);
          setSaveError('No se pudo guardar el servicio. Intentá de nuevo.');
          return;
        }
      }

      setShowForm(false);
      resetForm();
      await refreshServices();
      setShowSuccess(true);
      setTimeout(() => setShowSuccess(false), 1000);
    } catch (e) {
      console.error('Error saving service:', e);
      setSaveError('No se pudo guardar el servicio. Intentá de nuevo.');
    }
  };

  const handleDelete = async (id: string) => {
    if (!canEdit) return;
    setDeleteConfirmId(id);
  };

  const confirmDelete = async () => {
    if (!deleteConfirmId || !canEdit) return;
    try {
      const { error: deleteError } = await ((supabase as any).from('services').update({ is_deleted: true }).eq('id', deleteConfirmId));
      if (deleteError) {
        console.error('Error deleting service:', deleteError);
        setDeleteError('No se pudo eliminar el servicio. Intentá de nuevo.');
        setDeleteConfirmId(null);
        return;
      }
      await refreshServices();
    } catch (e) {
      console.error('Error deleting service:', e);
      setDeleteError('No se pudo eliminar el servicio. Intentá de nuevo.');
    }
    setDeleteConfirmId(null);
  };

  const cancelForm = () => {
    setShowForm(false);
    resetForm();
  };

  const filteredServices = React.useMemo(() => {
    if (!searchQuery.trim()) return services;
    const q = searchQuery.toLowerCase();
    return services.filter(s =>
      s.name.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q)
    );
  }, [services, searchQuery]);

  const Toggle = ({ service }: { service: ServiceItem }) => (
    <button
      onClick={() => toggleService(service.id, service.is_active)}
      data-on={service.is_active}
      className="ed-switch"
      aria-label={service.is_active ? 'Desactivar servicio' : 'Activar servicio'}
      role="switch"
      aria-checked={service.is_active}
    />
  );

  /** Estado del servicio: verde "Disponible" / gris "No disponible". */
  const StatusText = ({ service }: { service: ServiceItem }) => (
    <span
      className="inline-flex items-center gap-1.5 text-[11px] font-semibold whitespace-nowrap"
      style={{ color: service.is_active ? 'var(--color-accent-ink, #15803d)' : 'var(--ed-muted)' }}
    >
      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: 'currentColor' }} />
      {service.is_active ? 'Disponible' : 'No disponible'}
    </span>
  );

  const EditButton = ({ service, className }: { service: ServiceItem; className?: string }) => (
    <button
      onClick={() => openEdit(service)}
      disabled={!service.is_active}
      className={className}
      title="Editar"
      style={{
        background: 'var(--ed-surface)',
        border: '1px solid var(--ed-hairline)',
        color: service.is_active ? 'var(--ed-ink-soft)' : 'var(--ed-muted)',
        cursor: service.is_active ? 'pointer' : 'not-allowed',
        opacity: service.is_active ? 1 : 0.6,
      }}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
        <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
      </svg>
    </button>
  );

  // Chip compacto de seña: de un vistazo se ve qué servicios piden seña y cuánto.
  const DepositChip = ({ service }: { service: ServiceItem }) => {
    if (service.deposit_mode === 'none' || service.deposit_percent == null) {
      return (
        <span className="text-[10px] font-semibold" style={{ color: 'var(--ed-muted)' }}>
          Sin seña
        </span>
      );
    }
    const mandatory = service.deposit_mode === 'mandatory';
    return (
      <span
        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold whitespace-nowrap"
        style={{
          background: mandatory
            ? 'color-mix(in srgb, var(--color-accent-500) 10%, transparent)'
            : 'var(--ed-paper-deep)',
          border: `1px solid ${mandatory
            ? 'color-mix(in srgb, var(--color-accent-500) 30%, transparent)'
            : 'var(--ed-hairline-soft)'}`,
          color: mandatory ? 'var(--color-accent-600)' : 'var(--ed-ink-soft)',
        }}
      >
        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" strokeLinecap="round" />
        </svg>
        {mandatory ? 'Seña obligatoria' : 'Seña opcional'} · {service.deposit_percent}%
      </span>
    );
  };

  const DeleteButton = ({ service, className }: { service: ServiceItem; className?: string }) => (
    <button
      onClick={() => handleDelete(service.id)}
      title="Eliminar"
      className={`${className ?? ''} ed-danger-soft`}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0v14a2 2 0 01-2 2H7a2 2 0 01-2-2V7h14z" strokeLinecap="round" />
      </svg>
    </button>
  );

  const GridCard = ({ service }: { service: ServiceItem }) => {
    const b = priceBreakdown(service.price);
    return (
    <div
      className="ed-card"
      style={{ padding: 0, overflow: 'hidden', opacity: service.is_active ? 1 : 0.6 }}
    >
      <div
        style={{
          height: 4,
          background: service.is_active
            ? 'linear-gradient(90deg, var(--color-accent-600), var(--color-accent-400))'
            : 'var(--ed-hairline)',
        }}
      />
      <div className="p-6">
        <div className="flex items-start justify-between mb-4 gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
              style={{
                background: 'var(--ed-paper-deep)',
                border: '1px solid var(--ed-hairline-soft)',
                color: service.is_active ? 'var(--color-accent-600)' : 'var(--ed-muted)',
              }}
            >
              {serviceIcon}
            </div>
            <div className="min-w-0">
              <h3
                className="text-base font-semibold leading-tight tracking-tight truncate"
                style={{ color: 'var(--ed-ink)', fontFamily: 'var(--ed-font-display)' }}
              >
                {service.name}
              </h3>
            </div>
          </div>
          <StatusText service={service} />
        </div>

        {service.description && (
          <p className="text-sm mb-5 line-clamp-2 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
            {service.description}
          </p>
        )}

        <div className="flex items-end justify-between mb-5">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ color: 'var(--ed-muted)', fontFamily: 'var(--ed-font-mono)' }}>Precio real</p>
            <p className="text-2xl font-bold tracking-tight" style={{ color: 'var(--ed-ink)', fontFamily: 'var(--ed-font-display)' }}>
              {formatPrice(service.price)}
            </p>
            {(b.taxTotal > 0 || b.discPct > 0) && (
              <div className="text-[11px] mt-1 space-y-0.5" style={{ color: 'var(--ed-muted)' }}>
                {b.taxTotal > 0 && (
                  <p>
                    sin impuestos:{' '}
                    <span className="font-semibold tabular-nums" style={{ color: 'var(--ed-ink-soft)' }}>
                      {formatPrice(b.sinImpuestos)}
                    </span>
                  </p>
                )}
                {b.discPct > 0 && (
                  <p>
                    en efectivo:{' '}
                    <span className="font-semibold tabular-nums" style={{ color: 'var(--color-accent-ink, var(--color-accent-700))' }}>
                      {formatPrice(b.cashPrice)}
                    </span>
                    {' '}· −{b.discPct}%
                  </p>
                )}
              </div>
            )}
            <div className="mt-1.5">
              <DepositChip service={service} />
            </div>
          </div>
          <div className="flex flex-col items-center gap-1">
            <div
              className="flex items-center gap-2 px-3 py-2 rounded-xl"
              style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline-soft)' }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: 'var(--ed-muted)' }}>
                <circle cx="12" cy="12" r="9" />
                <path d="M12 7v5l3 3" strokeLinecap="round" />
              </svg>
              <span className="text-sm font-semibold" style={{ color: 'var(--ed-ink-soft)' }}>{service.durationMinutes} min</span>
            </div>
            <span className="text-[11px] font-semibold tabular-nums" style={{ color: 'var(--ed-muted)' }}>
              {durationToHours(service.durationMinutes)}
            </span>
          </div>
        </div>

        {canEdit && (
        <div
          className="flex items-center gap-2 pt-4"
          style={{ borderTop: '1px solid var(--ed-hairline)' }}
        >
          <button
            onClick={() => openEdit(service)}
            disabled={!service.is_active}
            className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold transition-colors"
            style={{
              background: 'var(--ed-paper-deep)',
              border: '1px solid var(--ed-hairline)',
              color: 'var(--ed-ink-soft)',
              cursor: service.is_active ? 'pointer' : 'not-allowed',
              opacity: service.is_active ? 1 : 0.6,
            }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
              <path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z" />
            </svg>
            Editar
          </button>
          <DeleteButton
            service={service}
            className="inline-flex items-center justify-center w-11 h-11 rounded-xl transition-transform active:scale-95"
          />
          <Toggle service={service} />
        </div>
        )}
      </div>
    </div>
    );
  };

  /** Desglose de precios (vista lista): precio real, sin impuestos y en
   *  efectivo (con el descuento de Configuración → Pagos si está activo). */
  const PriceBreakdown = ({ service }: { service: ServiceItem }) => {
    const b = priceBreakdown(service.price);
    return (
      <div className="text-right">
        <p className="text-[10px] font-bold uppercase tracking-widest mb-0.5" style={{ color: 'var(--ed-muted)' }}>
          Precio real
        </p>
        <p className="text-lg font-bold" style={{ color: 'var(--ed-ink)', fontFamily: 'var(--ed-font-display)' }}>
          {formatPrice(service.price)}
        </p>
        {(b.taxTotal > 0 || b.discPct > 0) && (
          <div className="text-[11px] mt-0.5 space-y-0.5">
            {b.taxTotal > 0 && (
              <p style={{ color: 'var(--ed-muted)' }}>
                sin impuestos: <span className="font-semibold tabular-nums" style={{ color: 'var(--ed-ink-soft)' }}>{formatPrice(b.sinImpuestos)}</span>
              </p>
            )}
            {b.discPct > 0 && (
              <p style={{ color: 'var(--ed-muted)' }}>
                en efectivo: <span className="font-semibold tabular-nums" style={{ color: 'var(--color-accent-ink, var(--color-accent-700))' }}>{formatPrice(b.cashPrice)}</span>
                {' '}· −{b.discPct}%
              </p>
            )}
          </div>
        )}
      </div>
    );
  };

  const ListRow = ({ service }: { service: ServiceItem }) => {
    const b = priceBreakdown(service.price);
    return (
    <div
      className="ed-card"
      style={{ padding: 0, overflow: 'hidden', opacity: service.is_active ? 1 : 0.6 }}
    >
      <div className="p-4 sm:p-5">
        {/* Mobile: lista compacta — los 3 controles (editar/borrar/switch)
            apilados arriba a la derecha del nombre; el detalle "sin
            impuestos / en efectivo" abajo a la derecha. Desktop no cambia. */}
        <div className="flex flex-col gap-2 sm:hidden">
          <div className="flex items-start gap-3">
            <div
              className="w-10 h-10 rounded-xl flex-shrink-0 flex items-center justify-center"
              style={{
                background: 'var(--ed-paper-deep)',
                border: '1px solid var(--ed-hairline-soft)',
                color: service.is_active ? 'var(--color-accent-600)' : 'var(--ed-muted)',
              }}
            >
              {serviceIcon}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold truncate" style={{ color: 'var(--ed-ink)' }}>{service.name}</h3>
                <span className="flex-shrink-0">
                  <StatusText service={service} />
                </span>
              </div>
              {service.description && (
                <p className="text-xs truncate mt-0.5" style={{ color: 'var(--ed-muted)' }}>{service.description}</p>
              )}
              <div className="mt-1">
                <DepositChip service={service} />
              </div>
            </div>
            {canEdit && (
              <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
                <EditButton service={service} className="inline-flex items-center justify-center w-8 h-8 rounded-lg transition-transform active:scale-95" />
                <div className="flex items-center gap-1.5">
                  <Toggle service={service} />
                  <DeleteButton service={service} className="inline-flex items-center justify-center w-8 h-8 rounded-lg transition-transform active:scale-95" />
                </div>
              </div>
            )}
          </div>

          <div className="flex items-end justify-between gap-3">
            <div className="flex items-end gap-4 min-w-0">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-widest mb-0.5" style={{ color: 'var(--ed-muted)' }}>
                  Precio real
                </p>
                <p className="text-lg font-bold leading-none" style={{ color: 'var(--ed-ink)', fontFamily: 'var(--ed-font-display)' }}>
                  {formatPrice(service.price)}
                </p>
              </div>
              {(b.taxTotal > 0 || b.discPct > 0) && (
                <div className="text-[11px] leading-snug" style={{ color: 'var(--ed-muted)' }}>
                  {b.taxTotal > 0 && (
                    <p>
                      sin impuestos: <span className="font-semibold tabular-nums" style={{ color: 'var(--ed-ink-soft)' }}>{formatPrice(b.sinImpuestos)}</span>
                    </p>
                  )}
                  {b.discPct > 0 && (
                    <p>
                      en efectivo: <span className="font-semibold tabular-nums" style={{ color: 'var(--color-accent-ink, var(--color-accent-700))' }}>{formatPrice(b.cashPrice)}</span>
                      {' '}· −{b.discPct}%
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-col items-center gap-0.5 flex-shrink-0">
              <div
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold"
                style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline-soft)', color: 'var(--ed-ink-soft)' }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 3" strokeLinecap="round" />
                </svg>
                {service.durationMinutes} min
              </div>
              <span className="text-[10px] font-semibold tabular-nums" style={{ color: 'var(--ed-muted)' }}>
                {durationToHours(service.durationMinutes)}
              </span>
            </div>
          </div>
        </div>

        {/* Desktop: single row */}
        <div className="hidden sm:flex sm:items-center sm:gap-6">
          <div className="flex items-center gap-3.5 flex-1 min-w-0">
            <div
              className="w-10 h-10 rounded-xl flex-shrink-0 flex items-center justify-center"
              style={{
                background: 'var(--ed-paper-deep)',
                border: '1px solid var(--ed-hairline-soft)',
                color: service.is_active ? 'var(--color-accent-600)' : 'var(--ed-muted)',
              }}
            >
              {serviceIcon}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-semibold truncate" style={{ color: 'var(--ed-ink)' }}>{service.name}</h3>
                <span className="flex-shrink-0">
                  <StatusText service={service} />
                </span>
              </div>
              {service.description && (
                <p className="text-xs truncate mt-0.5" style={{ color: 'var(--ed-muted)' }}>{service.description}</p>
              )}
              <div className="mt-1">
                <DepositChip service={service} />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-6 flex-shrink-0">
            <PriceBreakdown service={service} />
            <div className="flex flex-col items-center gap-0.5">
              <div
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold"
                style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline-soft)', color: 'var(--ed-ink-soft)' }}
              >
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M12 7v5l3 3" strokeLinecap="round" />
                </svg>
                {service.durationMinutes} min
              </div>
              <span className="text-[10px] font-semibold tabular-nums" style={{ color: 'var(--ed-muted)' }}>
                {durationToHours(service.durationMinutes)}
              </span>
            </div>
          </div>

          {canEdit && (
          <div className="flex flex-col items-end gap-1.5 flex-shrink-0">
            <div className="flex items-center gap-1.5">
              <EditButton service={service} className="inline-flex items-center justify-center w-9 h-9 rounded-lg transition-transform active:scale-95" />
              <DeleteButton service={service} className="inline-flex items-center justify-center w-9 h-9 rounded-lg transition-transform active:scale-95" />
            </div>
            <Toggle service={service} />
          </div>
          )}
        </div>
      </div>
    </div>
  );
  };

  if (!access.canSee('services')) {
    return <NoAccess sectionLabel="de Servicios" currentTab="services" />;
  }

  return (
    <DashboardLayout currentTab="services">
      <div className="ed-shell">
        <div className="ed-shell-inner ed-page-with-fabs">
          {/* Success toast */}
          {showSuccess && (
            <Toast variant="success" position="center" title="Servicio guardado con éxito" />
          )}

          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 ed-fade-in">
            <div className="flex items-center gap-4">
              <div className="ed-hero-icon" style={{ width: 48, height: 48 }}>
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0 2-2h-2" />
                  <rect x="9" y="5" width="6" height="3" rx="1" />
                </svg>
              </div>
              <div>
                <p className="ed-kicker">Catálogo</p>
                <div className="flex items-center gap-2 mt-1">
                  <h1 className="ed-display" style={{ fontSize: 'clamp(1.5rem, 3vw, 2rem)', color: 'var(--ed-ink)' }}>Servicios</h1>
                  <HelpButton label="Cómo funcionan los servicios" onClick={() => setHelpOpen(true)} />
                </div>
                <p className="text-sm mt-0.5" style={{ color: 'var(--ed-muted)' }}>Organizá y gestioná todos los servicios de tu negocio</p>
              </div>
            </div>
            {canEdit && catalogTab === 'services' && (
              <button onClick={openNew} className="ed-cta">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                  <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                </svg>
                Nuevo servicio
              </button>
            )}
          </div>

          {/* Segmentado del catálogo: Servicios | Suscripciones (planes 051) */}
          <div role="tablist" aria-label="Tipo de catálogo"
            className="flex items-center gap-1 mb-6 p-1 rounded-2xl w-fit ed-fade-in"
            style={{ border: '1px solid var(--ed-hairline)', background: 'var(--ed-surface)' }}>
            {([['services', 'Servicios'], ['subscriptions', 'Suscripciones']] as const).map(([id, label]) => (
              <button
                key={id}
                role="tab"
                aria-selected={catalogTab === id}
                onClick={() => {
                  setCatalogTab(id);
                  try { localStorage.setItem('services-catalog-tab', id); } catch { /* noop */ }
                }}
                className="px-4 py-2 rounded-xl text-sm font-semibold transition-colors"
                style={{
                  background: catalogTab === id ? 'var(--color-accent-fill)' : 'transparent',
                  color: catalogTab === id ? 'var(--ed-ink)' : 'var(--ed-muted)',
                }}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Recordatorio de comisión: se muestra solo en el formulario de
              crear/editar servicio (no en la pestaña). */}
          {!canEdit && (
            <div
              className="flex items-center gap-2.5 rounded-2xl px-4 py-3 mb-6 text-sm ed-fade-in"
              style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              Estás en modo solo lectura: solo el propietario o un administrador pueden modificar los servicios.
            </div>
          )}

          {catalogTab === 'subscriptions' ? (
            <SubscriptionPlansPanel
              businessId={businessId}
              plans={subPlans}
              canEdit={canEdit}
              onChanged={() => void reloadSubPlans()}
            />
          ) : (
          <>
          {/* Toolbar: Search + View Toggle — una sola fila también en móvil
              (buscador a la izquierda, selector a la derecha, sin "Vista:") */}
          {services.length > 0 && (
            <div className="flex items-center gap-2 sm:gap-3 mb-5">
              <div className="relative flex-1 min-w-0">
                <svg className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: 'var(--ed-muted)' }} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <circle cx="11" cy="11" r="8" />
                  <path d="M21 21l-4.35-4.35" />
                </svg>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar servicios..."
                  className="ed-search"
                  aria-label="Buscar servicios"
                />
                {searchQuery && (
                  <button
                    onClick={() => setSearchQuery('')}
                    className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 flex items-center justify-center rounded-md transition-colors"
                    style={{ color: 'var(--ed-muted)' }}
                    aria-label="Limpiar búsqueda"
                  >
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
                      <path d="M18 6L6 18M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <span className="hidden sm:inline text-xs font-semibold" style={{ color: 'var(--ed-muted)' }}>Vista:</span>
                <div className="flex items-center rounded-xl p-1" style={{ border: '1px solid var(--ed-hairline)', background: 'var(--ed-surface)' }}>
                  <button
                    onClick={() => {
                      setViewMode('grid');
                      try { localStorage.setItem('services-view-mode', 'grid'); } catch { /* noop */ }
                    }}
                    className="flex items-center justify-center w-9 h-8 rounded-lg text-xs font-semibold transition-all"
                    style={{
                      background: viewMode === 'grid' ? 'var(--ed-ink)' : 'transparent',
                      color: viewMode === 'grid' ? 'var(--ed-paper)' : 'var(--ed-muted)',
                    }}
                    title="Vista cuadrícula"
                    aria-pressed={viewMode === 'grid'}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <rect x="3" y="3" width="7" height="7" rx="1.5" />
                      <rect x="14" y="3" width="7" height="7" rx="1.5" />
                      <rect x="3" y="14" width="7" height="7" rx="1.5" />
                      <rect x="14" y="14" width="7" height="7" rx="1.5" />
                    </svg>
                  </button>
                  <button
                    onClick={() => {
                      setViewMode('list');
                      try { localStorage.setItem('services-view-mode', 'list'); } catch { /* noop */ }
                    }}
                    className="flex items-center justify-center w-9 h-8 rounded-lg text-xs font-semibold transition-all"
                    style={{
                      background: viewMode === 'list' ? 'var(--ed-ink)' : 'transparent',
                      color: viewMode === 'list' ? 'var(--ed-paper)' : 'var(--ed-muted)',
                    }}
                    title="Vista lista"
                    aria-pressed={viewMode === 'list'}
                  >
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Floating actions — appear once the header/toolbar scroll out of view */}
          <FloatingActionButtons
            onAdd={canEdit ? openNew : undefined}
            onSearch={() => setSearchOpen(true)}
            showSearch={services.length > 0}
            addLabel="Agregar nuevo servicio"
            searchLabel="Buscar servicio"
          />

          {loading ? (
            <div className="flex items-center justify-center py-20">
              <LoadingSpinner />
            </div>
          ) : services.length === 0 ? (
            <div className="ed-empty" style={{ borderRadius: '1.5rem', border: '1.5px dashed var(--ed-hairline)', padding: '3.5rem 1.5rem' }}>
              <div
                className="w-20 h-20 rounded-3xl flex items-center justify-center"
                style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline-soft)', color: 'var(--ed-muted)' }}
              >
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0 2-2h-2" />
                  <rect x="9" y="5" width="6" height="3" rx="1" />
                </svg>
              </div>
              <p className="ed-display text-xl" style={{ color: 'var(--ed-ink)' }}>Sin servicios</p>
              <p className="text-sm max-w-sm leading-relaxed" style={{ color: 'var(--ed-muted)' }}>Agregá tu primer servicio para empezar a recibir turnos y organizar tu agenda.</p>
              {canEdit && (
                <button onClick={openNew} className="ed-cta mt-2">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                  </svg>
                  Agregar servicio
                </button>
              )}
            </div>
          ) : filteredServices.length === 0 ? (
            <div className="ed-empty" style={{ borderRadius: '1rem', border: '1px solid var(--ed-hairline)' }}>
              <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ color: 'var(--ed-muted)' }}>
                <circle cx="11" cy="11" r="8" />
                <path d="M21 21l-4.35-4.35" />
              </svg>
              <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink-soft)' }}>Sin resultados para "{searchQuery}"</p>
              <p className="text-xs" style={{ color: 'var(--ed-muted)' }}>Probá con otro término de búsqueda</p>
            </div>
          ) : viewMode === 'grid' ? (
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {filteredServices.map((service) => (
                <GridCard key={service.id} service={service} />
              ))}
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {filteredServices.map((service) => (
                <ListRow key={service.id} service={service} />
              ))}
            </div>
          )}

          </>
          )}
        </div>

        {/* Form Modal */}
        {showForm && (
          <Modal
            backdropClassName="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
            onBackdropClick={() => { setShowForm(false); resetForm(); }}
            panelClassName="fixed inset-x-4 top-1/2 -translate-y-1/2 z-[60] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-lg"
          >
            <div className="ed-modal-panel ed-scroll-slim rounded-3xl overflow-hidden max-h-[85vh] sm:max-h-none overflow-y-auto">
              {/* Form header */}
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
                      {editingId ? (
                        <path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7" />
                      ) : (
                        <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                      )}
                    </svg>
                  </div>
                  <h3 className="text-base font-semibold ed-display" style={{ color: 'var(--ed-ink)' }}>
                    {editingId ? 'Editar servicio' : 'Nuevo servicio'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => { setShowForm(false); resetForm(); }}
                  className="w-8 h-8 flex items-center justify-center rounded-xl transition-colors"
                  style={{ color: 'var(--ed-muted)' }}
                  aria-label="Cerrar"
                >
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                    <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
                  </svg>
                </button>
              </div>

              <form onSubmit={handleSubmit} className="p-6 space-y-5">
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Nombre del servicio</label>
                  <input
                    type="text"
                    value={formName}
                    onChange={(e) => setFormName(e.target.value)}
                    required
                    placeholder="Ej: Corte de cabello clásico"
                    className="ed-input"
                  />
                </div>

                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Descripción</label>
                  <input
                    type="text"
                    value={formDescription}
                    onChange={(e) => setFormDescription(e.target.value)}
                    placeholder="Descripción del servicio"
                    className="ed-input"
                  />
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Duración</label>
                    <div className="relative">
                      <input
                        type="text"
                        inputMode="numeric"
                        pattern="[0-9]*"
                        value={formDuration}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/[^0-9]/g, '');
                          setFormDuration(digits === '' ? '' : String(parseInt(digits, 10)));
                        }}
                        placeholder="Ej: 30"
                        aria-label="Duración en minutos"
                        className="ed-input pr-14"
                      />
                      <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold pointer-events-none" style={{ color: 'var(--ed-muted)' }}>min</span>
                    </div>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Precio</label>
                    <div className="relative">
                      <input
                        type="number"
                        value={formPrice}
                        onChange={(e) => setFormPrice(Number(e.target.value))}
                        min={0}
                        className="ed-input pr-12"
                      />
                      <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold pointer-events-none" style={{ color: 'var(--ed-muted)' }}>ARS</span>
                    </div>
                  </div>
                </div>

                {/* Acceso directo a la calculadora (el texto explicativo vive
                    dentro de la propia calculadora, arriba de todo). */}
                <button
                  type="button"
                  onClick={() => { setPriceCalcFromForm(true); setShowPriceCalc(true); }}
                  className="font-semibold underline"
                  style={{ color: 'var(--ed-danger, #e11d48)', background: 'none', border: 'none', cursor: 'pointer', padding: 0, fontSize: 12 }}
                >
                  Abrir calculadora de impuestos
                </button>

                {/* Seña (depósito) por servicio — plan-pagos.md §4.1 */}
                <div>
                  <label className="block text-sm font-semibold mb-2" style={{ color: 'var(--ed-ink-soft)' }}>Seña (depósito)</label>
                  <DropdownSelect
                    value={formDepositMode}
                    onChange={(v) => setFormDepositMode(v as 'none' | 'optional' | 'mandatory')}
                    options={[
                      { value: 'none', label: 'Sin seña' },
                      { value: 'optional', label: 'Opcional' },
                      { value: 'mandatory', label: 'Obligatoria' },
                    ]}
                    ariaLabel="Tipo de seña"
                    triggerClassName="ed-input flex items-center justify-between gap-2 text-left"
                  />

                  {formDepositMode !== 'none' && (
                    <div className="mt-3 space-y-3">
                      <div>
                        <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--ed-muted)' }}>
                          Porcentaje de la seña
                        </label>
                        <div className="relative" style={{ maxWidth: 200 }}>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={formDepositPercent}
                            onChange={(e) => {
                              // Solo dígitos y UN separador decimal (coma o punto).
                              // El regex anterior descartaba caracteres uno a uno y podía
                              // dejar el estado vacío (ej: "1," → se limpiaba todo), lo que
                              // hacía que "1" a veces disparara el error de validación.
                              const raw = e.target.value.replace(',', '.');
                              let v = raw.replace(/[^0-9.]/g, '');
                              const firstDot = v.indexOf('.');
                              if (firstDot !== -1) {
                                v = v.slice(0, firstDot + 1) + v.slice(firstDot + 1).replace(/\./g, '');
                              }
                              setFormDepositPercent(v);
                            }}
                            placeholder="Ej: 30"
                            aria-label="Porcentaje de seña"
                            className="ed-input pr-10"
                          />
                          <span className="absolute right-4 top-1/2 -translate-y-1/2 text-xs font-semibold pointer-events-none" style={{ color: 'var(--ed-muted)' }}>%</span>
                        </div>
                        {(() => {
                          const pct = Number(formDepositPercent);
                          if (!Number.isFinite(pct) || pct <= 0 || formPrice <= 0) return null;
                          const base = Math.round(formPrice * pct) / 100;
                          return (
                            <div className="mt-2 space-y-1">
                              <p className="text-xs" style={{ color: 'var(--ed-ink-soft)' }}>
                                El cliente paga una seña de{' '}
                                <strong className="font-mono">${base.toLocaleString('es-AR')}</strong>
                                {formDepositMode === 'mandatory' ? ' (obligatoria para reservar).' : '.'}
                              </p>
                            </div>
                          );
                        })()}
                      </div>
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-end gap-3 pt-2">
                  <button type="button" onClick={() => { setShowForm(false); resetForm(); }} className="ed-btn">
                    Cancelar
                  </button>
                  <button type="submit" className="ed-cta">
                    {editingId ? 'Guardar cambios' : 'Crear servicio'}
                  </button>
                </div>
              </form>
            </div>
          </Modal>
        )}

        {/* Floating search bar — only the input floats; the real list
            behind it filters live (same query as the toolbar input). */}
        <FloatingSearchBar
          open={searchOpen}
          query={searchQuery}
          onQueryChange={setSearchQuery}
          onClose={() => setSearchOpen(false)}
          placeholder="Buscar servicios..."
          ariaLabel="Buscar servicio (flotante)"
        />

        {(saveError || deleteError) && (
          <ErrorModal
            message={saveError || deleteError || ''}
            onClose={() => { setSaveError(null); setDeleteError(null); }}
          />
        )}

        {/* Delete confirmation modal */}
        {deleteConfirmId && (
          <ConfirmDialog
            title="¿Eliminar servicio?"
            message="Este servicio dejará de estar disponible para nuevos turnos. Los clientes que ya tengan turnos agendados con este servicio los conservarán con el mismo nombre y precio."
            confirmLabel="Eliminar"
            onConfirm={confirmDelete}
            onCancel={() => setDeleteConfirmId(null)}
          />
        )}

        {/* Ayuda: qué hace cada campo y control de la página */}
        {helpOpen && (
          <HelpModal title="Cómo funcionan los servicios" onClose={() => setHelpOpen(false)} wide>
            <ul className="space-y-3">
              <HelpItem term="Nombre">
                Cómo se llama el servicio cuando tus clientes lo reservan
                online (por ejemplo, «Corte de cabello clásico»).
              </HelpItem>
              <HelpItem term="Descripción">
                Detalle opcional que se muestra en la tarjeta del servicio.
              </HelpItem>
              <HelpItem term="Duración">
                Cuántos minutos dura la atención. Es lo que define los
                bloques de tiempo que la agenda ofrece a los clientes.
              </HelpItem>
              <HelpItem term="Precio">
                Lo que se cobra por el servicio, en pesos. Es el precio real
                que paga el cliente: usá la calculadora de precios (el aviso
                rojo de esta pantalla) para incluir impuestos y comisiones
                dentro del precio y llevá tus cuentas al día.
              </HelpItem>
              <HelpItem term="Interruptor">
                Activa o desactiva el servicio. Si está desactivado no se
                ofrece para nuevos turnos, pero los turnos ya agendados se
                conservan.
              </HelpItem>
              <HelpItem term="Editar / Eliminar">
                Editar cambia los datos del servicio. Eliminar lo saca del
                catálogo para nuevos turnos; los turnos existentes conservan
                el nombre y precio con los que fueron agendados.
              </HelpItem>
              <HelpItem term="Buscar y vista">
                El buscador filtra por nombre o descripción, y los botones de
                la derecha cambian entre vista cuadrícula y lista.
              </HelpItem>
              <HelpItem term="Empleados">
                Los empleados ven los servicios en modo solo lectura: solo el
                propietario o un administrador pueden crear, editar o
                eliminar.
              </HelpItem>
            </ul>
            <HelpShot
              src="servicios-formulario.jpg"
              alt="Formulario de nuevo servicio con campos de nombre, descripción, duración y precio"
              caption="Así se carga un servicio: nombre, descripción opcional, duración en minutos y precio."
            />
          </HelpModal>
        )}

        {/* Calculadora de precios (modelo v6 "precio real"). Desde el
            formulario de servicio, "Usar este precio" completa el campo
            Precio; desde el header de la pestaña se abre suelta. */}
        <PriceCalculator
          open={showPriceCalc}
          onClose={() => { setShowPriceCalc(false); setPriceCalcFromForm(false); }}
          initialPrice={priceCalcFromForm ? formPrice : undefined}
          businessId={businessId ?? undefined}
          onUsePrice={
            priceCalcFromForm
              ? (price) => {
                  setFormPrice(price);
                  setShowPriceCalc(false);
                  setPriceCalcFromForm(false);
                }
              : undefined
          }
        />
      </div>
    </DashboardLayout>
  );
}
