import * as React from 'react';
import type { AgendaAppointment } from '@/hooks/useAgendaData';
import { STATUS_LABELS } from '@/utils/status';
import { getTodayInTimezone } from '@/utils/dateTime';

/* ===============================================================
   Vertical & horizontal weekly grids — Agenda "Semanal".
   Sticky: day/hour headers, time gutter, now-line + live clock.
   Fully presentational: receives filtered appointments.
   =============================================================== */

/* ---------------- Time helpers ---------------- */
export function minutesOfDay(timeStr: string): number {
  const [h, m] = (timeStr || '00:00').split(':').map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return h * 60 + m;
}

export function formatHHMM(date: Date, timezone: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function useNow(timezone: string, intervalMs = 20000) {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  const time = formatHHMM(now, timezone);
  return { now, time, minutes: minutesOfDay(time) };
}

export function useIsMobile(breakpoint = 768) {
  const [isMobile, setIsMobile] = React.useState(
    () => window.innerWidth < breakpoint
  );
  React.useEffect(() => {
    const onResize = () => setIsMobile(window.innerWidth < breakpoint);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [breakpoint]);
  return isMobile;
}

/* ---------------- Week labels ---------------- */
export function shortWeekday(dateStr: string): string {
  const d = new Date(dateStr + 'T00:00:00');
  return d.toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', '');
}

export function dayNumber(dateStr: string): number {
  return new Date(dateStr + 'T00:00:00').getDate();
}

/* ---------------- Overlap helpers ---------------- */
export interface ColouredAppointment extends AgendaAppointment {
  /** Columna dentro de SU cluster de solapamiento (no del día entero). */
  _colIndex: number;
  /** Cantidad de columnas del cluster al que pertenece. */
  _colCount: number;
  /** Índice del cluster de solapamiento. */
  _cluster: number;
  /** Minuto del día en que arranca / termina el cluster (px por horas). */
  _clusterStartMin: number;
  _clusterEndMin: number;
}

/**
 * Asigna columnas POR CLUSTER de solapamiento (estilo Google Calendar):
 * los turnos que se pisan entre sí forman un cluster y reparten el ancho
 * dentro de ÉSE — un cluster de 8 turnos a las 10 no achica a los de las 15.
 */
export function computeOverlaps(appointments: AgendaAppointment[]): ColouredAppointment[] {
  if (appointments.length === 0) return [];
  const sorted = [...appointments].sort((a, b) => minutesOfDay(a.time) - minutesOfDay(b.time));

  const colOf = new Map<string, number>();
  const clusterOf = new Map<string, number>();
  const colEnds: number[][] = [];   // por cluster: fin de cada columna
  const clusterStart: number[] = []; // minuto de inicio de cada cluster
  const clusterEnd: number[] = [];   // minuto de fin (max) de cada cluster

  let cluster = -1;
  for (const apt of sorted) {
    const start = minutesOfDay(apt.time) / 60;
    const end = start + apt.totalDuration / 60;
    // ¿Nuevo cluster? Arranca después de que TODOS los del cluster actual terminaron.
    if (cluster < 0 || start >= (clusterEnd[cluster] ?? 0) / 60 - 0.01) {
      cluster += 1;
      clusterStart[cluster] = start * 60;
      clusterEnd[cluster] = end * 60;
      colEnds[cluster] = [];
    } else {
      clusterEnd[cluster] = Math.max(clusterEnd[cluster], end * 60);
    }
    clusterOf.set(apt.id, cluster);
    // Columna libre más temprana dentro del cluster.
    const ends = colEnds[cluster];
    let placed = false;
    for (let i = 0; i < ends.length; i++) {
      if (start >= ends[i] - 0.01) {
        colOf.set(apt.id, i);
        ends[i] = end;
        placed = true;
        break;
      }
    }
    if (!placed) {
      colOf.set(apt.id, ends.length);
      ends.push(end);
    }
  }

  return sorted.map((apt) => {
    const c = clusterOf.get(apt.id) ?? 0;
    return {
      ...apt,
      _colIndex: colOf.get(apt.id) ?? 0,
      _colCount: colEnds[c]?.length ?? 1,
      _cluster: c,
      _clusterStartMin: clusterStart[c] ?? 0,
      _clusterEndMin: clusterEnd[c] ?? 0,
    };
  });
}

export interface RowedAppointment extends AgendaAppointment {
  _rowIndex: number;
  _rowCount: number;
}

/** Assign each appointment a row (for horizontal grid). */
export function computeRows(appointments: AgendaAppointment[]): RowedAppointment[] {
  if (appointments.length === 0) return [];
  const sorted = [...appointments].sort((a, b) => minutesOfDay(a.time) - minutesOfDay(b.time));
  const lastEnd: number[] = [];
  const rowOf = new Map<string, number>();
  for (const apt of sorted) {
    const start = minutesOfDay(apt.time) / 60;
    const end = start + apt.totalDuration / 60;
    let placed = false;
    for (let i = 0; i < lastEnd.length; i++) {
      if (start >= lastEnd[i] - 0.01) {
        rowOf.set(apt.id, i);
        lastEnd[i] = end;
        placed = true;
        break;
      }
    }
    if (!placed) {
      rowOf.set(apt.id, lastEnd.length);
      lastEnd.push(end);
    }
  }
  return sorted.map((apt) => ({
    ...apt,
    _rowIndex: rowOf.get(apt.id) ?? 0,
    _rowCount: lastEnd.length,
  }));
}

/* ---------------- Status -> class ---------------- */
export function appointmentClass(status: string): string {
  switch (status) {
    case 'confirmed':
    case 'completed':
      return 'ap-appt-confirmed';
    case 'pending':
    case 'requires_deposit':
      return 'ap-appt-pending';
    case 'deposit_expired':
      return 'ap-appt-red';
    case 'rejected':
    case 'no_show':
      return 'ap-appt-red';
    case 'expired':
      return 'ap-appt-expired';
    default:
      return 'ap-appt-muted';
  }
}

/* ===============================================================
   Vertical grid
   =============================================================== */
interface VerticalWeekGridProps {
  dates: string[];
  filteredByDate: Record<string, AgendaAppointment[]>;
  calendarCountByDate: Record<string, number>;
  selectedDate: string;
  todayStr: string;
  onDateSelect: (date: string) => void;
  selectedAppointmentId: string | null;
  onOpenAppointment: (apt: AgendaAppointment) => void;
  bizTimezone: string;
  isMobile: boolean;
}

export function VerticalWeekGrid({
  dates,
  filteredByDate,
  calendarCountByDate,
  selectedDate,
  todayStr,
  onDateSelect,
  selectedAppointmentId,
  onOpenAppointment,
  bizTimezone,
  isMobile,
}: VerticalWeekGridProps) {
  const now = useNow(bizTimezone);
  const HOUR_HEIGHT = isMobile ? 44 : 56;
  const GUTTER = isMobile ? 46 : 58;
  const totalH = 24 * HOUR_HEIGHT;
  const gridTemplate = `${GUTTER}px repeat(${dates.length}, minmax(0, 1fr))`;
  const showNowLine = dates.includes(todayStr);
  const nowTop = (now.minutes / 60) * HOUR_HEIGHT;
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const overlayRef = React.useRef<HTMLDivElement | null>(null);

  /** Un cluster muestra hasta 3 columnas. Si tiene MÁS de 3 turnos, se ven
   *  solo 2 y el 3er lugar lo ocupa el chip "+N más" con el resto. */
  const MAX_SLOTS = 3;
  const VISIBLE_WITH_CHIP = 2;

  // Ancho real de un día (para decidir el contenido adaptativo de cada bloque)
  const [dayWidthPx, setDayWidthPx] = React.useState(0);
  React.useEffect(() => {
    const el = overlayRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0].contentRect.width;
      setDayWidthPx(w > 0 ? (w - GUTTER) / dates.length : 0);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [GUTTER, dates.length]);

  // Cluster con el popup "+N más" abierto (llave fecha:cluster)
  const [overflowOpen, setOverflowOpen] = React.useState<string | null>(null);

  // Auto-scroll so the current time is visible (page-level scroll)
  React.useEffect(() => {
    if (!showNowLine) return;
    const el = bodyRef.current;
    if (!el) return;
    const docTop = el.getBoundingClientRect().top + window.scrollY + nowTop;
    window.scrollTo({ top: Math.max(0, docTop - window.innerHeight * 0.25), behavior: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dates.join('|'), showNowLine]);

  return (
    <div className="ap-week-wrap" role="group" aria-label="Vista semanal vertical">
        {/* Sticky header: corner clock + day cells */}
        <div
          className="ap-week-head"
          style={{ gridTemplateColumns: gridTemplate }}
        >
          <div className="ap-week-corner">
            <span className="ap-week-corner-clock">{now.time}</span>
            <span className="ap-week-corner-label">Ahora</span>
          </div>
          {dates.map((date) => {
            const isToday = date === todayStr;
            const isSelected = date === selectedDate;
            const count = calendarCountByDate[date] || 0;
            return (
              <button
                key={date}
                type="button"
                className="ap-week-day"
                data-today={isToday ? 'true' : 'false'}
                data-selected={isSelected ? 'true' : 'false'}
                onClick={() => onDateSelect(date)}
                aria-pressed={isSelected}
                aria-label={`${shortWeekday(date)} ${dayNumber(date)}, ${count} turnos`}
              >
                <span className="ap-week-day-name">{shortWeekday(date)}</span>
                <span className="ap-week-day-num">{dayNumber(date)}</span>
                <span className="ap-week-day-badges">
                  {count > 0 && <span className="ap-week-day-count">{count}</span>}
                </span>
              </button>
            );
          })}
        </div>

        <div className="ap-week-body" ref={bodyRef} style={{ height: `${totalH}px` }}>
          {/* Hour rows */}
          <div className="ap-week-rows" style={{ gridTemplateColumns: gridTemplate, height: `${totalH}px` }}>
            {Array.from({ length: 24 }, (_, h) => (
              <React.Fragment key={h}>
                <div className="ap-week-gutter">
                  <span className="ap-week-gutter-num">{String(h).padStart(2, '0')}:00</span>
                  <span className="ap-week-gutter-tick" aria-hidden="true" />
                </div>
                {dates.map((date) => (
                  <div
                    key={date}
                    className="ap-week-cell"
                    data-today={date === todayStr ? 'true' : 'false'}
                    data-selected={date === selectedDate ? 'true' : 'false'}
                    style={{ height: `${HOUR_HEIGHT}px` }}
                    aria-hidden="true"
                  />
                ))}
              </React.Fragment>
            ))}
          </div>

          {/* Appointments overlay */}
          <div className="ap-week-overlay" ref={overlayRef} style={{ gridTemplateColumns: gridTemplate, height: `${totalH}px` }}>
            <div aria-hidden="true" />
            {dates.map((date) => {
              const placed = computeOverlaps(filteredByDate[date] || []);
              // Clusters con MÁS de 3 turnos: se ven 2 columnas y el chip
              // "+N más" ocupa el 3er lugar. Clusters de ≤3: se ven todos.
              const overflowing = new Set<number>();
              const hiddenByCluster = new Map<number, ColouredAppointment[]>();
              for (const a of placed) {
                if (a._colCount > MAX_SLOTS) overflowing.add(a._cluster);
              }
              for (const a of placed) {
                if (overflowing.has(a._cluster) && a._colIndex >= VISIBLE_WITH_CHIP) {
                  const arr = hiddenByCluster.get(a._cluster) ?? [];
                  arr.push(a);
                  hiddenByCluster.set(a._cluster, arr);
                }
              }
              const visible = placed.filter((a) => !overflowing.has(a._cluster) || a._colIndex < VISIBLE_WITH_CHIP);
              return (
                <div key={date} className="ap-week-apptcol">
                  {visible.map((apt) => {
                    const top = (minutesOfDay(apt.time) / 60) * HOUR_HEIGHT;
                    const height = Math.max((apt.totalDuration / 60) * HOUR_HEIGHT, isMobile ? 16 : 20);
                    // Clusters desborrados reparten el ancho en 3 slots
                    // (2 turnos + 1 chip); los demás, entre sus columnas.
                    const colsForWidth = overflowing.has(apt._cluster)
                      ? MAX_SLOTS
                      : apt._colCount;
                    const slotWidth = 100 / colsForWidth;
                    const left = apt._colIndex * slotWidth;
                    // Contenido adaptativo: columna angosta → solo la hora;
                    // diminuta → bloque liso (el aria-label sigue describiendo).
                    const slotPx = dayWidthPx > 0 ? dayWidthPx / colsForWidth : 999;
                    const compact = slotPx < 60;
                    const tiny = slotPx < 26;
                    const isSelected = selectedAppointmentId === apt.id;
                    return (
                      <button
                        key={apt.id}
                        type="button"
                        className={`ap-appt ${appointmentClass(apt.status)}${isSelected ? ' ap-appt-selected' : ''}`}
                        style={{
                          top: `${Math.max(top, 1)}px`,
                          height: `${height}px`,
                          left: `calc(${left}% + 2px)`,
                          width: `calc(${slotWidth}% - 4px)`,
                        }}
                        onClick={() => onOpenAppointment(apt)}
                        aria-label={`${apt.clientName}, ${apt.time}, ${STATUS_LABELS[apt.status]}`}
                      >
                        {!tiny && <span className="ap-appt-time">{apt.time}</span>}
                        {!compact && height >= 22 && <span className="ap-appt-name">{apt.clientName}</span>}
                      </button>
                    );
                  })}

                  {/* Chips "+N más" en el 3er slot de cada cluster desborrado.
                      Alto = rango horario de los turnos que guarda (mín. alto
                      de turno) para que se lea como un bloque más. */}
                  {[...hiddenByCluster.entries()].map(([clusterIdx, hidden]) => {
                    const anchor = placed.find((a) => a._cluster === clusterIdx);
                    if (!anchor) return null;
                    const startsMin = Math.min(...hidden.map((h) => minutesOfDay(h.time)));
                    const endsMin = Math.max(...hidden.map((h) => minutesOfDay(h.time) + h.totalDuration));
                    const chipTop = Math.max((startsMin / 60) * HOUR_HEIGHT + 1, 1);
                    const chipHeight = Math.max(((endsMin - startsMin) / 60) * HOUR_HEIGHT, isMobile ? 24 : 30);
                    const chipLeft = (VISIBLE_WITH_CHIP * 100) / MAX_SLOTS;
                    const open = overflowOpen === `${date}:${clusterIdx}`;
                    return (
                      <button
                        key={`more-${date}-${clusterIdx}`}
                        type="button"
                        className="ap-week-morechip"
                        style={{
                          top: `${chipTop}px`,
                          height: `${Math.min(chipHeight, totalH - chipTop - 2)}px`,
                          left: `calc(${chipLeft}% + 2px)`,
                          width: `calc(${100 / MAX_SLOTS}% - 4px)`,
                        }}
                        aria-expanded={open}
                        aria-label={`Ver ${hidden.length} turnos más a esta hora`}
                        onClick={() => setOverflowOpen(open ? null : `${date}:${clusterIdx}`)}
                      >
                        +{hidden.length} más
                      </button>
                    );
                  })}

                  {/* Popup con los turnos escondidos del cluster abierto */}
                  {overflowOpen?.startsWith(`${date}:`) && (() => {
                    const clusterIdx = Number(overflowOpen.split(':')[1]);
                    const hidden = hiddenByCluster.get(clusterIdx);
                    if (!hidden || hidden.length === 0) return null;
                    const anchor = placed.find((a) => a._cluster === clusterIdx);
                    const popTop = anchor ? Math.min((anchor._clusterStartMin / 60) * HOUR_HEIGHT + 22, totalH - 60) : 0;
                    return (
                      <>
                        {/* Backdrop invisible: clic afuera cierra el popup */}
                        <div className="fixed inset-0" style={{ zIndex: 29, pointerEvents: 'auto' }} onClick={() => setOverflowOpen(null)} />
                        <div
                          className="ap-week-overflow-pop"
                          style={{ top: `${Math.max(popTop, 4)}px`, left: 2 }}
                          role="dialog"
                          aria-label="Más turnos de este horario"
                        >
                          <p className="ap-week-overflow-title">Otros turnos</p>
                          {hidden.map((h) => (
                            <button
                              key={h.id}
                              type="button"
                              className="ap-week-overflow-item"
                              onClick={() => { setOverflowOpen(null); onOpenAppointment(h); }}
                            >
                              <span className={`ap-week-overflow-dot ${appointmentClass(h.status)}`} aria-hidden="true" />
                              <span className="ap-appt-time">{h.time}</span>
                              <span className="ap-week-overflow-name">{h.clientName}</span>
                            </button>
                          ))}
                        </div>
                      </>
                    );
                  })()}
                </div>
              );
            })}
          </div>

          {/* Now line */}
          {showNowLine && (
            <div className="ap-now-line" style={{ top: `${nowTop}px`, left: `${GUTTER}px`, right: '0px' }} aria-hidden="true">
              <span className="ap-now-dot" />
              <span className="ap-now-bubble">{now.time}</span>
            </div>
          )}
        </div>
    </div>
  );
}

/* ===============================================================
   Horizontal grid
   =============================================================== */
interface HorizontalWeekGridProps {
  dates: string[];
  filteredByDate: Record<string, AgendaAppointment[]>;
  calendarCountByDate: Record<string, number>;
  selectedDate: string;
  todayStr: string;
  onDateSelect: (date: string) => void;
  selectedAppointmentId: string | null;
  onOpenAppointment: (apt: AgendaAppointment) => void;
  bizTimezone: string;
  isMobile: boolean;
}

export function HorizontalWeekGrid({
  dates,
  filteredByDate,
  calendarCountByDate,
  selectedDate,
  todayStr,
  onDateSelect,
  selectedAppointmentId,
  onOpenAppointment,
  bizTimezone,
  isMobile,
}: HorizontalWeekGridProps) {
  const now = useNow(bizTimezone);
  const DAY_LABEL_WIDTH = isMobile ? 56 : 76;
  const APPT_ROW_HEIGHT = isMobile ? 30 : 22;
  const APPT_ROW_GAP = 4;
  const ROW_PAD = 8;
  const BASE_ROW_HEIGHT = isMobile ? 130 : 92;
  // Fixed hour width: every hour gets the same px width so the day axis
  // scrolls horizontally instead of compressing into a tiny track.
  const HOUR_PX = isMobile ? 56 : 78;
  const TRACK_WIDTH = HOUR_PX * 24;
  const INNER_WIDTH = DAY_LABEL_WIDTH + TRACK_WIDTH;

  const rows = React.useMemo(
    () =>
      dates.map((date) => {
        const appts = computeRows(filteredByDate[date] || []);
        const rowCount = Math.max(appts.length > 0 ? appts.reduce((m, a) => Math.max(m, a._rowCount), 1) : 1, 1);
        const contentH = appts.length === 0 ? 0 : rowCount * (APPT_ROW_HEIGHT + APPT_ROW_GAP) - APPT_ROW_GAP + ROW_PAD;
        const height = Math.max(BASE_ROW_HEIGHT, contentH);
        return { date, appts, rowCount, height };
      }),
    [dates, filteredByDate, APPT_ROW_HEIGHT, APPT_ROW_GAP, BASE_ROW_HEIGHT]
  );

  const totalH = rows.reduce((sum, r) => sum + r.height, 0);
  const showNowLine = dates.includes(todayStr);
  const todayIdx = rows.findIndex((r) => r.date === todayStr);
  const todayRowTop = todayIdx > 0 ? rows.slice(0, todayIdx).reduce((s, r) => s + r.height, 0) : 0;
  const bodyRef = React.useRef<HTMLDivElement | null>(null);
  const hoursRef = React.useRef<HTMLDivElement | null>(null);

  // Keep the sticky hour header in sync with the horizontal scroller
  const onHorizontalScroll = React.useCallback((e: React.UIEvent<HTMLDivElement>) => {
    const hours = hoursRef.current;
    if (hours) hours.style.transform = `translateX(${-e.currentTarget.scrollLeft}px)`;
  }, []);

  // Auto-scroll so the today row is visible (page-level scroll)
  React.useEffect(() => {
    if (todayIdx < 0) return;
    const el = bodyRef.current;
    if (!el) return;
    const docTop = el.getBoundingClientRect().top + window.scrollY + todayRowTop;
    window.scrollTo({ top: Math.max(0, docTop - window.innerHeight * 0.25), behavior: 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dates.join('|'), todayIdx, todayRowTop]);

  return (
    <div className="ap-hweek-wrap" role="group" aria-label="Vista semanal horizontal">
        {/* Hour header stays outside the scroller: the hour track translates
            horizontally in sync with the body, the corner stays pinned. */}
        <div className="ap-hweek-head">
          <div className="ap-hweek-corner">
            <span className="ap-week-corner-clock">{now.time}</span>
            <span className="ap-week-corner-label">Ahora</span>
          </div>
          <div className="ap-hweek-hours-viewport">
            <div className="ap-hweek-hours" ref={hoursRef} style={{ width: `${TRACK_WIDTH}px` }}>
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="ap-hweek-hour">
                  <span className="ap-hweek-hour-num">{String(h).padStart(2, '0')}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Day rows: horizontal-only scroller. Vertical overflow is clipped
            so the recuadro never scrolls vertically. */}
        <div className="ap-hweek-scroll" onScroll={onHorizontalScroll}>
        <div className="ap-hweek-body" ref={bodyRef} style={{ width: `${INNER_WIDTH}px` }}>
          {rows.map(({ date, appts, height }) => {
            const isToday = date === todayStr;
            const isSelected = date === selectedDate;
            const count = calendarCountByDate[date] || 0;
            return (
              <div
                key={date}
                className="ap-hweek-row"
                style={{
                  height: `${height}px`,
                  backgroundColor:
                    isSelected && isToday
                      ? 'color-mix(in srgb, var(--color-accent-fill) 16%, transparent)'
                      : isSelected
                        ? 'color-mix(in srgb, var(--color-accent-fill) 12%, transparent)'
                        : isToday
                          ? 'color-mix(in srgb, var(--color-accent-fill) 10%, transparent)'
                          : 'transparent',
                }}
              >
                {/* sticky day label */}
                <button
                  type="button"
                  className="ap-hweek-daylabel"
                  data-today={isToday ? 'true' : 'false'}
                  data-selected={isSelected ? 'true' : 'false'}
                  onClick={() => onDateSelect(date)}
                  aria-pressed={isSelected}
                  aria-label={`${shortWeekday(date)} ${dayNumber(date)}, ${count} turnos`}
                >
                  <span className="ap-hweek-daylabel-name">{shortWeekday(date)}</span>
                  <span className="ap-hweek-daylabel-num">{dayNumber(date)}</span>
                  <span className="ap-hweek-daylabel-badges">
                    {count > 0 && <span className="ap-hweek-daylabel-count">{count}</span>}
                  </span>
                </button>

                <div className="ap-hweek-track">
                  {/* hour hairlines */}
                  {Array.from({ length: 24 }, (_, h) => (
                    <div
                      key={`line-${h}`}
                      className="ap-hweek-hourline"
                      style={{ left: `${h * HOUR_PX}px` }}
                    />
                  ))}

                  {/* appointments */}
                  {appts.map((apt) => {
                    const start = minutesOfDay(apt.time) / 60;
                    const top = 4 + apt._rowIndex * (APPT_ROW_HEIGHT + APPT_ROW_GAP);
                    const isSel = selectedAppointmentId === apt.id;
                    return (
                      <button
                        key={apt.id}
                        type="button"
                        className={`ap-hweek-appt ${appointmentClass(apt.status)}${isSel ? ' ap-appt-selected' : ''}`}
                        style={{ left: `${start * HOUR_PX}px`, top: `${top}px`, width: `max(30px, ${(apt.totalDuration / 60) * HOUR_PX}px)`, height: `${APPT_ROW_HEIGHT}px` }}
                        onClick={() => onOpenAppointment(apt)}
                        aria-label={`${apt.clientName}, ${apt.time}, ${STATUS_LABELS[apt.status]}`}
                      >
                        <span className="ap-hweek-appt-name">{apt.clientName}</span>
                        {!isMobile && (
                          <span className="ap-hweek-appt-time">{apt.time}</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          {/* Now line */}
          {showNowLine && (
            <div
              className="ap-hweek-nownline"
              style={{ left: `${DAY_LABEL_WIDTH + (now.minutes / 60) * HOUR_PX}px`, height: `${totalH}px` }}
              aria-hidden="true"
            />
          )}
        </div>
        </div>
    </div>
  );
}
