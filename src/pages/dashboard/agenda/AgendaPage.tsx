import * as React from 'react';
import { useAuth } from '@/contexts/AuthContext';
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
  BUSINESS_TIMEZONE,
  addDaysToDate,
} from '@/utils/dateTime';
import { AppointmentDrawer } from './AppointmentDrawer';
import { RescheduleModal } from '@/components/dashboard/RescheduleModal';
import { AddAppointmentModal } from '@/components/dashboard/AddAppointmentModal';
import {
  VariantToggle,
  getWeekDays,
  type Variant,
  type PageCtx,
} from './shared';
import { VariantA } from './variantA';
import { VariantB } from './variantB';
import { VariantC } from './variantC';
import { VariantD } from './variantD';
import { HolidaysStrip } from './HolidaysStrip';
import '@/agenda.css';

const VARIANT_STORAGE_KEY = 'agenda-variant';
const LEGACY_VARIANT_STORAGE_KEY = 'agenda-prueba-variant';

function getStoredVariant(): Variant {
  try {
    const stored = localStorage.getItem(VARIANT_STORAGE_KEY);
    if (stored === 'a' || stored === 'b' || stored === 'c' || stored === 'd') return stored;
    // One-time migration from the legacy key (first read of the new key)
    const legacy = localStorage.getItem(LEGACY_VARIANT_STORAGE_KEY);
    if (legacy === 'a' || legacy === 'b' || legacy === 'c' || legacy === 'd') {
      localStorage.setItem(VARIANT_STORAGE_KEY, legacy);
      localStorage.removeItem(LEGACY_VARIANT_STORAGE_KEY);
      return legacy;
    }
  } catch {
    /* localStorage unavailable */
  }
  return 'a';
}

export function AgendaPage() {
  const { businessSlug } = useAuth();
  const { businessId, timezone: bizTimezone } = useBusiness(businessSlug);

  const [variant, setVariantState] = React.useState<Variant>(getStoredVariant);
  const [selectedDate, setSelectedDate] = React.useState(() =>
    getTodayInTimezone(BUSINESS_TIMEZONE)
  );
  const [filterStatus, setFilterStatus] = React.useState('all');
  const [searchQuery, setSearchQuery] = React.useState('');
  const [selectedAppointment, setSelectedAppointment] = React.useState<SelectedAppointment | null>(null);
  const [showAddModal, setShowAddModal] = React.useState(false);
  const [addSlotError, setAddSlotError] = React.useState<string | null>(null);
  const [actionError, setActionError] = React.useState<string | null>(null);
  const [showSuccess, setShowSuccess] = React.useState(false);
  const [showRescheduleModal, setShowRescheduleModal] = React.useState(false);
  const [showPast, setShowPast] = React.useState(false);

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

  const onDatePickerChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.value) {
      setSelectedDate(e.target.value);
    }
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
    if (!apt) return;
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
    setShowAddModal(true);
  };

  const closeAddModal = () => {
    setShowAddModal(false);
  };

  const handleAddSaved = () => {
    refetchAgenda();
    setShowSuccess(true);
    setTimeout(() => {
      setShowSuccess(false);
      setShowAddModal(false);
    }, 1500);
  };

  const updateStatus = async (id: string, status: AppointmentStatusLower) => {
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
  };

  return (
    <DashboardLayout currentTab="agenda">
      <div className="ap-shell" role="main" aria-label="Agenda">
        <div className="px-4 sm:px-6 lg:px-8 pt-5 sm:pt-7 pb-8">
          {/* Page header */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="ap-kicker">Agenda</p>
              <h1 className="ap-display mt-1.5" style={{ fontSize: 'clamp(1.75rem, 3.5vw, 2.35rem)', color: 'var(--ap-ink)' }}>
                Agenda
              </h1>
            </div>
            <div className="flex flex-col items-center sm:flex-row sm:items-center sm:justify-center gap-2.5">
              <VariantToggle variant={variant} onChange={setVariant} />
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
            </div>
          </div>

          {/* Date navigation */}
          <div className="flex items-center gap-2 mt-5 flex-wrap">
            <button
              onClick={() => navigateDate(-1)}
              className="ap-navbtn"
              aria-label="Día anterior"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <input
              type="date"
              value={selectedDate}
              onChange={onDatePickerChange}
              className="ap-dateinput"
              style={{ flex: '1 1 auto', minWidth: 150, maxWidth: 260 }}
              aria-label="Seleccionar fecha"
            />
            <button
              onClick={() => navigateDate(1)}
              className="ap-navbtn"
              aria-label="Día siguiente"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            {selectedDate !== todayStr && (
              <button onClick={goToday} className="ap-today-btn">
                Hoy
              </button>
            )}
          </div>

          {/* Upcoming holidays strip */}
          <div style={{ marginTop: 16 }}>
            <HolidaysStrip />
          </div>

          {/* Variant content */}
          <div style={{ marginTop: 22 }}>
            {variant === 'a' && <VariantA ctx={ctx} dayAppointments={dayAppointments} />}
            {variant === 'b' && <VariantB ctx={ctx} dayAppointments={dayAppointments} />}
            {variant === 'c' && <VariantC ctx={ctx} dayAppointments={dayAppointments} />}
            {variant === 'd' && <VariantD ctx={ctx} />}
          </div>
        </div>
      </div>

      {/* Appointment detail drawer */}
      {selectedAppointment && (
        <AppointmentDrawer
          appointment={selectedAppointment}
          bizTimezone={bizTimezone}
          onClose={() => setSelectedAppointment(null)}
          onReschedule={openRescheduleModal}
          onUpdateStatus={updateStatus}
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
          initialDate={selectedDate || todayStr}
          businessSlug={businessSlug}
          businessId={businessId}
          bizTimezone={bizTimezone}
          onClose={closeAddModal}
          onSaved={handleAddSaved}
          onError={setAddSlotError}
        />
      )}

      {/* Success toast */}
      {showSuccess && (
        <Toast variant="success" position="center" title="Turno creado con éxito" />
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
    </DashboardLayout>
  );
}
