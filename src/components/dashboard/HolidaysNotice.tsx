import * as React from 'react';
import { useUpcomingHoliday } from '@/hooks/useUpcomingHoliday';
import { parseLocalDate, BUSINESS_TIMEZONE } from '@/utils/dateTime';

const DAY_NAMES = [
  'Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado',
];
const MONTH_NAMES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

export function HolidaysNotice() {
  const { holidays, loading } = useUpcomingHoliday();

  if (loading || holidays.length === 0) return null;

  return (
    <div
      className="mb-6 px-5 py-4"
      style={{
        borderRadius: '1.25rem',
        border: '1px solid color-mix(in srgb, var(--color-accent-fill) 28%, transparent)',
        background: 'var(--ed-accent-tint)',
        boxShadow: 'var(--ed-shadow-sm)',
      }}
    >
      <div className="grid grid-cols-3 gap-3">
        {holidays.map((holiday, idx) => {
          const date = parseLocalDate(holiday.date, BUSINESS_TIMEZONE);
          const dayName = DAY_NAMES[date.getDay()];
          const day = date.getDate();
          const month = MONTH_NAMES[date.getMonth()];

          return (
            <div key={idx} className="flex flex-col items-center gap-1.5">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold"
                style={{
                  background: 'linear-gradient(145deg, var(--color-accent-600), var(--color-accent-800))',
                  color: '#fff',
                  boxShadow: 'var(--ed-shadow-sm)',
                  fontFamily: 'var(--ed-font-display)',
                }}
              >
                {day}
              </span>
              <div className="text-center">
                <p className="text-xs font-semibold leading-tight" style={{ color: 'var(--ed-ink)' }}>
                  {dayName} {day} de {month}
                </p>
                <p className="text-[11px] leading-tight mt-0.5" style={{ color: 'var(--color-accent-ink)' }}>
                  {holiday.name}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
