import * as React from 'react';
import type { AppointmentStatusLower, SelectedAppointment } from '@/types/index';
import type { AgendaAppointment } from '@/hooks/useAgendaData';
import { STATUS_LABELS } from '@/utils/status';
import { formatDate, addDaysToDate } from '@/utils/dateTime';
import { wspMessage } from '@/services/wspTemplateService';

/* ----------------------------------------------------------------
   Variant type + constants
---------------------------------------------------------------- */
export type Variant = 'a' | 'b' | 'c' | 'd' | 'hoy';

const variantIcon = (d: Variant) => {
  const base = {
    width: 16,
    height: 16,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
  };
  if (d === 'a') {
    return (
      <svg {...base}>
        <path d="M9 6h11M9 12h11M9 18h11" />
        <circle cx="4.5" cy="6" r="1.5" fill="currentColor" stroke="none" />
        <circle cx="4.5" cy="12" r="1.5" fill="currentColor" stroke="none" />
        <circle cx="4.5" cy="18" r="1.5" fill="currentColor" stroke="none" />
      </svg>
    );
  }
  if (d === 'b') {
    return (
      <svg {...base}>
        <rect x="3" y="5" width="18" height="16" rx="3" />
        <path d="M3 10h18M8 3v4M16 3v4" />
      </svg>
    );
  }
  if (d === 'c') {
    return (
      <svg {...base}>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M9 4v16M15 4v16" />
      </svg>
    );
  }
  if (d === 'd') {
    return (
      <svg {...base}>
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M3 9.5h18M3 15h18M9.5 4v16M15 4v16" />
      </svg>
    );
  }
  // 'hoy' — sol con rayos: el día de hoy a ancho completo.
  return (
    <svg {...base}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
    </svg>
  );
};

export const VARIANTS: { id: Variant; label: string; icon: React.ReactNode }[] = [
  { id: 'hoy', label: 'HOY', icon: variantIcon('hoy') },
  { id: 'd', label: 'Semanal', icon: variantIcon('d') },
  { id: 'b', label: 'Calendario', icon: variantIcon('b') },
  { id: 'c', label: 'Tablero', icon: variantIcon('c') },
];

export const STATUS_BAR_COLORS: Record<AppointmentStatusLower, string> = {
  pending: '#F59E0B',
  requires_deposit: '#F59E0B',
  deposit_expired: '#F97316',
  confirmed: 'var(--color-accent-500)',
  completed: 'var(--color-accent-500)',
  cancelled: 'var(--ap-muted)',
  expired: 'var(--ap-muted)',
  rejected: '#F43F5E',
  no_show: '#F43F5E',
};

const BADGE_MAP: Record<AppointmentStatusLower, string> = {
  confirmed: 'ap-badge--success',
  completed: 'ap-badge--success',
  pending: 'ap-badge--warning',
  requires_deposit: 'ap-badge--warning',
  deposit_expired: 'ap-badge--danger',
  rejected: 'ap-badge--danger',
  no_show: 'ap-badge--danger',
  cancelled: 'ap-badge--default',
  expired: 'ap-badge--default',
};

export function statusBadgeClass(status: AppointmentStatusLower): string {
  return BADGE_MAP[status] ?? 'ap-badge--default';
}

export function statusBarColor(status: AppointmentStatusLower): string {
  return STATUS_BAR_COLORS[status] ?? 'var(--ap-muted)';
}

/* ----------------------------------------------------------------
   Date helpers
---------------------------------------------------------------- */
function fmtLocalDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Monday-first 7-day week containing `dateStr`, inclusive. Returns YYYY-MM-DD list. */
export function getWeekDays(dateStr: string): string[] {
  const d = new Date(dateStr + 'T00:00:00');
  const dow = d.getDay(); // 0=Sun
  const mondayOffset = dow === 0 ? -6 : 1 - dow;
  const monday = new Date(d);
  monday.setDate(d.getDate() + mondayOffset);
  const days: string[] = [];
  for (let i = 0; i < 7; i++) {
    const x = new Date(monday);
    x.setDate(monday.getDate() + i);
    days.push(fmtLocalDate(x));
  }
  return days;
}

