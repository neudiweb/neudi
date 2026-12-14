import * as React from 'react';
import type { AgendaAppointment } from '@/hooks/useAgendaData';
import { getTodayInTimezone } from '@/utils/dateTime';
import {
  DayWeekSelector,
  FilterBar,
  type PageCtx,
} from './shared';
import {
  VerticalWeekGrid,
  useIsMobile,
} from './weeklyGrid';

/* Vista "HOY": la grilla vertical de un solo día. En desktop es la grilla
   completa; en mobile, la compacta (la que antes era el Semanal-Vertical
   de un día). */

interface VariantHoyProps {
  ctx: PageCtx;
}

export function VariantHoy({ ctx }: VariantHoyProps) {
  const {
    selectedDate,
    setSelectedDate,
    todayStr,
    loading,
    appointmentsByDate,
    calendarCountByDate,
    calendarPendingCountByDate,
    filterStatus,
    onFilterStatusChange,
    searchQuery,
    onSearchQueryChange,
    showPast,
    onTogglePast,
    selectedAppointment,
    onOpenAppointment,
    weekDays,
    bizTimezone,
  } = ctx;

  // En mobile usa la grilla vertical compacta (la misma del Semanal-Vertical
  // de antes); en desktop, la grilla completa de un día.
  const isMobile = useIsMobile(768);

  const localToday = React.useMemo(() => getTodayInTimezone(bizTimezone), [bizTimezone]);

  // Mismos filtros que la Semanal, pero solo para el día seleccionado.
  const filteredByDate = React.useMemo(() => {
    const apts = appointmentsByDate[selectedDate] || [];
    const result: Record<string, AgendaAppointment[]> = {};
    result[selectedDate] = apts
      .filter((apt) => {
        if (!showPast && selectedDate < localToday) return false;
        if (selectedDate === localToday && !showPast) {
          const now = new Date();
          const aptEnd = new Date(`${selectedDate}T${apt.endTime}:00`);
          if (aptEnd < now) return false;
        }
        if (filterStatus !== 'all' && apt.status !== filterStatus) return false;
        if (searchQuery) {
          const q = searchQuery.toLowerCase();
          const match =
            apt.clientName.toLowerCase().includes(q) ||
            apt.serviceNames.toLowerCase().includes(q);
          if (!match) return false;
        }
        return true;
      })
      .sort((a, b) => a.time.localeCompare(b.time));
    return result;
  }, [selectedDate, appointmentsByDate, filterStatus, searchQuery, showPast, localToday]);

  return (
    <section id="variant-panel-hoy" role="tabpanel" aria-label="HOY" className="ap-fade-in flex flex-col gap-4">
      {/* Mismo nav de día/semana que las demás vistas, cada una se maneja igual */}
      <div className="ap-d-nav">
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

      {/* Filters */}
      <FilterBar
        searchQuery={searchQuery}
        onSearchQueryChange={onSearchQueryChange}
        filterStatus={filterStatus}
        onFilterStatusChange={onFilterStatusChange}
        showPast={showPast}
        onTogglePast={onTogglePast}
      />

      {/* Grilla vertical de UN día, como el mobile de la Semanal */}
      {loading ? (
        <div className="ap-week-skeleton" aria-hidden="true">
          <div className="ap-week-skeleton-head">
            <div style={{ padding: '14px 8px' }}>
              <div className="ap-skeleton" style={{ width: 34, height: 14, borderRadius: 6 }} />
            </div>
            <div className="ap-week-skeleton-cell" style={{ display: 'flex', justifyContent: 'center' }}>
              <div className="ap-skeleton" style={{ width: 44, height: 18, borderRadius: 8 }} />
            </div>
          </div>
          <div className="ap-week-skeleton-hour">
            <div className="ap-week-skeleton-cell" style={{ paddingTop: 10 }}>
              <div className="ap-skeleton" style={{ width: 30, height: 11, borderRadius: 5, marginLeft: 'auto' }} />
            </div>
            <div className="ap-week-skeleton-cell">
              <div className="ap-skeleton" style={{ width: '100%', height: 40, borderRadius: 8 }} />
            </div>
          </div>
          <div className="ap-week-skeleton-hour" style={{ borderBottom: 'none' }}>
            <div className="ap-week-skeleton-cell" style={{ paddingTop: 10 }}>
              <div className="ap-skeleton" style={{ width: 30, height: 11, borderRadius: 5, marginLeft: 'auto' }} />
            </div>
            <div className="ap-week-skeleton-cell">
              <div className="ap-skeleton" style={{ width: '100%', height: 40, borderRadius: 8 }} />
            </div>
          </div>
        </div>
      ) : (
        <VerticalWeekGrid
          dates={[selectedDate]}
          filteredByDate={filteredByDate}
          calendarCountByDate={calendarCountByDate}
          selectedDate={selectedDate}
          todayStr={todayStr}
          onDateSelect={setSelectedDate}
          selectedAppointmentId={selectedAppointment?.id ?? null}
          onOpenAppointment={onOpenAppointment}
          bizTimezone={bizTimezone}
          isMobile={isMobile}
          currentUserId={ctx.currentUserId}
        />
      )}
    </section>
  );
}
