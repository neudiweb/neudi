import * as React from 'react';
import { useUpcomingHoliday } from '@/hooks/useUpcomingHoliday';
import { parseLocalDate, BUSINESS_TIMEZONE } from '@/utils/dateTime';

const DAY_NAMES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MONTH_NAMES = [
  'ene', 'feb', 'mar', 'abr', 'may', 'jun',
  'jul', 'ago', 'sep', 'oct', 'nov', 'dic',
];

/**
 * Franja mínima con los próximos 2 feriados.
 * Visible en todas las vistas del calendario.
 */
export function HolidaysStrip() {
  const { holidays, loading } = useUpcomingHoliday();

  if (loading || holidays.length === 0) return null;

  const display = holidays.slice(0, 2);

  return (
    <div className="ap-holidays" role="status" aria-label="Próximos feriados">
      <span className="ap-holidays-label">Feriados próximos</span>
      {display.map((holiday) => {
        const date = parseLocalDate(holiday.date, BUSINESS_TIMEZONE);
        return (
          <span key={holiday.date} className="ap-holidays-chip">
            <span className="ap-holidays-date">
              {DAY_NAMES[date.getDay()]} {date.getDate()} {MONTH_NAMES[date.getMonth()]}
            </span>
            <span className="ap-holidays-name">{holiday.name}</span>
          </span>
        );
      })}
    </div>
  );
}
