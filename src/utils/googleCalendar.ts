/**
 * Link plantilla de Google Calendar para precargar un turno como evento.
 *
 * No usa OAuth ni backend: el usuario ya tiene su cuenta de Google en el
 * navegador; al abrir el link, Google muestra el evento precargado y el
 * usuario aprieta "Guardar". `ctz` fija la zona horaria del negocio, así el
 * evento queda a la hora correcta aunque la cuenta de Google del usuario
 * esté en otra zona.
 *
 * Ojo: es una COPIA del turno. Si después se reagenda o cancela en Neudi,
 * el evento de Google sigue hasta que el usuario lo borre a mano.
 */

export interface GoogleCalendarEventInput {
  /** Título del evento (ej. "Juan Pérez — Corte"). */
  title: string;
  /** Fecha de inicio YYYY-MM-DD, en la zona horaria del negocio. */
  date: string;
  /** Hora de inicio HH:mm, en la zona horaria del negocio. */
  time: string;
  /** Hora de fin HH:mm, en la zona horaria del negocio. */
  endTime: string;
  /** Zona horaria del negocio (ej. America/Argentina/Buenos_Aires). */
  timeZone: string;
  /** Texto libre de descripción (opcional). */
  details?: string;
}

/** YYYY-MM-DD + HH:mm → YYYYMMDDTHHmmss (Google lo interpreta según ctz). */
function toCalendarStamp(date: string, time: string): string {
  const [y, m, d] = date.split('-');
  const [hh, mm] = time.split(':');
  return `${y}${m}${d}T${(hh ?? '00').padStart(2, '0')}${(mm ?? '00').padStart(2, '0')}00`;
}

export function buildGoogleCalendarUrl(event: GoogleCalendarEventInput): string {
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: event.title,
    dates: `${toCalendarStamp(event.date, event.time)}/${toCalendarStamp(event.date, event.endTime)}`,
    ctz: event.timeZone,
  });
  if (event.details) params.set('details', event.details);
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}