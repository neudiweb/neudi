import { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { DropdownSelect } from '@/components/common/DropdownSelect';

interface TimePickerProps {
  startTime: string;
  endTime: string;
  onStartChange: (value: string) => void;
  onEndChange: (value: string) => void;
  onSave?: (newStartTime: string, newEndTime: string, jsDay: number, rangeIndex: number) => void;
  jsDay?: number;
  rangeIndex?: number;
  disabled?: boolean;
}

export function TimePicker({ startTime, endTime, onStartChange, onEndChange, onSave, jsDay, rangeIndex, disabled }: TimePickerProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [tempStartHour, setTempStartHour] = useState(() => parseInt(startTime.split(':')[0]));
  const [tempStartMinute, setTempStartMinute] = useState(() => parseInt(startTime.split(':')[1]));
  const [tempEndHour, setTempEndHour] = useState(() => parseInt(endTime.split(':')[0]));
  const [tempEndMinute, setTempEndMinute] = useState(() => parseInt(endTime.split(':')[1]));
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (isOpen) {
      setTempStartHour(parseInt(startTime.split(':')[0]));
      setTempStartMinute(parseInt(startTime.split(':')[1]));
      setTempEndHour(parseInt(endTime.split(':')[0]));
      setTempEndMinute(parseInt(endTime.split(':')[1]));
    }
  }, [isOpen, startTime, endTime]);

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && isOpen) {
        setIsOpen(false);
      }
    }
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen]);

  useEffect(() => {
    if (isOpen && confirmRef.current) {
      confirmRef.current.focus();
    }
  }, [isOpen]);

  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
  const minutes = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));

  const formatTime = (h: number, m: number) => {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  };

  const handleConfirm = () => {
    const newStartTime = formatTime(tempStartHour, tempStartMinute);
    const newEndTime = formatTime(tempEndHour, tempEndMinute);
    
    onStartChange(newStartTime);
    onEndChange(newEndTime);
    
    if (onSave && jsDay !== undefined && rangeIndex !== undefined) {
      onSave(newStartTime, newEndTime, jsDay, rangeIndex);
    }
    setIsOpen(false);
  };

  return (
    <>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-3">
        <button
          type="button"
          disabled={disabled}
          onClick={() => !disabled && setIsOpen(true)}
          className={`flex items-center justify-between gap-2 h-10 sm:h-11 px-3 sm:px-4 rounded-xl border text-sm font-semibold transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-accent-500)] focus-visible:outline-offset-2 w-full ${
            disabled
              ? 'bg-[var(--ed-paper-deep)] border-[var(--ed-hairline-soft)] text-[var(--ed-muted)] cursor-not-allowed'
              : 'border-[var(--ed-hairline)] bg-[var(--ed-surface)] hover:bg-[var(--ed-surface-hover)] text-[var(--ed-ink)]'
          }`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--ed-muted)] shrink-0">
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="flex-1 text-center text-sm font-bold tabular-nums">{startTime}</span>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-[var(--ed-muted)] shrink-0">
            <polyline points="6 9 12 15 18 9" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => !disabled && setIsOpen(true)}
          className={`flex items-center justify-between gap-2 h-10 sm:h-11 px-3 sm:px-4 rounded-xl border text-sm font-semibold transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--color-accent-500)] focus-visible:outline-offset-2 w-full ${
            disabled
              ? 'bg-[var(--ed-paper-deep)] border-[var(--ed-hairline-soft)] text-[var(--ed-muted)] cursor-not-allowed'
              : 'border-[var(--ed-hairline)] bg-[var(--ed-surface)] hover:bg-[var(--ed-surface-hover)] text-[var(--ed-ink)]'
          }`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--ed-muted)] shrink-0">
            <circle cx="12" cy="12" r="10" />
            <polyline points="12 6 12 12 16 14" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span className="flex-1 text-center text-sm font-bold tabular-nums">{endTime}</span>
          <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="text-[var(--ed-muted)] shrink-0">
            <polyline points="6 9 12 15 18 9" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>

      {isOpen && createPortal(
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsOpen(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Editar horarios de franja"
        >
          <div className="relative w-full max-w-sm mx-4 bg-[var(--ed-surface)] border border-[var(--ed-hairline)] rounded-2xl shadow-2xl overflow-hidden">
            {/* Close button — obvious red X (not everyone knows the
                backdrop is clickable) */}
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Cerrar"
              className="absolute top-2.5 right-2.5 z-10 w-8 h-8 flex items-center justify-center rounded-lg transition-colors"
              style={{ color: '#BE123C' }}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'rgba(190,18,60,0.10)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" aria-hidden="true">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>

            {/* Top accent bar */}
            <div className="h-1 bg-gradient-to-r from-[var(--color-accent-600)] via-[var(--color-accent-500)] to-[var(--color-accent-400)]" />

            <div className="p-5">
              {/* Header */}
              <div className="text-center mb-6">
                <h3 className="text-sm font-bold uppercase tracking-widest text-[var(--ed-muted)] mb-3">
                  Franja horaria
                </h3>
                <div className="inline-flex items-center gap-3 px-5 py-3 bg-gradient-to-br from-[var(--ed-ink)] to-[var(--ed-ink-soft)] rounded-xl">
                  <div className="text-center">
                    <div className="text-[9px] font-bold uppercase tracking-widest text-[var(--ed-paper)] opacity-70 mb-0.5">Inicio</div>
                    <span className="text-xl font-bold text-[var(--ed-paper)] tabular-nums tracking-wider">
                      {formatTime(tempStartHour, tempStartMinute)}
                    </span>
                  </div>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="text-[var(--ed-paper)] opacity-70 shrink-0">
                    <path d="M5 12h14M12 5l7 7-7 7" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <div className="text-center">
                    <div className="text-[9px] font-bold uppercase tracking-widest text-[var(--ed-paper)] opacity-70 mb-0.5">Fin</div>
                    <span className="text-xl font-bold text-[var(--ed-paper)] tabular-nums tracking-wider">
                      {formatTime(tempEndHour, tempEndMinute)}
                    </span>
                  </div>
                </div>
              </div>

              {/* Start time selectors */}
              <div className="mb-5">
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[var(--ed-muted)] mb-2">
                  Hora de inicio
                </label>
                <div className="flex gap-3">
                  <div className="flex-1">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-[var(--ed-muted)] mb-1 text-center">
                      Hora
                    </label>
                    <DropdownSelect
                      value={String(tempStartHour).padStart(2, '0')}
                      options={hours.map((h) => ({ value: h, label: h }))}
                      onChange={(v) => setTempStartHour(parseInt(v))}
                      ariaLabel="Hora de inicio"
                      triggerClassName="w-full h-11 px-3 text-sm font-semibold bg-[var(--ed-surface)] border border-[var(--ed-hairline)] rounded-xl text-[var(--ed-ink)] flex items-center justify-between gap-1 cursor-pointer"
                    />
                  </div>
                  <div className="w-px bg-[var(--ed-hairline)] self-stretch mt-3" />
                  <div className="flex-1">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-[var(--ed-muted)] mb-1 text-center">
                      Minuto
                    </label>
                    <DropdownSelect
                      value={String(tempStartMinute).padStart(2, '0')}
                      options={minutes.map((m) => ({ value: m, label: m }))}
                      onChange={(v) => setTempStartMinute(parseInt(v))}
                      ariaLabel="Minuto de inicio"
                      triggerClassName="w-full h-11 px-3 text-sm font-semibold bg-[var(--ed-surface)] border border-[var(--ed-hairline)] rounded-xl text-[var(--ed-ink)] flex items-center justify-between gap-1 cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              <div className="h-px bg-[var(--ed-hairline)] my-5" />

              {/* End time selectors */}
              <div className="mb-5">
                <label className="block text-[10px] font-bold uppercase tracking-widest text-[var(--ed-muted)] mb-2">
                  Hora de fin
                </label>
                <div className="flex gap-3">
                  <div className="flex-1">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-[var(--ed-muted)] mb-1 text-center">
                      Hora
                    </label>
                    <DropdownSelect
                      value={String(tempEndHour).padStart(2, '0')}
                      options={hours.map((h) => ({ value: h, label: h }))}
                      onChange={(v) => setTempEndHour(parseInt(v))}
                      ariaLabel="Hora de fin"
                      triggerClassName="w-full h-11 px-3 text-sm font-semibold bg-[var(--ed-surface)] border border-[var(--ed-hairline)] rounded-xl text-[var(--ed-ink)] flex items-center justify-between gap-1 cursor-pointer"
                    />
                  </div>
                  <div className="w-px bg-[var(--ed-hairline)] self-stretch mt-3" />
                  <div className="flex-1">
                    <label className="block text-[10px] font-bold uppercase tracking-widest text-[var(--ed-muted)] mb-1 text-center">
                      Minuto
                    </label>
                    <DropdownSelect
                      value={String(tempEndMinute).padStart(2, '0')}
                      options={minutes.map((m) => ({ value: m, label: m }))}
                      onChange={(v) => setTempEndMinute(parseInt(v))}
                      ariaLabel="Minuto de fin"
                      triggerClassName="w-full h-11 px-3 text-sm font-semibold bg-[var(--ed-surface)] border border-[var(--ed-hairline)] rounded-xl text-[var(--ed-ink)] flex items-center justify-between gap-1 cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Confirm button */}
              <button
                ref={confirmRef}
                type="button"
                onClick={handleConfirm}
                className="w-full h-11 text-sm font-bold bg-[var(--ed-ink)] text-[var(--ed-paper)] rounded-xl hover:opacity-90 active:scale-[0.98] transition-all duration-150"
              >
                Listo
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
