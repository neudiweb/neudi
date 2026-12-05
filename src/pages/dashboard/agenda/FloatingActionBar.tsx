import * as React from 'react';
import { addDaysToDate } from '@/utils/dateTime';
import { PastToggle } from './shared';

/**
 * Floating quick-actions bar for the agenda.
 *
 * While the page header (title, holidays, view selector, day nav) is
 * visible the bar stays hidden; once it scrolls out of the viewport the
 * bar slides in so the day stepper, the "Solo futuros" switch and the
 * "Agregar turno" CTA remain one tap away. Bottom bar on mobile,
 * top floating pill from `sm` up. An invisible sentinel rendered right
 * after the header controls drives the visibility via IntersectionObserver.
 */
export function FloatingActionBar({ selectedDate, todayStr, bizTimezone, onSelectedDateChange, showPast, onTogglePast, onAddAppointment }: {
  selectedDate: string;
  todayStr: string;
  bizTimezone: string;
  onSelectedDateChange: (date: string) => void;
  showPast: boolean;
  onTogglePast: () => void;
  onAddAppointment: () => void;
}) {
  const [visible, setVisible] = React.useState(false);
  const sentinelRef = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    const el = sentinelRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(!entry.isIntersecting && entry.boundingClientRect.top < 0),
      { threshold: 0 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const stepDay = (delta: number) => onSelectedDateChange(addDaysToDate(selectedDate, delta, bizTimezone));
  // "sáb, 5 dic" -> "Sáb 5 dic" (compact, no comma, lowercase month)
  const dayLabel = new Date(selectedDate + 'T00:00:00')
    .toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric', month: 'short' })
    .replace(',', '')
    .replace(/^./, (c) => c.toUpperCase());

  return (
    <>
      {/* Sentinel: height 0, sits after the header controls */}
      <span ref={sentinelRef} aria-hidden="true" style={{ display: 'block', height: 0 }} />

      <div className="ap-floatbar" data-show={visible} role="toolbar" aria-label="Acciones rápidas de la agenda">
        <div className="ap-floatbar-day" role="group" aria-label="Día seleccionado">
          <button onClick={() => stepDay(-1)} className="ap-navbtn" aria-label="Día anterior">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          <button
            onClick={() => onSelectedDateChange(todayStr)}
            className="ap-floatbar-day-label"
            title="Ir a hoy"
          >
            {dayLabel}
          </button>
          <button onClick={() => stepDay(1)} className="ap-navbtn" aria-label="Día siguiente">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <path d="M9 18l6-6-6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        </div>

        <div className="ap-floatbar-sw">
          <PastToggle showPast={showPast} onToggle={onTogglePast} />
        </div>

        <button onClick={onAddAppointment} className="ap-cta" style={{ justifyContent: 'center' }}>
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
            <path d="M12 5v14M5 12h14" strokeLinecap="round" />
          </svg>
          <span className="ap-floatbar-cta-full">Agregar turno</span>
          <span className="ap-floatbar-cta-short">Turno</span>
        </button>
      </div>
    </>
  );
}