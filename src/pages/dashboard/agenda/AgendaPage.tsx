import * as React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '@/contexts/AuthContext';
import { useAccess } from '@/hooks/useAccess';
import { NoAccess } from '@/components/common/NoAccess';
import { useBusiness } from '@/hooks/useBusiness';
import { supabase } from '@/lib/supabase';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { ErrorModal } from '@/components/ErrorModal';
import { Toast } from '@/components/ui/Toast';
import { useAgendaData } from '@/hooks/useAgendaData';
import { updateAppointmentStatusLower } from '@/services/appointmentService';
import type { AppointmentStatusLower, SelectedAppointment } from '@/types/index';
import type { AgendaAppointment } from '@/hooks/useAgendaData';
import {
  getTodayInTimezone,
  getTomorrowInTimezone,
  getLocalDateInTimezone,
  formatTimeInTimezone,
  BUSINESS_TIMEZONE,
  addDaysToDate,
} from '@/utils/dateTime';
import { mapDbStatus } from '@/utils/status';
import { AppointmentModal } from './AppointmentModal';
import { FloatingActionBar } from './FloatingActionBar';
import { RescheduleModal } from '@/components/dashboard/RescheduleModal';
import { AddAppointmentModal, type AppointmentPrefill } from '@/components/dashboard/AddAppointmentModal';
import { HelpButton, HelpModal, HelpItem, HelpShot } from '@/components/common/HelpHint';
import {
  VariantToggle,
  DayWeekSelector,
  getWeekDays,
  type Variant,
  type PageCtx,
} from './shared';
import { VariantB } from './variantB';
import { VariantC } from './variantC';
import { VariantD } from './variantD';
import { VariantHoy } from './variantHoy';
import { HolidaysStrip } from './HolidaysStrip';
import '@/agenda.css';

const VARIANT_STORAGE_KEY = 'agenda-variant';
const LEGACY_VARIANT_STORAGE_KEY = 'agenda-prueba-variant';

const VALID_VARIANTS = ['hoy', 'd', 'b', 'c'] as const;

function getStoredVariant(): Variant {
  try {
    const stored = localStorage.getItem(VARIANT_STORAGE_KEY);
    if ((VALID_VARIANTS as readonly string[]).includes(stored ?? '')) return stored as Variant;
    // One-time migration from the legacy key (first read of the new key).
    // Timeline ('a') quedó oculta: cualquier valor legacy cae en HOY.
    const legacy = localStorage.getItem(LEGACY_VARIANT_STORAGE_KEY);
    if (legacy === 'a' || legacy === 'b' || legacy === 'c' || legacy === 'd') {
      const mapped: Variant = legacy === 'a' ? 'hoy' : legacy;
      localStorage.setItem(VARIANT_STORAGE_KEY, mapped);
      localStorage.removeItem(LEGACY_VARIANT_STORAGE_KEY);
      return mapped;
    }
  } catch {
    /* localStorage unavailable */
  }
  return 'hoy';
}

