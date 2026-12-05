import * as React from 'react';

const DAY_LABELS = ['lu', 'ma', 'mi', 'ju', 'vi', 'sá', 'do'];
const MONTH_NAMES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function parseYMD(s: string): { y: number; m: number; d: number } {
  const [y, m, d] = s.split('-').map(Number);
  return { y, m, d };
}

function toYMD(y: number, m: number, d: number): string {
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Selector de fecha propio (reemplaza al input date nativo del navegador,
 * que se ve distinto en cada plataforma). Se abre como popover debajo del
 * botón, con grilla mensual, navegación de meses y atajo "Hoy".
 *
 * - `min`: día mínimo selectable (formato YYYY-MM-DD); los anteriores se
 *   muestran deshabilitados.
 * - `today`: día de hoy para resaltarlo (formato YYYY-MM-DD).
 */
export function CalendarPicker({
  value,
  onChange,
  min,
  today,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  min?: string;
  today?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = React.useState(false);
  const rootRef = React.useRef<HTMLDivElement>(null);

  const [view, setView] = React.useState<{ y: number; m: number }>(() => {
    const base = value || min;
    if (base) {
      const { y, m } = parseYMD(base);
      return { y, m };
    }
    const now = new Date();
    return { y: now.getFullYear(), m: now.getMonth() + 1 };
  });

  // Si la fecha cambia desde afuera, sincronizar el mes visible.
  React.useEffect(() => {
    if (!value) return;
    const { y, m } = parseYMD(value);
    setView((v) => (v.y === y && v.m === m ? v : { y, m }));
  }, [value]);

  // Cerrar con click afuera o Escape.
  React.useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const daysInMonth = new Date(view.y, view.m, 0).getDate();
  // Lunes = primera columna (getDay: domingo = 0).
  const firstWeekday = (new Date(view.y, view.m - 1, 1).getDay() + 6) % 7;
  const minYM = min ? parseYMD(min) : null;
  const prevDisabled = !!minYM && (view.y < minYM.y || (view.y === minYM.y && view.m <= minYM.m));

  const cells: Array<number | null> = [
    ...Array.from({ length: firstWeekday }, () => null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1),
  ];
  while (cells.length % 7 !== 0) cells.push(null);

  const changeMonth = (delta: number) => {
    setView((v) => {
      const total = v.m - 1 + delta;
      return { y: v.y + Math.floor(total / 12), m: (total % 12 + 12) % 12 + 1 };
    });
  };

  const label = value
    ? new Date(parseYMD(value).y, parseYMD(value).m - 1, parseYMD(value).d).toLocaleDateString('es-AR', {
        weekday: 'short',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      })
    : 'Elegir fecha';

  return (
    <div className="relative" ref={rootRef}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        disabled={disabled}
        aria-haspopup="dialog"
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 rounded-xl border border-[var(--ed-hairline)] bg-[var(--ed-surface)] px-4 py-2.5 text-sm font-semibold text-[var(--ed-ink)] transition-colors hover:border-[var(--ed-ink-soft)] disabled:opacity-50"
      >
        <span className={value ? '' : 'text-[var(--ed-muted)] font-medium'}>{label}</span>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" className="shrink-0 text-[var(--ed-muted)]" aria-hidden="true">
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" strokeLinecap="round" />
        </svg>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Elegir fecha"
          className="absolute z-30 mt-2 w-72 rounded-2xl border border-[var(--ed-hairline)] bg-[var(--ed-surface)] shadow-2xl p-3 ed-fade-in"
        >
          {/* Header: mes + navegación */}
          <div className="flex items-center justify-between mb-2">
            <button
              type="button"
              onClick={() => changeMonth(-1)}
              disabled={prevDisabled}
              aria-label="Mes anterior"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ed-muted)] transition-colors hover:bg-[var(--ed-surface-hover)] hover:text-[var(--ed-ink)] disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
            <p className="text-sm font-bold text-[var(--ed-ink)] capitalize">
              {MONTH_NAMES[view.m - 1]} {view.y}
            </p>
            <button
              type="button"
              onClick={() => changeMonth(1)}
              aria-label="Mes siguiente"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ed-muted)] transition-colors hover:bg-[var(--ed-surface-hover)] hover:text-[var(--ed-ink)]"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M9 6l6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>

          {/* Grilla */}
          <div className="grid grid-cols-7 gap-0.5">
            {DAY_LABELS.map((d) => (
              <span key={d} className="h-7 flex items-center justify-center text-[10px] font-bold uppercase tracking-wider text-[var(--ed-muted)]">
                {d}
              </span>
            ))}
            {cells.map((day, i) => {
              if (day === null) return <span key={`empty-${i}`} />;
              const ymd = toYMD(view.y, view.m, day);
              const isPast = !!min && ymd < min;
              const isSelected = ymd === value;
              const isToday = !!today && ymd === today;
              return (
                <button
                  key={ymd}
                  type="button"
                  disabled={isPast}
                  onClick={() => {
                    onChange(ymd);
                    setOpen(false);
                  }}
                  className={`h-9 rounded-lg text-[13px] font-semibold transition-all duration-150 ${
                    isSelected
                      ? 'bg-[var(--ed-ink)] text-[var(--ed-paper)] shadow-md'
                      : isPast
                      ? 'text-[var(--ed-muted)] opacity-35 cursor-not-allowed'
                      : 'text-[var(--ed-ink)] hover:bg-[var(--ed-surface-hover)] hover:scale-105 active:scale-95'
                  } ${isToday && !isSelected ? 'ring-1 ring-inset ring-[var(--color-accent-fill)]' : ''}`}
                >
                  {day}
                </button>
              );
            })}
          </div>

          {/* Footer */}
          {today && (!min || today >= min) && (
            <div className="mt-2 pt-2 border-t border-[var(--ed-hairline)]">
              <button
                type="button"
                onClick={() => {
                  onChange(today);
                  setOpen(false);
                }}
                className="w-full py-1.5 rounded-lg text-xs font-bold text-[var(--color-accent-ink)] transition-colors hover:bg-[var(--ed-surface-hover)]"
              >
                Hoy
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}