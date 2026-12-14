import * as React from 'react';
import type { AgendaAppointment } from '@/hooks/useAgendaData';
import type { PageCtx } from './shared';
import {
  HeroDay,
  AppointmentCard,
  FilterBar,
  EmptyAgenda,
  ListSkeleton,
  statusBarColor,
} from './shared';

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
];
const DAY_NAMES_SHORT = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

interface VariantBProps {
  ctx: PageCtx;
  dayAppointments: AgendaAppointment[];
}

export function VariantB({ ctx, dayAppointments }: VariantBProps) {
  const {
    selectedDate,
    todayStr,
    tomorrowStr,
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
    onClearFilters,
    setSelectedDate,
    loading,
    todayCount,
    weekCount,
    totalPendingCount,
    bizTimezone,
  } = ctx;

  const [viewYear, setViewYear] = React.useState(() => new Date(selectedDate + 'T00:00:00').getFullYear());
  const [viewMonth, setViewMonth] = React.useState(() => new Date(selectedDate + 'T00:00:00').getMonth());

  React.useEffect(() => {
    const d = new Date(selectedDate + 'T00:00:00');
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  }, [selectedDate]);

  const navigateMonth = React.useCallback(
    (dir: number) => {
      let newYear = viewYear;
      let newMonth = viewMonth + dir;
      if (newMonth < 0) { newMonth = 11; newYear--; }
      else if (newMonth > 11) { newMonth = 0; newYear++; }
      setViewYear(newYear);
      setViewMonth(newMonth);
      const firstDay = `${newYear}-${String(newMonth + 1).padStart(2, '0')}-01`;
      setSelectedDate(firstDay);
    },
    [viewYear, viewMonth, setSelectedDate]
  );

  const [calOpen, setCalOpen] = React.useState(true);

  const isFiltered = filterStatus !== 'all' || searchQuery.trim().length > 0;

  const calendarDays = React.useMemo(() => {
    const firstDayOfMonth = new Date(viewYear, viewMonth, 1);
    const lastDayOfMonth = new Date(viewYear, viewMonth + 1, 0);

    let startDay = firstDayOfMonth.getDay();
    startDay = startDay === 0 ? 6 : startDay - 1;

    const days: Array<{
      date: string;
      day: number;
      isCurrentMonth: boolean;
      isToday: boolean;
      isSelected: boolean;
      isDisabled: boolean;
    }> = [];

    const prevMonthLast = new Date(viewYear, viewMonth, 0);
    for (let i = startDay - 1; i >= 0; i--) {
      const d = prevMonthLast.getDate() - i;
      const dateStr = `${viewYear}-${String(viewMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push({ date: dateStr, day: d, isCurrentMonth: false, isToday: dateStr === todayStr, isSelected: dateStr === selectedDate, isDisabled: true });
    }

    for (let d = 1; d <= lastDayOfMonth.getDate(); d++) {
      const dateStr = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      days.push({ date: dateStr, day: d, isCurrentMonth: true, isToday: dateStr === todayStr, isSelected: dateStr === selectedDate, isDisabled: false });
    }

    const totalCells = Math.ceil(days.length / 7) * 7;
    for (let i = 1; days.length < totalCells; i++) {
      const month = viewMonth + 1;
      const year = month > 11 ? viewYear + 1 : viewYear;
      const actualMonth = month > 11 ? 0 : month;
      const dateStr = `${year}-${String(actualMonth + 1).padStart(2, '0')}-${String(i).padStart(2, '0')}`;
      days.push({ date: dateStr, day: i, isCurrentMonth: false, isToday: dateStr === todayStr, isSelected: dateStr === selectedDate, isDisabled: true });
    }

    return days;
  }, [viewYear, viewMonth, selectedDate, todayStr]);

  return (
    <section id="variant-panel-b" role="tabpanel" aria-label="Calendario" className="ap-fade-in flex flex-col gap-5">
      <HeroDay
        selectedDate={selectedDate}
        count={dayAppointments.length}
        todayStr={todayStr}
        tomorrowStr={tomorrowStr}
        showPast={showPast}
        onTogglePast={onTogglePast}
      />

      {/* Compact KPI strip */}
      <div className="grid grid-cols-3 gap-2.5">
        <KpiMini label="Hoy" value={todayCount} />
        <KpiMini label="Semana" value={weekCount} />
        <KpiMini label="Pendientes" value={totalPendingCount} accent />
      </div>

      {/* Mobile: flechita que despliega/oculta el calendario del mes para
          dejar solo la lista del día. En desktop el calendario siempre
          está visible (dos columnas). */}
      <button
        type="button"
        onClick={() => setCalOpen((v) => !v)}
        aria-expanded={calOpen}
        aria-controls="variant-b-monthgrid"
        className="sm:hidden inline-flex items-center justify-center gap-1.5 self-center"
        style={{
          padding: '7px 16px', fontSize: 12, fontWeight: 600, borderRadius: 999,
          cursor: 'pointer', background: 'var(--ap-paper-deep)',
          border: '1px solid var(--ap-hairline)', color: 'var(--ap-ink-soft)',
        }}
      >
        <svg
          width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"
          style={{ transform: calOpen ? 'none' : 'rotate(180deg)', transition: 'transform 0.2s ease' }}
        >
          <path d="M18 15l-6-6-6 6" />
        </svg>
        {calOpen ? 'Ocultar calendario' : 'Mostrar calendario'}
      </button>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        {/* Month grid */}
        <aside
          id="variant-b-monthgrid"
          className={`ap-card ap-monthgrid-aside min-w-0${calOpen ? '' : ' max-sm:hidden!'}`}
          style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: 10, alignSelf: 'start' }}
        >
          <div className="ap-monthgrid-head">
            <button className="ap-navbtn" onClick={() => navigateMonth(-1)} aria-label="Mes anterior">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
            <h3 className="ap-display" style={{ fontSize: 20, textTransform: 'capitalize' }}>
              {MONTH_NAMES[viewMonth]} {viewYear}
            </h3>
            <button className="ap-navbtn" onClick={() => navigateMonth(1)} aria-label="Mes siguiente">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"><path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" /></svg>
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1">
            {DAY_NAMES_SHORT.map((n) => (
              <span key={n} className="ap-kicker text-center" style={{ padding: '2px 0', fontSize: 9 }}>{n}</span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1" role="grid" aria-label="Calendario del mes">
            {calendarDays.map((day, idx) => {
              const apts = appointmentsByDate[day.date] || [];
              const count = calendarCountByDate[day.date] || 0;
              const pending = calendarPendingCountByDate[day.date] || 0;
              return (
                <button
                  key={day.date + idx}
                  data-selected={day.isSelected}
                  data-today={day.isToday}
                  data-disabled={day.isDisabled}
                  onClick={() => !day.isDisabled && setSelectedDate(day.date)}
                  disabled={day.isDisabled}
                  className="ap-daycell"
                  style={{ padding: '6px 2px', position: 'relative', minHeight: 52 }}
                  aria-label={`${day.isCurrentMonth ? MONTH_NAMES[viewMonth] : 'Mes anterior/siguiente'} ${day.day}, ${count} turnos`}
                  aria-current={day.isToday ? 'date' : undefined}
                >
                  <span
                    className="ap-mono"
                    style={{
                      fontSize: 13,
                      fontWeight: 600,
                      color: day.isToday ? 'var(--color-accent-600)' : day.isCurrentMonth ? 'var(--ap-ink)' : 'var(--ap-muted)',
                      lineHeight: 1,
                    }}
                  >
                    {day.day}
                  </span>
                  <span style={{ display: 'flex', gap: 3, flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', marginTop: 2 }}>
                    {apts.slice(0, 2).map((a) => (
                      <span key={a.id} aria-hidden="true" style={{ width: 5, height: 5, borderRadius: 999, background: statusBarColor(a.status) }} />
                    ))}
                    {apts.length > 2 && (
                      <span style={{ fontSize: 8, fontWeight: 700, color: 'var(--ap-muted)', lineHeight: 1 }}>+{apts.length - 2}</span>
                    )}
                  </span>
                  {pending > 0 && (
                    <span
                      aria-label={`${pending} pendientes`}
                      style={{ position: 'absolute', top: 4, right: 4, width: 6, height: 6, borderRadius: 999, background: '#F59E0B' }}
                    />
                  )}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6, paddingTop: 4, borderTop: '1px solid var(--ap-hairline-soft)' }}>
            <span style={{ width: 8, height: 8, borderRadius: 999, background: '#F59E0B' }} aria-hidden="true" />
            <span style={{ fontSize: 11, color: 'var(--ap-muted)' }}>Pendiente</span>
            <span style={{ width: 8, height: 8, borderRadius: 999, background: 'var(--color-accent-500)', marginLeft: 8 }} aria-hidden="true" />
            <span style={{ fontSize: 11, color: 'var(--ap-muted)' }}>Confirmado / Completado</span>
          </div>
        </aside>

        {/* Day panel */}
        <main className="flex flex-col gap-4 min-w-0">
          <FilterBar
            searchQuery={searchQuery}
            onSearchQueryChange={onSearchQueryChange}
            filterStatus={filterStatus}
            onFilterStatusChange={onFilterStatusChange}
            showPast={showPast}
            onTogglePast={onTogglePast}
          />

          <div className="flex items-center justify-between">
            <h3 className="ap-kicker">Agenda del día</h3>
            <span className="ap-mono" style={{ fontSize: 11, color: 'var(--ap-muted)' }}>
              {dayAppointments.length} {dayAppointments.length === 1 ? 'turno' : 'turnos'}
            </span>
          </div>

          {loading ? (
            <ListSkeleton rows={4} />
          ) : dayAppointments.length === 0 ? (
            <div className="ap-card" style={{ padding: 4 }}>
              <EmptyAgenda filtered={isFiltered} onClear={isFiltered ? onClearFilters : undefined} />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {dayAppointments.map((apt) => (
                <AppointmentCard
                  key={apt.id}
                  apt={apt}
                  selected={selectedAppointment?.id === apt.id}
                  onOpen={() => onOpenAppointment(apt)}
                  bizTimezone={bizTimezone}
                />
              ))}
            </div>
          )}
        </main>
      </div>
    </section>
  );
}

function KpiMini({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <div
      className="ap-kpi ap-kpi--row"
      style={{
        ...(accent ? { borderColor: 'color-mix(in srgb, var(--color-accent-fill) 45%, var(--ap-hairline))', background: 'var(--ap-accent-tint)' } : {}),
      }}
    >
      <span className="ap-kicker">{label}</span>
      <span className="ap-hero-num">{value}</span>
    </div>
  );
}