export function AgendaPage() {
  const { businessSlug, user } = useAuth();
  const access = useAccess();
  /** 'read' en agenda → se puede ver pero no crear, reprogramar ni cambiar estados. */
  const canManage = access.canEdit('agenda');
  const { business, businessId, timezone: bizTimezone } = useBusiness(businessSlug);

  const [variant, setVariantState] = React.useState<Variant>(() => {
    const v = getStoredVariant();
    // En mobile solo viven HOY / Calendario / Semanal (Timeline y Tablero
    // quedan ocultas). Si quedó guardada una vista no disponible, caemos
    // en HOY para no dejar al usuario trabado en una vista que no puede
    // cambiar.
    if (v === 'c' && window.matchMedia('(max-width: 639px)').matches) return 'hoy';
    return v;
  });
  const [selectedDate, setSelectedDate] = React.useState(() =>
    getTodayInTimezone(BUSINESS_TIMEZONE)
  );
  const [filterStatus, setFilterStatus] = React.useState('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [selectedAppointment, setSelectedAppointment] = React.useState<SelectedAppointment | null>(null);
  const [showAddModal, setShowAddModal] = React.useState(false);
  // Precarga del alta ("duplicar para la semana próxima"): null = alta normal.
  const [addPrefill, setAddPrefill] = React.useState<AppointmentPrefill | null>(null);
  const [addDateOverride, setAddDateOverride] = React.useState<string | null>(null);
  const [addSlotError, setAddSlotError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [showSuccess, setShowSuccess] = React.useState(false);
  const [successTitle, setSuccessTitle] = React.useState('Turno creado con éxito');
  const [showRescheduleModal, setShowRescheduleModal] = React.useState(false);
  const [showPast, setShowPast] = React.useState(true);
  const [helpOpen, setHelpOpen] = React.useState(false);

  const setVariant = React.useCallback((v: Variant) => {
    setVariantState(v);
    try {
      localStorage.setItem(VARIANT_STORAGE_KEY, v);
    } catch {
      /* localStorage unavailable */
    }
  }, []);

  const {
    appointmentsByDate,
    calendarCountByDate,
    calendarPendingCountByDate,
    totalPendingCount,
    todayCount,
    weekCount,
    loading: hookLoading,
    refetch: refetchAgenda,
  } = useAgendaData(businessId, bizTimezone, selectedDate, null);

  const loading = !businessId || hookLoading;

  // Real-time subscription for appointment changes
  React.useEffect(() => {
    if (!businessId) return;

    const channel = supabase
      .channel('appointments-changes-prueba')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'appointments',
          filter: `business_id=eq.${businessId}`,
        },
        () => refetchAgenda()
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [businessId, refetchAgenda]);

  const todayStr = getTodayInTimezone(bizTimezone);
  const tomorrowStr = getTomorrowInTimezone(bizTimezone);

  const navigateDate = (dir: number) => {
    setSelectedDate(addDaysToDate(selectedDate, dir, bizTimezone));
  };

  const goToday = () => {
    setSelectedDate(getTodayInTimezone(bizTimezone));
  };

  const weekDays = React.useMemo(() => getWeekDays(selectedDate), [selectedDate]);

  const dayAppointments = React.useMemo(() => {
    const localToday = getTodayInTimezone(bizTimezone);
    const apts = (appointmentsByDate[selectedDate] || []).filter((apt) => {
      // Hide past dates unless showPast is true
      if (!showPast && selectedDate < localToday) return false;
      // Same-day: hide appointments whose end time has already passed
      if (selectedDate === localToday && !showPast) {
        const now = new Date();
        const aptEnd = new Date(`${selectedDate}T${apt.endTime}:00`);
        if (aptEnd < now) return false;
      }
      if (filterStatus !== 'all' && apt.status !== filterStatus) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return (
          apt.clientName.toLowerCase().includes(q) ||
          apt.serviceNames.toLowerCase().includes(q)
        );
      }
      return true;
    });
    return [...apts].sort((a, b) => a.time.localeCompare(b.time));
  }, [appointmentsByDate, selectedDate, showPast, filterStatus, searchQuery, bizTimezone]);

  const onOpenAppointment = React.useCallback((apt: AgendaAppointment) => {
    setSelectedAppointment({
      ...apt,
      service: apt.serviceNames.split(' + ')[0] || apt.serviceNames,
      services: apt.serviceNames.split(' + '),
    });
  }, []);

  const onClearFilters = React.useCallback(() => {
    setFilterStatus('all');
    setSearchQuery('');
  }, []);

  const openRescheduleModal = (apt: SelectedAppointment | null) => {
    if (!apt || !canManage) return;
    setSelectedAppointment(apt);
    setShowRescheduleModal(true);
  };

  const closeRescheduleModal = () => {
    setShowRescheduleModal(false);
  };

  const handleRescheduleSaved = () => {
    refetchAgenda();
    closeRescheduleModal();
    setSelectedAppointment(null);
  };

  const openAddModal = () => {
    if (!canManage) return;
    setAddPrefill(null);
    setAddDateOverride(null);
    setShowAddModal(true);
  };

  // "Duplicar para la semana próxima": mismo cliente, servicios y horario,
  // pero 7 días después. El turno original queda intacto.
  const openDuplicateModal = (apt: SelectedAppointment) => {
    if (!canManage) return;
    setSelectedAppointment(null);
    setAddPrefill({
      clientName: apt.clientName,
      clientPhone: apt.clientPhone,
      clientEmail: apt.clientEmail,
      serviceIds: apt.serviceIds ?? [],
      notes: apt.notes,
      assignedEmployeeId: apt.assignedEmployeeId ?? null,
      time: apt.time,
    });
    setAddDateOverride(addDaysToDate(apt.date, 7, bizTimezone));
    setShowAddModal(true);
  };

  const closeAddModal = () => {
    setShowAddModal(false);
    setAddPrefill(null);
    setAddDateOverride(null);
  };

  const handleAddSaved = (info: { required: boolean; amount: number | null; appointmentId: string | null }) => {
    refetchAgenda();
    setShowSuccess(true);
    const n = Number(info.amount);
    const monto = Number.isFinite(n) && n > 0 ? ` ($${n.toLocaleString('es-AR')})` : '';
    if (info.required) {
      setSuccessTitle(`Turno creado — el cliente debe pagar la seña${monto}. Enviá el link desde el turno.`);
    } else if (n > 0) {
      setSuccessTitle(`Turno creado — seña opcional ${monto} lista para cobrar desde el turno.`);
    } else {
      setSuccessTitle('Turno creado con éxito');
    }
    // El modal de alta se cierra y en su lugar queda abierto el detalle del
    // turno recién creado, para poder cobrar la seña o confirmarlo al instante.
    setShowAddModal(false);
    if (info.appointmentId) void openCreatedAppointment(info.appointmentId);
    setTimeout(() => setShowSuccess(false), 3500);
  };

  // Abre el detalle (AppointmentModal) de un turno recién creado: trae la
  // fila con sus servicios y la mapea a la forma que espera el modal.
  const openCreatedAppointment = async (id: string) => {
    try {
      const { data, error } = await supabase
        .from('appointments')
        .select(
          `id, customer_name, customer_phone, customer_email, start_at, end_at, status,
           deposit_amount, deposit_channel, payment_status, hold_expires_at, created_at, updated_at,
           assigned_employee_id, notes,
           appointment_services:appointment_services(service_id, service_name, price, duration_minutes)`
        )
        .eq('id', id)
        .single();
      if (error || !data) return;
      const apt = data as any;
      const serviceNames: string[] = [];
      let totalDuration = 0;
      let totalPrice = 0;
      for (const aps of apt.appointment_services || []) {
        const svcName = aps.service_name || 'Servicio eliminado';
        serviceNames.push(svcName);
        totalDuration += aps.duration_minutes || 0;
        totalPrice += Number(aps.price) || 0;
      }
      const names = serviceNames.length > 0 ? serviceNames.join(' + ') : 'Servicio eliminado';
      setSelectedAppointment({
        id: apt.id,
        clientName: apt.customer_name,
        clientPhone: apt.customer_phone,
        clientEmail: apt.customer_email ?? undefined,
        service: names,
        services: serviceNames,
        serviceNames: names,
        date: getLocalDateInTimezone(apt.start_at, bizTimezone),
        time: formatTimeInTimezone(apt.start_at, bizTimezone),
        endTime: formatTimeInTimezone(apt.end_at, bizTimezone),
        totalDuration,
        totalPrice,
        status: mapDbStatus(apt.status),
        requiresDeposit: apt.status === 'REQUIRES_DEPOSIT' || apt.status === 'DEPOSIT_EXPIRED',
        depositAmount: apt.deposit_amount != null ? Number(apt.deposit_amount) : null,
        depositChannel: apt.deposit_channel ?? null,
        paymentStatus: apt.payment_status ?? 'none',
        holdExpiresAt: apt.hold_expires_at ?? null,
        assignedEmployeeId: apt.assigned_employee_id ?? null,
        notes: apt.notes ?? undefined,
        serviceIds: (apt.appointment_services || []).map((a: any) => a.service_id).filter(Boolean),
        createdAt: apt.created_at,
        updatedAt: apt.updated_at,
      });
    } catch (e) {
      console.error('Error opening created appointment:', e);
    }
  };

  // Deep-link desde Economía (cierre de caja): /dashboard/agenda?appointment=<id>
  // abre directo el turno para poder registrarle el pago. Una sola vez por
  // carga y se limpia el parámetro para que no reaparezca al cerrar el modal.
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkHandledRef = React.useRef(false);
  React.useEffect(() => {
    const id = searchParams.get('appointment');
    if (!id || deepLinkHandledRef.current) return;
    deepLinkHandledRef.current = true;
    void openCreatedAppointment(id).finally(() => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('appointment');
          return next;
        },
        { replace: true },
      );
    });
    // openCreatedAppointment se redefine en cada render; el ref evita reabrir.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, bizTimezone]);

  const updateStatus = async (id: string, status: AppointmentStatusLower) => {
    if (!canManage) return;
    try {
      const { success, error } = await updateAppointmentStatusLower(id, status);
      if (!success) {
        console.error('Error updating appointment:', error);
        setActionError(error || 'No se pudo actualizar el turno. Intentá de nuevo.');
        return;
      }
      refetchAgenda();
      setSelectedAppointment(null);
    } catch (e) {
      console.error('Error updating appointment:', e);
      setActionError('No se pudo actualizar el turno. Intentá de nuevo.');
    }
  };

  const ctx: PageCtx = {
    businessSlug,
    bizTimezone,
    selectedDate,
    setSelectedDate,
    navigateDate,
    goToday,
    todayStr,
    tomorrowStr,
    loading,
    appointmentsByDate,
    calendarCountByDate,
    calendarPendingCountByDate,
    todayCount,
    weekCount,
    totalPendingCount,
    filterStatus,
    onFilterStatusChange: setFilterStatus,
    searchQuery,
    onSearchQueryChange: setSearchQuery,
    showPast,
    onTogglePast: () => setShowPast((v) => !v),
    selectedAppointment,
    onOpenAppointment,
    onClearFilters,
    weekDays,
    currentUserId: user?.id ?? null,
  };

  if (!access.canSee('agenda')) {
    return <NoAccess sectionLabel="de la Agenda" currentTab="agenda" />;
  }

  return (
    <DashboardLayout currentTab="agenda">
      <div className="ap-shell" role="main" aria-label="Agenda">
        <div className="px-4 sm:px-6 lg:px-8 pt-5 sm:pt-7 pb-8">
          {/* Page header: Agenda left, holidays right, controls right */}
          <div className="ap-pageheader">
            <div className="ap-pageheader-top">
              <div className="flex items-center gap-2">
                <h1
                  className="ap-display"
                  style={{ fontSize: 'clamp(1.75rem, 3.5vw, 2.35rem)', color: 'var(--ap-ink)' }}
                >
                  Agenda
                </h1>
                <HelpButton label="Cómo usar la agenda" onClick={() => setHelpOpen(true)} />
              </div>
              <HolidaysStrip />
            </div>

            <div className="ap-pageheader-controls">
              {/* Day / week selector (hidden in variantD / HOY: they keep their own internal nav) */}
              {variant !== 'd' && variant !== 'hoy' && (
                <div className="ap-pageheader-left">
                  <DayWeekSelector
                    selectedDate={selectedDate}
                    setSelectedDate={setSelectedDate}
                    todayStr={todayStr}
                    weekDays={weekDays}
                    countsByDate={calendarCountByDate}
                    pendingByDate={calendarPendingCountByDate}
                    bizTimezone={bizTimezone}
                  />
                </div>
              )}

              <div className="ap-pageheader-right">
                <VariantToggle variant={variant} onChange={setVariant} />
                {canManage && (
                  <button
                    onClick={openAddModal}
                    className="ap-cta"
                    style={{ justifyContent: 'center' }}
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                      <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                    </svg>
                    Agregar turno
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Modo solo lectura (agenda en 'read'): se ve todo igual, pero
              nadie puede crear, reprogramar ni cambiar estados. */}
          {!canManage && (
            <div
              className="flex items-center gap-2.5 rounded-2xl px-4 py-3 mt-4 text-sm"
              style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              Estás en modo solo lectura: solo el propietario o un administrador pueden crear o modificar turnos.
            </div>
          )}

          {/* Quick actions: appears once the header scrolls out of view */}
          <FloatingActionBar
            selectedDate={selectedDate}
            todayStr={todayStr}
            bizTimezone={bizTimezone}
            onSelectedDateChange={setSelectedDate}
            showPast={showPast}
            onTogglePast={() => setShowPast((v) => !v)}
            canAdd={canManage}
            onAddAppointment={openAddModal}
          />

          {/* Variant content — extra bottom room so the floating bar
              never covers the last rows when it slides in */}
          <div className="ap-agenda-content" style={{ marginTop: 22 }}>
            {variant === 'b' && <VariantB ctx={ctx} dayAppointments={dayAppointments} />}
            {variant === 'c' && <VariantC ctx={ctx} dayAppointments={dayAppointments} />}
            {variant === 'd' && <VariantD ctx={ctx} />}
            {variant === 'hoy' && <VariantHoy ctx={ctx} />}
          </div>
        </div>
      </div>

      {/* Appointment detail modal */}
      {selectedAppointment && (
        <AppointmentModal
          appointment={selectedAppointment}
          bizTimezone={bizTimezone}
          businessId={businessId}
          businessName={business?.name ?? null}
          mpEnabled={business?.mp_enabled ?? false}
          transferDiscountEnabled={business?.deposit_transfer_discount_enabled ?? false}
          transferDiscountPercent={business?.deposit_transfer_discount_percent ?? null}
          onClose={() => setSelectedAppointment(null)}
          onReschedule={openRescheduleModal}
          onUpdateStatus={updateStatus}
          onRefetch={refetchAgenda}
          onClientEdited={openCreatedAppointment}
          onDuplicate={openDuplicateModal}
        />
      )}

      {/* Reschedule modal */}
      {showRescheduleModal && selectedAppointment && (
        <RescheduleModal
          appointment={selectedAppointment}
          initialDate={selectedDate}
          initialTime={selectedAppointment.time}
          businessSlug={businessSlug}
          bizTimezone={bizTimezone}
          onClose={closeRescheduleModal}
          onSaved={handleRescheduleSaved}
          onError={setActionError}
        />
      )}

      {/* Add appointment modal */}
      {showAddModal && (
        <AddAppointmentModal
          initialDate={addDateOverride || selectedDate || todayStr}
          businessSlug={businessSlug}
          businessId={businessId}
          bizTimezone={bizTimezone}
          onClose={closeAddModal}
          onSaved={handleAddSaved}
          onError={setAddSlotError}
          prefill={addPrefill}
        />
      )}

      {/* Success toast */}
      {showSuccess && (
        <Toast variant="success" position="center" title={successTitle} />
      )}

      {/* Error modal */}
      {(actionError || addSlotError) && (
        <ErrorModal
          message={addSlotError || actionError || 'Este horario ya está reservado. Elegí otro horario e intentá de nuevo.'}
          onClose={() => {
            setActionError(null);
            setAddSlotError(null);
          }}
        />
      )}

      {/* Ayuda: qué hace cada vista y control de la agenda */}
      {helpOpen && (
        <HelpModal title="Cómo usar la agenda" onClose={() => setHelpOpen(false)} wide>
          <ul className="space-y-3">
            <HelpItem term="Vistas">
              Timeline muestra el día en forma de lista; Calendario, el mes
              con la cantidad de turnos por día; Tablero (solo escritorio),
              los turnos en columnas por estado; Semanal, una grilla con
              toda la semana; y HOY (solo escritorio), el día a ancho
              completo.
            </HelpItem>
            <HelpItem term="Día / semana">
              Las flechas mueven el día seleccionado y tocando una fecha del
              selector o del calendario saltás directo a ese día.
            </HelpItem>
            <HelpItem term="Agregar turno">
              Crea un turno a mano: elegís cliente, servicio, día y horario.
              Sirve para reservas que llegan por WhatsApp o teléfono.
            </HelpItem>
            <HelpItem term="Tocar un turno">
              Abre el detalle con las acciones: confirmar, reprogramar,
              cancelar, marcar como completado o como no asistió, y enviar un
              WhatsApp al cliente.
            </HelpItem>
            <HelpItem term="Filtros y búsqueda">
              Filtrá los turnos por estado, buscá por nombre de cliente o de
              servicio, y ocultá los turnos pasados para enfocarte en los
              próximos.
            </HelpItem>
            <HelpItem term="Quién puede usarla">
              Toda la agenda es para todo el equipo: propietarios,
              administradores y empleados pueden crear y gestionar turnos.
            </HelpItem>
          </ul>
          <HelpShot
            src="agenda-vistas.jpg"
            alt="Encabezado de la agenda con el selector de vistas Timeline, Calendario, Tablero y Semanal, y el botón Agregar turno"
            caption="Acá se elige la vista (Timeline, Calendario, Tablero o Semanal) y desde «Agregar turno» se crean reservas manuales."
          />
        </HelpModal>
      )}
    </DashboardLayout>
  );
}
