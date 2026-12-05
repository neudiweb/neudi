import * as React from 'react';
import { Modal } from '@/components/ui/Modal';
import { formatDate } from '@/utils/dateTime';
import type { AppointmentStatusLower, SelectedAppointment } from '@/types/index';
import { ApStatusBadge } from './shared';

interface AppointmentModalProps {
  appointment: SelectedAppointment;
  bizTimezone: string;
  onClose: () => void;
  onReschedule: (appointment: SelectedAppointment) => void;
  onUpdateStatus: (id: string, status: AppointmentStatusLower) => void;
}

/**
 * Appointment detail modal (Agenda) — bottom-anchored sheet on mobile
 * (drag the handle down to dismiss), centered dialog on desktop. Styled
 * exclusively with the --ap-* / --color-accent-* tokens, so it adapts to
 * every app theme (pastel/armonioso × claro/oscuro).
 */
export function AppointmentModal({
  appointment,
  bizTimezone,
  onClose: onCloseProp,
  onReschedule,
  onUpdateStatus,
}: AppointmentModalProps) {
  // Close from the UI (X, backdrop, ESC, action buttons): first pop the
  // history entry registered on mount (see the popstate effect below),
  // then close. This keeps the back stack in sync no matter how the
  // modal is dismissed.
  const onClose = React.useCallback(() => {
    window.history.back();
    onCloseProp();
  }, [onCloseProp]);

  // Make the system "back" gesture (Android back button / iOS edge swipe)
  // close the modal instead of leaving the app: register an entry in the
  // browser history while the modal is open, and close on pop.
  React.useEffect(() => {
    // Guard against double-push (StrictMode remounts / effect re-runs).
    if (window.history.state?.apModal !== 'appointment') {
      window.history.pushState({ apModal: 'appointment' }, '');
    }
    const onPop = () => {
      // A stacked dialog (RescheduleModal) takes priority; re-register
      // the entry so the back stack stays consistent.
      if (document.querySelectorAll('[role="dialog"]').length > 1) {
        window.history.pushState({ apModal: 'appointment' }, '');
        return;
      }
      onCloseProp();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [onCloseProp]);
  const closeBtnRef = React.useRef<HTMLButtonElement>(null);
  const topRef = React.useRef<HTMLDivElement>(null);

  // Swipe-down-to-dismiss (bottom sheet on mobile): drag the handle/top
  // bar downward while the panel is scrolled to its very top; release past
  // the threshold closes, otherwise it snaps back.
  React.useEffect(() => {
    const top = topRef.current;
    const panel = top?.closest<HTMLElement>('.ap-modal-panel');
    if (!top || !panel) return;

    let startY = 0;
    let delta = 0;
    let dragging = false;

    const onTouchStart = (e: TouchEvent) => {
      // Don't fight the panel's own scroll: only arm at the very top.
      if (panel.scrollTop > 0) return;
      dragging = true;
      delta = 0;
      startY = e.touches[0].clientY;
      panel.style.transition = 'none';
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!dragging) return;
      // Block the panel's scroll while dragging the sheet itself.
      if (e.cancelable) e.preventDefault();
      delta = Math.max(0, e.touches[0].clientY - startY);
      panel.style.transform = `translateY(${delta}px)`;
    };
    const onTouchEnd = () => {
      if (!dragging) return;
      dragging = false;
      panel.style.transition = 'transform 0.22s cubic-bezier(0.21, 0.9, 0.27, 1)';
      if (delta > 96) onClose();
      else panel.style.transform = '';
    };

    top.addEventListener('touchstart', onTouchStart, { passive: true });
    top.addEventListener('touchmove', onTouchMove, { passive: false });
    top.addEventListener('touchend', onTouchEnd);
    top.addEventListener('touchcancel', onTouchEnd);
    return () => {
      top.removeEventListener('touchstart', onTouchStart);
      top.removeEventListener('touchmove', onTouchMove);
      top.removeEventListener('touchend', onTouchEnd);
      top.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [onClose]);

  // Close on ESC (only while this is the topmost dialog), lock the page
  // scroll behind the modal, and move focus in — and back out — of it.
  React.useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Another dialog is stacked on top (e.g. RescheduleModal): let it win.
      if (document.querySelectorAll('[role="dialog"]').length > 1) return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      previouslyFocused?.focus();
    };
  }, [onClose]);

  const phone = (appointment.clientPhone || '').replace(/[^0-9+]/g, '');
  const whatsappMessage = `Hola ${appointment.clientName}, recordá que el día ${formatDate(appointment.date, bizTimezone)} a las ${appointment.time} tenés turno para: ${appointment.serviceNames}. ¡Te esperamos!`;
  const whatsappHref = `https://wa.me/${phone}?text=${encodeURIComponent(whatsappMessage)}`;

  return (
    <Modal
      shellClassName="ap-modal-shell"
      backdropClassName="ap-modal-backdrop"
      panelClassName="ap-modal-panel"
      onBackdropClick={onClose}
      role="dialog"
      ariaModal
      ariaLabelledby="ap-modal-title"
      testId="appointment-modal"
    >
      {/* Sticky top: grab handle (mobile drag-to-dismiss) + title + close */}
      <div className="ap-modal-top" ref={topRef}>
        <div className="ap-modal-handle" aria-hidden="true" />
        <div className="ap-modal-head">
          <div>
            <p className="ap-kicker" style={{ fontSize: 9 }}>Detalle</p>
            <h2 id="ap-modal-title" className="ap-display" style={{ fontSize: 20, color: 'var(--ap-ink)' }}>Turno</h2>
          </div>
          <button
            ref={closeBtnRef}
            onClick={() => onClose()}
            aria-label="Cerrar detalle"
            className="ap-navbtn"
            style={{ width: 38, height: 38 }}
          >
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
            </svg>
          </button>
        </div>
      </div>

      <div className="ap-modal-body">
        {/* Client info */}
        <div className="ap-card" style={{ padding: '16px', display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            aria-hidden="true"
            style={{
              width: 48, height: 48, borderRadius: 14, flexShrink: 0,
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              background: 'linear-gradient(135deg, var(--color-accent-500), var(--color-accent-700))',
              color: '#fff', fontSize: 20, fontWeight: 700,
            }}
          >
            {appointment.clientName.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0">
            <p style={{ fontWeight: 700, fontSize: 17, color: 'var(--ap-ink)', lineHeight: 1.2 }} className="truncate">{appointment.clientName}</p>
            <div className="flex items-center gap-2 mt-1">
              <a href={`tel:${appointment.clientPhone}`} style={{ fontSize: 13, color: 'var(--ap-muted)', fontWeight: 500 }}>
                {appointment.clientPhone}
              </a>
              {phone && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Enviar WhatsApp"
                  aria-label="Enviar WhatsApp"
                  style={{ width: 28, height: 28, borderRadius: 8, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: 'color-mix(in srgb, var(--color-accent-500) 12%, transparent)', color: 'var(--color-accent-600)', flexShrink: 0 }}
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z"/>
                  </svg>
                </a>
              )}
            </div>
          </div>
        </div>

        {/* Time */}
        <div className="ap-card" style={{ padding: '16px' }}>
          <p className="ap-kicker" style={{ fontSize: 9, marginBottom: 10 }}>Horario</p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14 }}>
            <div style={{ textAlign: 'center' }}>
              <p className="ap-mono" style={{ fontSize: 24, fontWeight: 700, color: 'var(--ap-ink)', lineHeight: 1 }}>{appointment.time}</p>
              <p style={{ fontSize: 11, color: 'var(--ap-muted)', marginTop: 4 }}>Inicio</p>
            </div>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ color: 'var(--ap-muted)', flexShrink: 0 }} aria-hidden="true">
              <path d="M5 12h14" strokeLinecap="round" />
              <path d="M12 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <div style={{ textAlign: 'center' }}>
              <p className="ap-mono" style={{ fontSize: 24, fontWeight: 700, color: 'var(--ap-ink)', lineHeight: 1 }}>{appointment.endTime}</p>
              <p style={{ fontSize: 11, color: 'var(--ap-muted)', marginTop: 4 }}>Fin</p>
            </div>
          </div>
          <p style={{ textAlign: 'center', fontSize: 11, color: 'var(--ap-muted)', marginTop: 12, textTransform: 'capitalize' }}>
            {new Date(appointment.date + 'T00:00:00').toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'long' })}
          </p>
        </div>

        {/* Service info */}
        <div className="ap-card" style={{ padding: '16px' }}>
          <p className="ap-kicker" style={{ fontSize: 9, marginBottom: 8 }}>Servicios</p>
          {appointment.serviceDetails?.map((svc) => (
            <div key={svc.name} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '6px 0', fontSize: 14 }}>
              <span style={{ color: 'var(--ap-ink)' }}>{svc.name}</span>
              <span className="ap-mono" style={{ fontWeight: 600, color: 'var(--ap-ink)' }}>${svc.price.toLocaleString('es-AR')}</span>
            </div>
          ))}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--ap-hairline-soft)', fontSize: 14 }}>
            <span style={{ fontWeight: 700, color: 'var(--ap-ink)' }}>Total</span>
            <span className="ap-mono" style={{ fontWeight: 700, fontSize: 18, color: 'var(--ap-ink)' }}>
              ${appointment.totalPrice.toLocaleString('es-AR')}
            </span>
          </div>
          <div style={{ marginTop: 6, fontSize: 12, color: 'var(--ap-muted)' }}>
            {appointment.totalDuration} min
            {appointment.totalDuration >= 60 && ` (${Math.floor(appointment.totalDuration / 60)}h${appointment.totalDuration % 60 > 0 ? ` ${appointment.totalDuration % 60}m` : ''})`}
          </div>
        </div>

        {/* Status */}
        <div className="ap-card" style={{ padding: '14px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <p className="ap-kicker" style={{ fontSize: 9 }}>Estado</p>
          <ApStatusBadge status={appointment.status} />
        </div>

        {/* Actions */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 4 }}>
          {(appointment.status === 'pending' || appointment.status === 'confirmed') && (
            <button onClick={() => onReschedule(appointment)} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ display: 'inline', verticalAlign: '-2px', marginRight: 8 }} aria-hidden="true">
                <path d="M1 4v6v6M23 20v-6V4" />
                <path d="M5.63 20.21a8 8 0 0 1 0-11.71" />
                <path d="M18.37 20.21a8 8 0 0 0 0-11.71" />
                <path d="M7.59 7.59A8 8 0 0 1 16.41 7.59" />
                <path d="M16.41 16.41A8 8 0 0 1 7.59 16.41" />
              </svg>
              Reagendar turno
            </button>
          )}
          {(appointment.status === 'pending' || appointment.status === 'requires_deposit') && (
            <>
              <button onClick={() => { onUpdateStatus(appointment.id, 'confirmed'); onClose(); }} className="ap-cta" style={{ width: '100%', justifyContent: 'center', padding: '13px 18px', fontSize: 14 }}>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" style={{ marginRight: 8 }} aria-hidden="true">
                  <polyline points="20 6 9 17 4 12" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Confirmar turno
              </button>
              <button onClick={() => { onUpdateStatus(appointment.id, 'cancelled'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
                Cancelar turno
              </button>
            </>
          )}
          {appointment.status === 'confirmed' && (
            <>
              <button onClick={() => { onUpdateStatus(appointment.id, 'completed'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
                Marcar como completado
              </button>
              <button onClick={() => { onUpdateStatus(appointment.id, 'no_show'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
                Marcar como no asistió
              </button>
            </>
          )}
          {appointment.status === 'completed' && (
            <button onClick={() => { onUpdateStatus(appointment.id, 'no_show'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14, borderColor: 'rgba(244,63,94,0.4)', color: '#E11D48' }}>
              Marcar como no asistió
            </button>
          )}
          {appointment.status === 'no_show' && (
            <>
              <button onClick={() => { onUpdateStatus(appointment.id, 'confirmed'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
                Revertir a confirmado
              </button>
              <button onClick={() => { onUpdateStatus(appointment.id, 'completed'); onClose(); }} className="ap-today-btn" style={{ width: '100%', padding: '13px 18px', fontSize: 14 }}>
                Marcar como completado
              </button>
            </>
          )}
        </div>

        {/* Metadata */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 4px', fontSize: 10, color: 'var(--ap-muted)', fontFamily: 'var(--ap-font-mono)' }}>
          <span>Creado: {appointment.createdAt ? new Date(appointment.createdAt).toLocaleDateString('es-AR') : '—'}</span>
          <span>Modif.: {appointment.updatedAt ? new Date(appointment.updatedAt).toLocaleDateString('es-AR') : '—'}</span>
        </div>
      </div>
    </Modal>
  );
}