export function weekDayLabel(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', '');
}

export function weekDayFullLabel(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('es-AR', { weekday: 'long' });
}

export function shortDateLabel(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' });
}

/* ----------------------------------------------------------------
   WhatsApp reminder link
---------------------------------------------------------------- */
export function WhatsAppLink({ apt, bizTimezone, className = '', title = 'Enviar WhatsApp' }: {
  apt: AgendaAppointment | SelectedAppointment;
  bizTimezone?: string;
  className?: string;
  title?: string;
}) {
  const phone = (apt.clientPhone || '').replace(/[^0-9+]/g, '');
  if (!phone) return null;
  const message = wspMessage('appointment_reminder', {
    nombre: apt.clientName,
    fecha: formatDate(apt.date, bizTimezone),
    hora: apt.time,
    servicios: apt.serviceNames,
  });
  const href = `https://wa.me/${phone}?text=${encodeURIComponent(message)}`;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
      className={className}
      title={title}
      aria-label={title}
    >
      <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
      </svg>
    </a>
  );
}

/* ----------------------------------------------------------------
   Status badge
---------------------------------------------------------------- */
export function ApStatusBadge({ status }: { status: AppointmentStatusLower }) {
  return (
    <span className={`ap-badge ${statusBadgeClass(status)}`}>
      <span
        aria-hidden="true"
        style={{
          width: 6,
          height: 6,
          borderRadius: 999,
          display: 'inline-block',
          background: statusBarColor(status),
          flexShrink: 0,
        }}
      />
      {STATUS_LABELS[status] || status}
    </span>
  );
}

