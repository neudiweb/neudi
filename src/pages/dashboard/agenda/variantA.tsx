import * as React from 'react';
import type { AgendaAppointment } from '@/hooks/useAgendaData';
import type { PageCtx } from './shared';
import {
  HeroDay,
  WeekStrip,
  KpiTile,
  AppointmentCard,
  EmptyAgenda,
  FilterBar,
  ListSkeleton,
} from './shared';

interface VariantAProps {
  ctx: PageCtx;
  dayAppointments: AgendaAppointment[];
}

export function VariantA({ ctx, dayAppointments }: VariantAProps) {
  const {
    selectedDate,
    todayStr,
    tomorrowStr,
    weekDays,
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
    loading,
    todayCount,
    weekCount,
    totalPendingCount,
    bizTimezone,
  } = ctx;

  const isFiltered = filterStatus !== 'all' || searchQuery.trim().length > 0;

  return (
    <section id="variant-panel-a" role="tabpanel" aria-label="Timeline" className="ap-fade-in flex flex-col gap-5">
      <HeroDay
        selectedDate={selectedDate}
        count={dayAppointments.length}
        todayStr={todayStr}
        tomorrowStr={tomorrowStr}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        {/* Left: filters + timeline */}
        <div className="flex flex-col gap-4 min-w-0">
          <FilterBar
            searchQuery={searchQuery}
            onSearchQueryChange={onSearchQueryChange}
            filterStatus={filterStatus}
            onFilterStatusChange={onFilterStatusChange}
            showPast={showPast}
            onTogglePast={onTogglePast}
          />

          {/* Timeline */}
          {loading ? (
            <ListSkeleton rows={4} />
          ) : dayAppointments.length === 0 ? (
            <div className="ap-card" style={{ padding: 4 }}>
              <EmptyAgenda filtered={isFiltered} onClear={isFiltered ? onClearFilters : undefined} />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              {dayAppointments.map((apt, i) => (
                <div key={apt.id} className={`ap-timeline-row ap-fade-in-${(i % 3) + 1}`}>
                  <div className="ap-timeblock">
                    <span className="ap-timeblock-num">{apt.time}</span>
                    <span className="ap-timeblock-dur">{apt.totalDuration}m</span>
                  </div>
                  <AppointmentCard
                    apt={apt}
                    selected={selectedAppointment?.id === apt.id}
                    onOpen={() => onOpenAppointment(apt)}
                    bizTimezone={bizTimezone}
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right: KPIs + week strip */}
        <aside className="flex flex-col gap-3 min-w-0">
          <div className="grid grid-cols-3 lg:grid-cols-1 gap-2.5">
            <KpiTile label="Hoy" value={todayCount} index={0} />
            <KpiTile label="Semana" value={weekCount} index={1} />
            <KpiTile label="Pendientes" value={totalPendingCount} accent="accent" index={2} />
          </div>
          <div className="ap-card" style={{ padding: '12px 10px' }}>
            <p className="ap-kicker px-1.5 pb-2">Semana</p>
            <WeekStrip
              weekDays={weekDays}
              selectedDate={selectedDate}
              countsByDate={calendarCountByDate}
              pendingByDate={calendarPendingCountByDate}
              onDateSelect={ctx.setSelectedDate}
              todayStr={todayStr}
            />
          </div>
        </aside>
      </div>
    </section>
  );
}
