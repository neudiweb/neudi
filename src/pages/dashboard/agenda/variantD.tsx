import * as React from 'react';
import type { AgendaAppointment } from '@/hooks/useAgendaData';
import { getTodayInTimezone } from '@/utils/dateTime';
import {
  FilterBar,
  type PageCtx,
} from './shared';
import {
  useIsMobile,
  VerticalWeekGrid,
  HorizontalWeekGrid,
} from './weeklyGrid';

interface VariantDProps {
  ctx: PageCtx;
  /** Sub-vista elegida en el header (el toggle Vertical/Horizontal vive ahí). */
  subView: 'vertical' | 'horizontal';
}

export function VariantD({ ctx, subView }: VariantDProps) {
  const {
    selectedDate,
    setSelectedDate,
    todayStr,
    loading,
    appointmentsByDate,
    calendarCountByDate,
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

  const isMobile = useIsMobile(768);

  const localToday = React.useMemo(() => getTodayInTimezone(bizTimezone), [bizTimezone]);

  // Filter appointments (same rules as the original semanal view)
  const filteredByDate = React.useMemo(() => {
    const result: Record<string, AgendaAppointment[]> = {};
    for (const date of weekDays) {
      const apts = appointmentsByDate[date] || [];
      result[date] = apts
        .filter((apt) => {
          if (!showPast && date < localToday) return false;
          if (date === localToday && !showPast) {
            const now = new Date();
            const aptEnd = new Date(`${date}T${apt.endTime}:00`);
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
    }
    return result;
  }, [weekDays, appointmentsByDate, filterStatus, searchQuery, showPast, localToday]);

  // En mobile la Semanal es SIEMPRE horizontal (la vertical de un día vive
  // en la vista HOY). Desktop conserva el switch vertical/horizontal, que
  // vive en el header de la página (prop `subView`).
  const gridDates = weekDays;

  const gridProps = {
    dates: gridDates,
    filteredByDate,
    calendarCountByDate,
    selectedDate,
    todayStr,
    onDateSelect: setSelectedDate,
    selectedAppointmentId: selectedAppointment?.id ?? null,
    onOpenAppointment: onOpenAppointment,
    bizTimezone,
    isMobile,
    currentUserId: ctx.currentUserId,
  };

  return (
    <section id="variant-panel-d" role="tabpanel" aria-label="Semanal" className="ap-fade-in flex flex-col gap-4">
      {/* El selector de día/semana y el toggle Vertical/Horizontal viven en
          el header de la página (una sola línea en todas las vistas). */}

      {/* El switch "Mostrar todos" de mobile vive en el header de la página
          (una sola vez en toda la vista). */}

      {/* Filters */}
      <FilterBar
        searchQuery={searchQuery}
        onSearchQueryChange={onSearchQueryChange}
        filterStatus={filterStatus}
        onFilterStatusChange={onFilterStatusChange}
        showPast={showPast}
        onTogglePast={onTogglePast}
      />

      {/* Grid */}
      {loading ? (
        <div className="ap-week-skeleton" aria-hidden="true">
          <div className="ap-week-skeleton-head">
            <div style={{ padding: '14px 8px' }}>
              <div className="ap-skeleton" style={{ width: 34, height: 14, borderRadius: 6 }} />
            </div>
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="ap-week-skeleton-cell" style={{ display: 'flex', justifyContent: 'center' }}>
                <div className="ap-skeleton" style={{ width: 44, height: 18, borderRadius: 8 }} />
              </div>
            ))}
          </div>
          <div className="ap-week-skeleton-hour">
            <div className="ap-week-skeleton-cell" style={{ paddingTop: 10 }}>
              <div className="ap-skeleton" style={{ width: 30, height: 11, borderRadius: 5, marginLeft: 'auto' }} />
            </div>
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="ap-week-skeleton-cell">
                <div className="ap-skeleton" style={{ width: '100%', height: 40, borderRadius: 8 }} />
              </div>
            ))}
          </div>
          <div className="ap-week-skeleton-hour" style={{ borderBottom: 'none' }}>
            <div className="ap-week-skeleton-cell" style={{ paddingTop: 10 }}>
              <div className="ap-skeleton" style={{ width: 30, height: 11, borderRadius: 5, marginLeft: 'auto' }} />
            </div>
            {Array.from({ length: 7 }).map((_, i) => (
              <div key={i} className="ap-week-skeleton-cell">
                <div className="ap-skeleton" style={{ width: '100%', height: 40, borderRadius: 8 }} />
              </div>
            ))}
          </div>
        </div>
      ) : isMobile || subView === 'horizontal' ? (
        <HorizontalWeekGrid {...gridProps} />
      ) : (
        <VerticalWeekGrid {...gridProps} />
      )}
    </section>
  );
}
