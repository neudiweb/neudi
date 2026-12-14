import * as React from 'react';
import type { AgendaAppointment } from '@/hooks/useAgendaData';
import { getTodayInTimezone } from '@/utils/dateTime';
import {
  DayWeekSelector,
  FilterBar,
  PastToggle,
  type PageCtx,
} from './shared';
import {
  useIsMobile,
  VerticalWeekGrid,
  HorizontalWeekGrid,
} from './weeklyGrid';

interface VariantDProps {
  ctx: PageCtx;
}

export function VariantD({ ctx }: VariantDProps) {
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

  const [subViewMode, setSubViewMode] = React.useState<'vertical' | 'horizontal'>('vertical');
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
  // en la vista HOY). Desktop conserva el switch vertical/horizontal.
  const gridDates = weekDays;

  const subViewToggle = (
    <div className="ap-d-toggle" role="tablist" aria-label="Vista sub-grid">
      <button
        type="button"
        role="tab"
        aria-selected={subViewMode === 'vertical'}
        data-active={subViewMode === 'vertical'}
        onClick={() => setSubViewMode('vertical')}
        className="ap-d-toggle-btn"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
          <path d="M3 6h18M3 12h18M3 18h18" />
        </svg>
        <span>Vertical</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={subViewMode === 'horizontal'}
        data-active={subViewMode === 'horizontal'}
        onClick={() => setSubViewMode('horizontal')}
        className="ap-d-toggle-btn"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
          <path d="M9 4v18M15 4v18" />
        </svg>
        <span>Horizontal</span>
      </button>
    </div>
  );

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
      {/* Date / week selector — the exact same component used by
          Timeline / Calendario / Tablero, so the nav looks identical
          in every view (desktop and mobile, vertical and horizontal). */}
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
        <div className="ap-d-nav-toggle hidden sm:flex">{subViewToggle}</div>
      </div>

      {/* Mobile: past toggle only (el switch vertical/horizontal se fue —
          en mobile la Semanal es siempre horizontal) */}
      <div className="sm:hidden flex items-center justify-center gap-2 flex-wrap">
        <PastToggle showPast={showPast} onToggle={onTogglePast} />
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
      ) : isMobile || subViewMode === 'horizontal' ? (
        <HorizontalWeekGrid {...gridProps} />
      ) : (
        <VerticalWeekGrid {...gridProps} />
      )}
    </section>
  );
}
