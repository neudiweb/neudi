import * as React from 'react';
import { Input } from '@/components/ui/Input';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';
import { supabase } from '@/lib/supabase';
import { rescheduleAppointment, getAvailableSlots } from '@/services/appointmentService';
import { getTodayInTimezone } from '@/utils/dateTime';
import { useHolidayBlock } from '@/hooks/useHolidayBlock';
import type { SelectedAppointment } from '@/types/index';

interface RescheduleModalProps {
  appointment: SelectedAppointment;
  initialDate: string;
  initialTime: string;
  businessSlug: string;
  bizTimezone: string;
  onClose: () => void;
  onSaved: () => void;
  onError: (message: string) => void;
}

export function RescheduleModal({
  appointment,
  initialDate,
  initialTime,
  businessSlug,
  bizTimezone,
  onClose,
  onSaved,
  onError,
}: RescheduleModalProps) {
  // System back gesture closes this dialog (it stacks over AppointmentModal).
  useModalBackGesture(true, onClose);

  const [rescheduleDate, setRescheduleDate] = React.useState(initialDate);
  const [rescheduleTime, setRescheduleTime] = React.useState(initialTime);
  const [rescheduleSlots, setRescheduleSlots] = React.useState<Array<{ time: string; available: boolean }>>([]);
  const [rescheduleLoadingSlots, setRescheduleLoadingSlots] = React.useState(false);
  const [rescheduling, setRescheduling] = React.useState(false);

  // Feriados: si el negocio los tiene bloqueados, no se puede reagendar a ese día.
  const { blockHolidays, isHoliday } = useHolidayBlock(businessSlug);
  const isHolidayBlocked = Boolean(rescheduleDate) && blockHolidays && isHoliday(rescheduleDate);

  const fetchRescheduleSlots = React.useCallback(async (date: string, serviceIds: string[], excludeId?: string, totalDuration?: number) => {
    if (!businessSlug || serviceIds.length === 0 || !date) return;
    setRescheduleLoadingSlots(true);
    try {
      const slots = await getAvailableSlots(businessSlug, serviceIds ?? [], date, excludeId ? [excludeId] : undefined, totalDuration);
      setRescheduleSlots(slots);
    } catch (e) {
      console.error('Error fetching reschedule slots:', e);
      setRescheduleSlots([]);
    } finally {
      setRescheduleLoadingSlots(false);
    }
  }, [businessSlug]);

  const handleReschedule = async () => {
    if (!appointment || !rescheduleDate || !rescheduleTime || !businessSlug) return;
    if (blockHolidays && isHoliday(rescheduleDate)) {
      onError('Este día es feriado y está bloqueado para turnos. Podés desactivarlo en Configuración → Agenda.');
      return;
    }

    setRescheduling(true);
    try {
      const result = await rescheduleAppointment({
        appointmentId: appointment.id,
        businessSlug,
        date: rescheduleDate,
        time: rescheduleTime,
      });

      if (!result.success) {
        onError(result.error || 'Error al reagendar el turno.');
        return;
      }

      onSaved();
    } catch (e) {
      console.error('Error rescheduling appointment:', e);
      onError('Error al reagendar el turno. Intentá de nuevo.');
    } finally {
      setRescheduling(false);
    }
  };

  React.useEffect(() => {
    if (rescheduleDate && appointment) {
      (async () => {
        try {
          const { data: aptData } = await supabase
            .from('appointments')
            .select('appointment_services:appointment_services(service_id, duration_minutes)')
            .eq('id', appointment.id)
            .single() as { data: { appointment_services?: Array<{ service_id: string; duration_minutes: number }> } | null; error: unknown };

          const serviceIds = aptData?.appointment_services?.map(s => s.service_id) || [];
          const totalDuration = aptData?.appointment_services?.reduce((sum, s) => sum + (s.duration_minutes || 0), 0) || 30;

          if (serviceIds.length > 0) {
            fetchRescheduleSlots(rescheduleDate, serviceIds, appointment.id, totalDuration);
          } else {
            fetchRescheduleSlots(rescheduleDate, [], undefined, totalDuration);
          }
        } catch (e) {
          console.error('Error fetching reschedule services:', e);
        }
      })();
    }
  }, [rescheduleDate, appointment?.id, fetchRescheduleSlots]);

  // Los horarios de hoy que ya empezaron no se muestran (la BD también los rechaza).
  const isToday = rescheduleDate === getTodayInTimezone(bizTimezone);
  let nowHM = '00:00';
  if (isToday) {
    try {
      nowHM = new Intl.DateTimeFormat('en-GB', {
        timeZone: bizTimezone,
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date());
    } catch {
      nowHM = '00:00';
    }
  }
  const visibleSlots = isToday ? rescheduleSlots.filter((s) => s.time > nowHM) : rescheduleSlots;

  return (
        <Modal
      shellClassName="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      backdropClassName="absolute inset-0 bg-black/40 backdrop-blur-sm"
      onBackdropClick={onClose}
      panelClassName="relative w-full max-w-lg bg-[var(--ed-surface)] shadow-2xl rounded-2xl overflow-hidden border border-[var(--ed-hairline)]"
    >
        {/* Header */}
        <div className="px-6 py-4 border-b border-[var(--ed-hairline)] flex items-center justify-between">
          <h2 className="text-base font-semibold text-[var(--ed-ink)]">Reagendar turno</h2>
          <button
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-[var(--ed-surface-hover)] text-[var(--ed-muted)] transition-colors"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {/* Current appointment info */}
        <div className="px-6 py-3 bg-[var(--ed-paper-deep)] border-b border-[var(--ed-hairline)]">
          <p className="text-xs font-semibold uppercase tracking-wider text-[var(--ed-muted)] mb-1">Turno actual</p>
          <div className="flex items-center gap-2 text-sm flex-wrap">
            <span className="font-semibold text-[var(--ed-ink)]">{appointment.clientName}</span>
            <span className="text-[var(--ed-muted)]">·</span>
            <span className="text-[var(--ed-muted)]">{appointment.serviceNames}</span>
            <span className="text-[var(--ed-muted)]">·</span>
            <span className="text-[var(--ed-muted)]">{appointment.date} a las {appointment.time}</span>
          </div>
        </div>

        {/* Form */}
        <div className="p-6 space-y-4 max-h-[50vh] overflow-y-auto">
          {/* New date */}
          <div>
            <label className="block text-sm font-semibold text-[var(--ed-ink)] mb-2">Nueva fecha *</label>
            <Input
              type="date"
              value={rescheduleDate}
              onChange={(e) => setRescheduleDate(e.target.value)}
              min={getTodayInTimezone(bizTimezone)}
              className="rounded-xl"
            />
          </div>

          {/* New time */}
          <div>
            <label className="block text-sm font-semibold text-[var(--ed-ink)] mb-2">Nuevo horario *</label>
            {isHolidayBlocked ? (
              <p
                className="text-xs font-semibold py-2.5 px-3 rounded-xl"
                style={{
                  color: 'var(--ed-danger, #e11d48)',
                  background: 'color-mix(in srgb, #e11d48 8%, transparent)',
                }}
              >
                Este día es feriado y está bloqueado para turnos. Podés desactivarlo en Configuración → Agenda.
              </p>
            ) : rescheduleLoadingSlots ? (
              <p className="text-xs text-[var(--ed-muted)] py-2">Cargando horarios...</p>
            ) : visibleSlots.length === 0 ? (
              <p className="text-xs text-[var(--ed-muted)] py-2">No hay horarios disponibles para esta fecha.</p>
            ) : (
              <div className="grid grid-cols-4 gap-2 max-h-40 overflow-y-auto">
                {visibleSlots.map((slot) => (
                  <button
                    key={slot.time}
                    onClick={() => setRescheduleTime(slot.time)}
                    className={`px-3 py-2.5 rounded-xl text-sm font-semibold transition-all duration-200 hover:scale-105 active:scale-95 ${
                      rescheduleTime === slot.time
                        ? 'bg-[var(--ed-ink)] text-[var(--ed-paper)] shadow-md'
                        : slot.available
                        ? 'bg-[var(--ed-surface)] border border-[var(--ed-hairline)] text-[var(--ed-ink)] hover:border-[var(--ed-ink-soft)]'
                        : 'bg-[var(--ed-paper-deep)] border border-[var(--ed-hairline-soft)] text-[var(--ed-muted)] cursor-not-allowed opacity-50'
                    }`}
                    disabled={!slot.available}
                  >
                    {slot.time}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[var(--ed-hairline)] flex justify-end gap-3">
          <button
            onClick={onClose}
            className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-[var(--ed-surface)] border border-[var(--ed-hairline)] text-[var(--ed-ink)] hover:bg-[var(--ed-surface-hover)] transition-all duration-200"
          >
            Cancelar
          </button>
          <button
            onClick={handleReschedule}
            disabled={!rescheduleDate || !rescheduleTime || rescheduling || isHolidayBlocked}
            className="px-5 py-2.5 rounded-xl text-sm font-semibold bg-[var(--ed-ink)] text-[var(--ed-paper)] shadow-md hover:shadow-lg transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:shadow-md"
          >
            {rescheduling ? 'Reagendando...' : 'Confirmar reagendamiento'}
          </button>
        </div>
    </Modal>
  );
}
