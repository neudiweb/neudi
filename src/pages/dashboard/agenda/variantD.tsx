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
    navigateDate,
    goToday,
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

  // Mobile vertical = single-day grid; otherwise full week
  const singleDay = isMobile && subViewMode === 'vertical';
  const gridDates = singleDay ? [selectedDate] : weekDays;

  const navigateWeek = React.useCallback(
    (dir: number) => navigateDate(dir * 7),
    [navigateDate]
  );

  const weekLabel = React.useMemo(() => {
    const start = new Date(weekDays[0] + 'T00:00:00');
    const end = new Date(weekDays[6] + 'T00:00:00');
    const sameMonth = start.getMonth() === end.getMonth() && start.getFullYear() === end.getFullYear();
    const monthShort = (d: Date) => d.toLocaleDateString('es-AR', { month: 'short' }).replace(/\./g, '');
    if (sameMonth) {
      return `${start.getDate()}–${end.getDate()} ${monthShort(end)} ${end.getFullYear()}`;
    }
    return `${start.getDate()} ${monthShort(start)} – ${end.getDate()} ${monthShort(end)} ${end.getFullYear()}`;
  }, [weekDays]);

  const gridDatesForLabel = singleDay ? [selectedDate] : weekDays;
  const todayInGrid = gridDatesForLabel.includes(localToday);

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
  };

  return (
    <section id="variant-panel-d" role="tabpanel" aria-label="Semanal" className="ap-fade-in flex flex-col gap-4">
      {/* Week navigation row - replaced by the day selector in mobile single-day view */}
      {singleDay ? (
        <div className="ap-daynav-wrap">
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
      ) : (
      <div className="ap-d-nav">
        <button
          type="button"
          className="ap-d-nav-btn"
          onClick={() => navigateWeek(-1)}
          aria-label="Semana anterior"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <div className="ap-d-nav-center">
          <h2 className="ap-d-nav-label">{weekLabel}</h2>
          <p className="ap-d-nav-sub">Semana</p>
        </div>
        <button
          type="button"
          className="ap-d-nav-btn"
          onClick={() => navigateWeek(1)}
          aria-label="Semana siguiente"
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {!todayInGrid ? (
          <button type="button" onClick={goToday} className="ap-today-btn">
            Hoy
          </button>
        ) : (
          <span className="ap-today-btn ap-daynav-placeholder" aria-hidden="true">Hoy</span>
        )}
        <div className="hidden sm:flex">{subViewToggle}</div>
      </div>
      )}

      {/* Mobile: view-mode toggle + past toggle, side by side */}
      <div className="sm:hidden flex items-center justify-center gap-2 flex-wrap">
        {subViewToggle}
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
        showMobilePastToggle={false}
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
      ) : subViewMode === 'vertical' ? (
        <VerticalWeekGrid {...gridProps} />
      ) : (
        <HorizontalWeekGrid {...gridProps} />
      )}
    </section>
  );
}