/* ----------------------------------------------------------------
   Variant segmented toggle
---------------------------------------------------------------- */
export function VariantToggle({ variant, onChange }: { variant: Variant; onChange: (v: Variant) => void }) {
  return (
    <div
      role="tablist"
      aria-label="Variante de diseño"
      className="ap-segmented"
    >
      {VARIANTS.map((v) => {
        const active = v.id === variant;
        // Orden por breakpoint: desktop = HOY · Semanal · Calendario · Tablero;
        // mobile (Tablero oculto) = HOY · Calendario · Semanal.
        const orderClass =
          v.id === 'd' ? ' max-sm:order-3 sm:order-2'
          : v.id === 'b' ? ' max-sm:order-2 sm:order-3'
          : '';
        return (
          <button
            key={v.id}
            role="tab"
            id={`variant-tab-${v.id}`}
            aria-selected={active}
            aria-controls={`variant-panel-${v.id}`}
            data-active={active}
            onClick={() => onChange(v.id)}
            // Tablero es solo de escritorio (se oculta bajo el breakpoint sm).
            // (Trailing `!` — .ap-segmented-btn's unlayered display:inline-flex
            // would otherwise beat Tailwind's layered utilities.)
            className={`ap-segmented-btn${v.id === 'c' ? ' max-sm:hidden!' : ''}${orderClass}`}
            aria-label={v.label}
          >
            <span className="inline-flex sm:hidden" aria-hidden="true">{v.icon}</span>
            <span className="hidden sm:inline">{v.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/* ----------------------------------------------------------------
   KPI tile
---------------------------------------------------------------- */
export function KpiTile({ label, value, hint, accent, index }: {
  label: string;
  value: number;
  hint?: string;
  accent?: 'accent' | 'warm' | 'neutral';
  index?: number;
}) {
  const accentStyle: React.CSSProperties | undefined = accent === 'accent'
    ? { borderColor: 'color-mix(in srgb, var(--color-accent-fill) 45%, var(--ap-hairline))', background: 'var(--ap-accent-tint)' }
    : undefined;
  return (
    <div className={`ap-kpi ap-kpi--lg ap-fade-in-${(index ?? 0) + 1}`} style={{ ...accentStyle }}>
      <span className="ap-kicker">{label}</span>
      <p className="ap-hero-num">{value}</p>
      {hint && <span className="ap-kpi-hint">{hint}</span>}
    </div>
  );
}

/* ----------------------------------------------------------------
   Hero day display
---------------------------------------------------------------- */
export function HeroDay({ selectedDate, count, todayStr, tomorrowStr }: {
  selectedDate: string;
  count: number;
  todayStr: string;
  tomorrowStr: string;
}) {
  const isToday = selectedDate === todayStr;
  const isTomorrow = selectedDate === tomorrowStr;
  const d = new Date(selectedDate + 'T00:00:00');
  const weekday = isToday ? 'Hoy' : isTomorrow ? 'Mañana' : weekDayFullLabel(selectedDate);
  const dateLabel = d.toLocaleDateString('es-AR', { day: 'numeric', month: 'long' });
  return (
    <div className="ap-hero">
      <div className="min-w-0">
        <p className="ap-kicker mb-2">Turno de la agenda</p>
        <div className="flex items-baseline gap-3 flex-wrap">
          <h2 className="ap-hero-title capitalize" style={{ fontSize: 'clamp(2rem, 4.5vw, 3.1rem)' }}>
            {weekday}
          </h2>
        </div>
        <p style={{ color: 'var(--ap-muted)', fontWeight: 500, marginTop: 6, fontSize: 14 }}>
          {dateLabel} ·{' '}
          <span className="ap-mono" style={{ color: 'var(--ap-ink)', fontWeight: 600 }}>
            {count} {count === 1 ? 'turno' : 'turnos'}
          </span>
        </p>
      </div>
    </div>
  );
}

/* ----------------------------------------------------------------
   Sub-grid toggle (Semanal: Vertical / Horizontal) — vive en el
   header de la página, entre el selector de vistas y el CTA.
---------------------------------------------------------------- */
export function SubViewToggle({ mode, onChange }: { mode: 'vertical' | 'horizontal'; onChange: (m: 'vertical' | 'horizontal') => void }) {
  return (
    <div className="ap-d-toggle" role="tablist" aria-label="Vista sub-grid">
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'vertical'}
        data-active={mode === 'vertical'}
        onClick={() => onChange('vertical')}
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
        aria-selected={mode === 'horizontal'}
        data-active={mode === 'horizontal'}
        onClick={() => onChange('horizontal')}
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
}

/* ----------------------------------------------------------------
   Day / week selector (single date selector for the agenda)
---------------------------------------------------------------- */
export function DayWeekSelector({ selectedDate, setSelectedDate, todayStr, weekDays, countsByDate, pendingByDate, bizTimezone }: {
  selectedDate: string;
  setSelectedDate: (d: string) => void;
  todayStr: string;
  weekDays: string[];
  countsByDate: Record<string, number>;
  pendingByDate: Record<string, number>;
  bizTimezone: string;
}) {
  const [expanded, setExpanded] = React.useState(false);

  const label = React.useMemo(() => {
    const w = weekDayFullLabel(selectedDate);
    const cap = w.charAt(0).toUpperCase() + w.slice(1);
    const d = new Date(selectedDate + 'T00:00:00');
    const month = d.toLocaleDateString('es-AR', { month: 'long' });
    return `${cap}, ${d.getDate()} de ${month}`;
  }, [selectedDate]);

  const weekLabel = React.useMemo(() => {
    const start = new Date(weekDays[0] + 'T00:00:00');
    const end = new Date(weekDays[6] + 'T00:00:00');
    const fmt = (d: Date) => d.toLocaleDateString('es-AR', { day: 'numeric', month: 'short' }).replace(/\./g, '');
    return `${fmt(start)} – ${fmt(end)}`;
  }, [weekDays]);

  const stepDay = (dir: number) => setSelectedDate(addDaysToDate(selectedDate, dir, bizTimezone));
  const stepWeek = (dir: number) => setSelectedDate(addDaysToDate(selectedDate, dir * 7, bizTimezone));
  const isToday = selectedDate === todayStr;

  const pillRefs = React.useRef<Record<string, HTMLButtonElement | null>>({});
  React.useEffect(() => {
    if (!expanded) return;
    pillRefs.current[selectedDate]?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
  }, [expanded, weekDays, selectedDate]);

  return (
    <div className="ap-daynav" role="group" aria-label="Selector de día">
      <div className="ap-daynav-collapsed">
        <button onClick={() => stepDay(-1)} className="ap-navbtn" aria-label="Día anterior">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          className="ap-daynav-label"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          aria-label="Mostrar selector de semana"
        >
          <span className="ap-daynav-label-text">{label}</span>
          <svg className="ap-daynav-chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button onClick={() => stepDay(1)} className="ap-navbtn" aria-label="Día siguiente">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {!isToday ? (
          <button onClick={() => setSelectedDate(todayStr)} className="ap-today-btn">Hoy</button>
        ) : (
          <span className="ap-today-btn ap-daynav-placeholder" aria-hidden="true">Hoy</span>
        )}
      </div>
      {expanded && (
        <div className="ap-daynav-panel">
          <div className="ap-daynav-panel-head">
            <button onClick={() => stepWeek(-1)} className="ap-navbtn" aria-label="Semana anterior">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <span className="ap-daynav-week-label">{weekLabel}</span>
            <button onClick={() => stepWeek(1)} className="ap-navbtn" aria-label="Semana siguiente">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          <div className="flex gap-2 overflow-x-auto ap-no-scrollbar pb-1" role="list" aria-label="Semana seleccionada">
            {weekDays.map((date) => {
              const count = countsByDate[date] || 0;
              const pending = pendingByDate[date] || 0;
              const isSelected = date === selectedDate;
              const isTodayDate = date === todayStr;
              return (
                <button
                  key={date}
                  role="listitem"
                  ref={(el) => { pillRefs.current[date] = el; }}
                  data-selected={isSelected}
                  onClick={() => setSelectedDate(date)}
                  className="ap-weekday"
                  aria-label={`${weekDayFullLabel(date)} ${shortDateLabel(date)}, ${count} turnos`}
                  aria-current={isTodayDate ? 'date' : undefined}
                >
                  <span style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.12em', color: 'var(--ap-muted)' }}>
                    {weekDayLabel(date)}
                  </span>
                  <span className="ap-mono" style={{ fontSize: 20, fontWeight: 600, color: isTodayDate ? 'var(--color-accent-600)' : 'var(--ap-ink)', lineHeight: 1 }}>
                    {new Date(date + 'T00:00:00').getDate()}
                  </span>
                  <span className="ap-weekday-count" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {count > 0 && `${count} del día`}
                    {pending > 0 && (
                      <span style={{ width: 6, height: 6, borderRadius: 999, background: '#F59E0B', display: 'inline-block' }} aria-label={`${pending} pendientes`} />
                    )}
                    {count === 0 && '-'}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------
   Appointment card (shared by Timeline / Tablero)
---------------------------------------------------------------- */
export function AppointmentCard({ apt, selected, onOpen, dense, bizTimezone }: {
  apt: AgendaAppointment;
  selected: boolean;
  onOpen: () => void;
  dense?: boolean;
  bizTimezone: string;
}) {
  return (
    <button
      data-selected={selected}
      onClick={onOpen}
      className="ap-card"
      style={{ padding: dense ? '12px 14px' : '14px 16px', display: 'flex', alignItems: 'center', gap: dense ? 10 : 12 }}
      aria-label={`${apt.clientName}, ${apt.time}, ${STATUS_LABELS[apt.status]}`}
    >
      <span
        aria-hidden="true"
        style={{ alignSelf: 'stretch', width: 4, borderRadius: 999, background: statusBarColor(apt.status), flexShrink: 0 }}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-2">
          <h3 style={{ fontWeight: 600, fontSize: dense ? 14 : 15, color: 'var(--ap-ink)', lineHeight: 1.25 }} className="truncate">
            {apt.clientName}
          </h3>
          <ApStatusBadge status={apt.status} />
        </div>
        <p className="truncate" style={{ fontSize: 12, color: 'var(--ap-muted)', marginTop: 4 }}>
          {apt.serviceNames}
        </p>
        <div className="flex items-center gap-2" style={{ marginTop: 8 }}>
          <WhatsAppLink
            apt={apt}
            bizTimezone={bizTimezone} 
            className="inline-flex items-center justify-center w-7 h-7 rounded-lg transition-colors"
            title="Enviar WhatsApp"
          />
          <span className="ap-mono" style={{ fontSize: 11, color: 'var(--ap-muted)' }}>
            {/* Start time bolded like the price — it's the first thing
                you scan for when looking for a client's slot. */}
            <span style={{ fontWeight: 600, color: 'var(--ap-ink)' }}>{apt.time}</span>
            {' – '}{apt.endTime} · {apt.totalDuration} min
          </span>
          <span style={{ flex: 1 }} />
          <span className="ap-mono" style={{ fontSize: 12, fontWeight: 600, color: 'var(--ap-ink)' }}>
            ${apt.totalPrice.toLocaleString('es-AR')}
          </span>
        </div>
      </div>
    </button>
  );
}

/* ----------------------------------------------------------------
   Empty state
---------------------------------------------------------------- */
export function EmptyAgenda({ filtered, onClear }: { filtered: boolean; onClear?: () => void }) {
  return (
    <div className="ap-empty">
      <div className="ap-empty-icon" aria-hidden="true">
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" strokeLinecap="round" />
        </svg>
      </div>
      <p style={{ fontWeight: 600, fontSize: 15, color: 'var(--ap-ink)', letterSpacing: '-0.01em' }}>
        {filtered ? 'Sin resultados' : 'Sin turnos este día'}
      </p>
      <p style={{ fontSize: 13, color: 'var(--ap-muted)', maxWidth: 320, lineHeight: 1.55 }}>
        {filtered
          ? 'Ningún turno coincide con los filtros actuales. Probá con otros criterios.'
          : 'No hay turnos programados para esta fecha. Arrancá creando uno nuevo.'}
      </p>
      {filtered && onClear && (
        <button onClick={onClear} className="ap-today-btn" style={{ marginTop: 6 }}>
          Limpiar filtros
        </button>
      )}
    </div>
  );
}

/* ----------------------------------------------------------------
   Loading skeleton
---------------------------------------------------------------- */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }} aria-hidden="true">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <div className="ap-skeleton" style={{ width: 46, height: 14, borderRadius: 8 }} />
          <div className="ap-skeleton" style={{ flex: 1, height: 58, borderRadius: 12 }} />
        </div>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------------
   Past toggle ("Solo futuros")
---------------------------------------------------------------- */
export function PastToggle({ showPast, onToggle }: { showPast: boolean; onToggle: () => void }) {
  return (
    <button
      onClick={onToggle}
      role="switch"
      aria-checked={showPast}
      className="inline-flex items-center gap-2.5"
      style={{ padding: '6px 10px 6px 12px', borderRadius: 999, border: '1px solid var(--ap-hairline)', background: 'var(--ap-surface)', cursor: 'pointer', transition: 'border-color .15s ease' }}
    >
      <span className="ap-switch" data-on={showPast} aria-hidden="true" />
      <span className="ap-switch-label" style={{ fontSize: 12, fontWeight: 600, color: 'var(--ap-muted)', whiteSpace: 'nowrap' }}>
        {showPast ? 'Mostrar todos' : 'Solo futuros'}
      </span>
    </button>
  );
}

/* ----------------------------------------------------------------
   Page context (shared with variants)
---------------------------------------------------------------- */
export interface PageCtx {
  businessSlug: string;
  bizTimezone: string;
  selectedDate: string;
  setSelectedDate: (d: string) => void;
  navigateDate: (dir: number) => void;
  goToday: () => void;
  todayStr: string;
  tomorrowStr: string;
  loading: boolean;
  appointmentsByDate: Record<string, AgendaAppointment[]>;
  calendarCountByDate: Record<string, number>;
  calendarPendingCountByDate: Record<string, number>;
  todayCount: number;
  weekCount: number;
  totalPendingCount: number;
  filterStatus: string;
  onFilterStatusChange: (s: string) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  showPast: boolean;
  onTogglePast: () => void;
  selectedAppointment: SelectedAppointment | null;
  onOpenAppointment: (apt: AgendaAppointment) => void;
  onClearFilters: () => void;
  weekDays: string[];
  /** Id del usuario autenticado (para resaltar "mi turno" en la grilla). */
  currentUserId: string | null;
}
/* ----------------------------------------------------------------
   Shared filter bar (search + status chips + past toggle)
---------------------------------------------------------------- */
export function FilterBar({ searchQuery, onSearchQueryChange, filterStatus, onFilterStatusChange, showPast, onTogglePast }: {
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  filterStatus: string;
  onFilterStatusChange: (s: string) => void;
  showPast: boolean;
  onTogglePast: () => void;
}) {
  const statuses = ['all', 'pending', 'confirmed', 'completed', 'no_show', 'cancelled', 'expired', 'rejected'];
  const statusLabel = (status: string) => status === 'all' ? 'Todos' : STATUS_LABELS[status as keyof typeof STATUS_LABELS] ?? status;

  const [filterOpen, setFilterOpen] = React.useState(false);
  const ddRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!filterOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (ddRef.current && !ddRef.current.contains(e.target as Node)) setFilterOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFilterOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [filterOpen]);

  const closeAndPick = (status: string) => {
    onFilterStatusChange(status);
    setFilterOpen(false);
  };

  const searchBox = (
    <div className="relative flex-1 min-w-0">
      <svg
        aria-hidden="true"
        width="17"
        height="17"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        style={{ position: 'absolute', left: 13, top: '50%', transform: 'translateY(-50%)', color: 'var(--ap-muted)', pointerEvents: 'none' }}
      >
        <circle cx="11" cy="11" r="8" />
        <path d="M21 21l-4.35-4.35" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        value={searchQuery}
        onChange={(e) => onSearchQueryChange(e.target.value)}
        placeholder="Buscar cliente o servicio…"
        aria-label="Buscar cliente o servicio"
        className="ap-search"
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-3">
      {/* Desktop: search + past toggle */}
      <div className="hidden sm:flex gap-2 sm:items-center">
        {searchBox}
        <PastToggle showPast={showPast} onToggle={onTogglePast} />
      </div>

      {/* Mobile: filter dropdown + search, side by side */}
      <div className="flex sm:hidden items-center gap-2">
        <div ref={ddRef} className="ap-filter-dd shrink-0" data-open={filterOpen ? 'true' : undefined}>
          <button
            type="button"
            className="ap-filter-dd-btn"
            aria-haspopup="listbox"
            aria-expanded={filterOpen}
            aria-label="Filtrar por estado"
            onClick={() => setFilterOpen((v) => !v)}
          >
            <span className="ap-filter-dd-btn-text">{statusLabel(filterStatus)}</span>
            <svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="ap-filter-dd-chev">
              <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {filterOpen && (
            <ul className="ap-filter-dd-list" role="listbox" aria-label="Filtrar por estado">
              {statuses.map((status) => {
                const active = filterStatus === status;
                return (
                  <li key={status} role="presentation">
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      className="ap-filter-dd-item"
                      onClick={() => closeAndPick(status)}
                    >
                      <span>{statusLabel(status)}</span>
                      <svg className="ap-filter-dd-check" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
                        <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        {searchBox}
      </div>

      {/* Desktop: status chips */}
      <div className="hidden sm:flex gap-2 overflow-x-auto ap-no-scrollbar pb-0.5 sm:flex-wrap" role="group" aria-label="Filtrar por estado">
        {statuses.map((status) => {
          const active = filterStatus === status;
          return (
            <button key={status} data-active={active} onClick={() => onFilterStatusChange(status)} className="ap-chip" aria-pressed={active}>
              {statusLabel(status)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
