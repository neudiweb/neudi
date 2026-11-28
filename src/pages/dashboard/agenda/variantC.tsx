import * as React from 'react';
import type { AgendaAppointment } from '@/hooks/useAgendaData';
import type { AppointmentStatusLower } from '@/types/index';
import type { PageCtx } from './shared';
import {
  HeroDay,
  AppointmentCard,
  FilterBar,
  EmptyAgenda,
  ListSkeleton,
} from './shared';

interface VariantCProps {
  ctx: PageCtx;
  dayAppointments: AgendaAppointment[];
}

const LANE_DEFS: {
  id: string;
  label: string;
  statuses: AppointmentStatusLower[];
  dot: string;
  emptyHint: string;
}[] = [
  {
    id: 'pending',
    label: 'Pendientes',
    statuses: ['pending', 'requires_deposit'],
    dot: '#F59E0B',
    emptyHint: 'Nada pendiente',
  },
  {
    id: 'confirmed',
    label: 'Confirmados',
    statuses: ['confirmed'],
    dot: 'var(--color-accent-500)',
    emptyHint: 'Nada confirmado',
  },
  {
    id: 'closed',
    label: 'Cerrados',
    statuses: ['completed', 'cancelled', 'expired', 'rejected', 'no_show'],
    dot: 'var(--ap-muted)',
    emptyHint: 'Sin registros cerrados',
  },
];

export function VariantC({ ctx, dayAppointments }: VariantCProps) {
  const {
    selectedDate,
    todayStr,
    tomorrowStr,
    appointmentsByDate,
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

  const completedCount = (appointmentsByDate[selectedDate] || []).filter(
    (a) => a.status === 'completed'
  ).length;

  const lanes = LANE_DEFS.map((lane) => ({
    ...lane,
    items: dayAppointments.filter((a) => lane.statuses.includes(a.status)),
  }));

  const total = lanes.reduce((sum, l) => sum + l.items.length, 0);

  if (loading) {
    return (
      <section id="variant-panel-c" role="tabpanel" aria-label="Tablero" className="ap-fade-in flex flex-col gap-5">
        <HeroDay selectedDate={selectedDate} count={0} todayStr={todayStr} tomorrowStr={tomorrowStr} />
        <ListSkeleton rows={3} />
      </section>
    );
  }

  return (
    <section id="variant-panel-c" role="tabpanel" aria-label="Tablero" className="ap-fade-in flex flex-col gap-5">
      <HeroDay selectedDate={selectedDate} count={total} todayStr={todayStr} tomorrowStr={tomorrowStr} />

      {/* KPI row */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <Kpi label="Hoy" value={todayCount} />
        <Kpi label="Semana" value={weekCount} />
        <Kpi label="Pendientes" value={totalPendingCount} accent />
        <Kpi label="Completados" value={completedCount} hint="este día" />
      </div>

      <FilterBar
        searchQuery={searchQuery}
        onSearchQueryChange={onSearchQueryChange}
        filterStatus={filterStatus}
        onFilterStatusChange={onFilterStatusChange}
        showPast={showPast}
        onTogglePast={onTogglePast}
      />

      {dayAppointments.length === 0 ? (
        <div className="ap-card" style={{ padding: 4 }}>
          <EmptyAgenda filtered={isFiltered} onClear={isFiltered ? onClearFilters : undefined} />
        </div>
      ) : (
        <div className="ap-lanes">
          {lanes.map((lane) => (
            <div key={lane.id} className="ap-lane">
              <div className="ap-lane-header">
                <span className="flex items-center gap-2">
                  <span aria-hidden="true" style={{ width: 9, height: 9, borderRadius: 999, background: lane.dot, flexShrink: 0 }} />
                  <span className="ap-kicker" style={{ fontSize: 10, letterSpacing: '0.14em' }}>{lane.label}</span>
                </span>
                <span className="ap-mono" style={{ fontSize: 12, color: 'var(--ap-muted)', fontWeight: 600 }}>
                  {lane.items.length}
                </span>
              </div>
              <div className="flex flex-col gap-2 p-2.5" style={{ overflowY: 'auto', maxHeight: 520 }}>
                {lane.items.length === 0 ? (
                  <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--ap-muted)', fontSize: 12.5, fontWeight: 500 }}>
                    {lane.emptyHint}
                  </div>
                ) : (
                  lane.items.map((apt) => (
                    <AppointmentCard
                      key={apt.id}
                      apt={apt}
                      dense
                      selected={selectedAppointment?.id === apt.id}
                      onOpen={() => onOpenAppointment(apt)}
                      bizTimezone={bizTimezone}
                    />
                  ))
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Kpi({ label, value, accent, hint }: { label: string; value: number; accent?: boolean; hint?: string }) {
  return (
    <div
      className="ap-kpi"
      style={{
        padding: '12px 14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        ...(accent ? { borderColor: 'color-mix(in srgb, var(--color-accent-500) 45%, var(--ap-hairline))', background: 'var(--ap-accent-tint)' } : {}),
      }}
    >
      <span className="ap-kicker" style={{ fontSize: 9 }}>{label}</span>
      <span className="ap-hero-num" style={{ fontSize: 26, lineHeight: 1.1 }}>{value}</span>
      {hint && <span style={{ fontSize: 10.5, color: 'var(--ap-muted)', fontWeight: 500, textTransform: 'capitalize' }}>{hint}</span>}
    </div>
  );
}
