import * as React from 'react';
import { supabase, type BusinessHour } from '@/lib/supabase';
import { DropdownSelect } from '@/components/common/DropdownSelect';
import { useAuth } from '@/contexts/AuthContext';
import { useAccess } from '@/hooks/useAccess';
import { NoAccess } from '@/components/common/NoAccess';
import { useBusiness } from '@/hooks/useBusiness';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import { LoadingSpinner } from '@/components/common/States';
import { validateTimeRanges, jsDayToBusinessDay, businessDayToJsDay } from '@/utils/dateTime';
import { ErrorModal } from '@/components/ErrorModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { setLeaveGuard } from '@/lib/navGuard';
import { TimePicker } from '@/components/TimePicker';
import { HolidaysNotice } from '@/components/dashboard/HolidaysNotice';
import { HelpButton, HelpModal, HelpItem, HelpShot } from '@/components/common/HelpHint';

const DAYS = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

function normalizeTime(value: string): string {
  const trimmed = value.trim();
  if (/^\d{1,2}:\d{2}:\d{2}$/.test(trimmed)) {
    const [h, m] = trimmed.split(':');
    return `${String(h.padStart(2, '0'))}:${m}`;
  }
  if (/^\d{1,2}:\d{2}$/.test(trimmed)) {
    const [h, m] = trimmed.split(':');
    return `${String(h.padStart(2, '0'))}:${m}`;
  }
  if (/^\d{1,2}$/.test(trimmed)) {
    return `${String(trimmed).padStart(2, '0')}:00`;
  }
  return trimmed;
}

interface TimeRangeState {
  id?: string;
  startTime: string;
  endTime: string;
  isActive: boolean;
  maxAppointments: number;
}

interface DayHoursState {
  jsDay: number;
  ranges: TimeRangeState[];
}

/**
 * Custom dropdown for the per-range capacity (1-10 turnos), built on the
 * shared DropdownSelect (the native <select> list can't be styled).
 */
function CapacitySelect({ value, onChange, disabled }: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <DropdownSelect
      value={String(value)}
      options={Array.from({ length: 10 }, (_, i) => i + 1).map((n) => ({
        value: String(n),
        label: `${n} ${n === 1 ? 'turno' : 'turnos'}`,
      }))}
      onChange={(v) => onChange(parseInt(v))}
      disabled={disabled}
      ariaLabel="Turnos máximos"
      triggerStyle={{ fontSize: '13px', padding: '0.45rem 0.65rem' }}
    />
  );
}

const DEFAULT_RANGE: TimeRangeState = {
  startTime: '09:00',
  endTime: '18:00',
  isActive: true,
  maxAppointments: 1,
};

export function DashboardHours() {
  const { businessSlug, role } = useAuth();
  const access = useAccess();
  // Solo lectura: ven los horarios pero no los modifican.
  const canEdit = access.canEdit('hours');
  const { businessId } = useBusiness(businessSlug);
  const [dayHours, setDayHours] = React.useState<Map<number, DayHoursState>>(new Map());
  const dayHoursRef = React.useRef<Map<number, DayHoursState>>(new Map());
  const [loading, setLoading] = React.useState(true);
  const [saving, setSaving] = React.useState(false);
  const [validationErrors, setValidationErrors] = React.useState<Record<number, string[]>>({});
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = React.useState(false);
  // Local edits not persisted yet — drives the "leave without saving?" prompt.
  const [dirty, setDirty] = React.useState(false);
  const [pendingNav, setPendingNav] = React.useState<(() => void) | null>(null);
  const [helpOpen, setHelpOpen] = React.useState(false);

  // While there are unsaved edits, sidebar navigation is intercepted (and
  // a refresh/close asks the browser's native confirmation).
  React.useEffect(() => {
    if (!dirty) {
      setLeaveGuard(null);
      return;
    }
    setLeaveGuard((proceed) => {
      setPendingNav(() => proceed);
      return true;
    });
    const onBeforeUnload = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      setLeaveGuard(null);
      window.removeEventListener('beforeunload', onBeforeUnload);
    };
  }, [dirty]);

  React.useEffect(() => {
    dayHoursRef.current = dayHours;
  }, [dayHours]);

  // Fetch business hours
  const fetchHours = React.useCallback(async (bizId: string) => {
    if (!bizId) return;
    try {
      const { data, error } = await supabase
        .from('business_hours')
        .select('*')
        .eq('business_id', bizId) as { data: BusinessHour[] | null; error: string | null };

      if (error) throw error;

      const hoursMap = new Map<number, DayHoursState>();
      for (const h of (data || [])) {
        const jsDay = businessDayToJsDay(h.day_of_week);
        if (!hoursMap.has(jsDay)) {
          hoursMap.set(jsDay, { jsDay, ranges: [] });
        }
        const dayData = hoursMap.get(jsDay)!;
        dayData.ranges.push({
          id: h.id,
          startTime: normalizeTime(h.start_time),
          endTime: normalizeTime(h.end_time),
          isActive: h.is_active,
          maxAppointments: h.max_appointments ?? 1,
        });
      }

      setDayHours(hoursMap);
    } catch (e) {
      console.error('Error fetching business hours:', e);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (businessId) fetchHours(businessId);
  }, [businessId, fetchHours]);

  const toggleDay = (jsDay: number) => {
    if (!canEdit) return;
    setDirty(true);
    setDayHours((prev) => {
      const next = new Map(prev);
      if (next.has(jsDay)) {
        next.delete(jsDay);
      } else {
        next.set(jsDay, {
          jsDay,
          ranges: [DEFAULT_RANGE],
        });
      }
      return next;
    });
    setValidationErrors((prev) => {
      const next = { ...prev };
      delete next[jsDay];
      return next;
    });
  };

  const isDayOpen = (jsDay: number) => dayHours.has(jsDay);

  const addRange = (jsDay: number) => {
    if (!canEdit) return;
    setDirty(true);
    setDayHours((prev) => {
      const next = new Map(prev);
      const dayData = next.get(jsDay);
      if (!dayData || dayData.ranges.length >= 4) return prev;

      const newRange = { ...DEFAULT_RANGE };
      const newRanges = [...dayData.ranges, newRange];

      next.set(jsDay, { ...dayData, ranges: newRanges });
      return next;
    });
    setValidationErrors((prev) => {
      const next = { ...prev };
      delete next[jsDay];
      return next;
    });
  };

  const removeRange = (jsDay: number, rangeIndex: number) => {
    if (!canEdit) return;
    setDirty(true);
    setDayHours((prev) => {
      const next = new Map(prev);
      const dayData = next.get(jsDay);
      if (!dayData || dayData.ranges.length <= 1) return prev;

      const newRanges = dayData.ranges.filter((_, i) => i !== rangeIndex);
      next.set(jsDay, { ...dayData, ranges: newRanges });
      return next;
    });
    setValidationErrors((prev) => {
      const next = { ...prev };
      delete next[jsDay];
      return next;
    });
  };

  const updateRange = (jsDay: number, rangeIndex: number, field: 'startTime' | 'endTime', value: string) => {
    if (!canEdit) return;
    setDirty(true);
    const normalizedValue = normalizeTime(value);

    setDayHours((prev) => {
      const next = new Map(prev);
      const dayData = next.get(jsDay);
      if (!dayData) return prev;

      const newRanges = [...dayData.ranges];
      newRanges[rangeIndex] = { ...newRanges[rangeIndex], [field]: normalizedValue };

      next.set(jsDay, { ...dayData, ranges: newRanges });

      // Also update the ref so handleAutoSave reads the latest value
      dayHoursRef.current = next;

      return next;
    });

    setValidationErrors((prev) => {
      const next = { ...prev };
      delete next[jsDay];
      return next;
    });
  };

  const toggleRange = (jsDay: number, rangeIndex: number) => {
    if (!canEdit) return;
    setDirty(true);
    setDayHours((prev) => {
      const next = new Map(prev);
      const dayData = next.get(jsDay);
      if (!dayData) return prev;

      const newRanges = [...dayData.ranges];
      newRanges[rangeIndex] = { ...newRanges[rangeIndex], isActive: !newRanges[rangeIndex].isActive };

      next.set(jsDay, { ...dayData, ranges: newRanges });
      return next;
    });
  };

  // Validate all days before save - validates against provided hours, not stale state
  const validateAll = (hoursToValidate?: Map<number, DayHoursState>): boolean => {
    const hours = hoursToValidate ?? dayHours;
    const errors: Record<number, string[]> = {};
    let isValid = true;

    for (const [jsDay, dayData] of hours) {
      const rangeErrors = validateTimeRanges(dayData.ranges);
      if (rangeErrors.length > 0) {
        errors[jsDay] = rangeErrors;
        isValid = false;
      }
    }

    setValidationErrors(errors);
    return isValid;
  };

  const performSave = React.useCallback(async (bizId: string, currentDayHours: Map<number, DayHoursState>) => {
    if (!bizId) return false;

    if (!validateAll(currentDayHours)) {
      return false;
    }

    try {
      // Build new records to insert
      const recordsToInsert: Array<{
        business_id: string;
        day_of_week: number;
        start_time: string;
        end_time: string;
        is_active: boolean;
        max_appointments: number;
      }> = [];

      for (const [jsDay, dayData] of currentDayHours) {
        const businessDay = jsDayToBusinessDay(jsDay);
        for (const range of dayData.ranges) {
          recordsToInsert.push({
            business_id: bizId,
            day_of_week: businessDay,
            start_time: normalizeTime(range.startTime),
            end_time: normalizeTime(range.endTime),
            is_active: range.isActive,
            max_appointments: range.maxAppointments,
          });
        }
      }

      // Delete ALL existing records for this business first (avoids exclusion constraint conflicts)
      const { error: deleteAllError } = await supabase
        .from('business_hours')
        .delete()
        .eq('business_id', bizId);

      if (deleteAllError) {
        console.error('[DashboardHours] Delete all error:', deleteAllError);
        setSaveError('No se pudieron guardar los horarios. Intentá de nuevo.');
        return false;
      }

      // Insert all new records in one batch
      if (recordsToInsert.length > 0) {
        const { error: insertError } = await supabase
          .from('business_hours')
          .insert(recordsToInsert as any);

        if (insertError) {
          console.error('[DashboardHours] Insert error:', insertError);
          setSaveError('No se pudieron guardar los horarios. Intentá de nuevo.');
          return false;
        }
      }

      return true;
    } catch (e) {
      console.error('[DashboardHours] Error saving hours:', e);
      setSaveError('No se pudieron guardar los horarios. Intentá de nuevo.');
      return false;
    }
  }, []);

  const handleSave = async () => {
    if (!businessId || !canEdit) return;

    setSaving(true);
    setSaveError(null);
    setSaveSuccess(false);

    const currentDayHours = dayHoursRef.current;
    const success = await performSave(businessId, currentDayHours);

    if (success) {
      setDirty(false);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
      await fetchHours(businessId);
    }

    setSaving(false);
  };

  const handleAutoSave = React.useCallback(async (newStartTime: string, newEndTime: string, editJsDay: number, editRangeIndex: number) => {
    if (!businessId || saving || !canEdit) return;

    setSaving(true);
    setSaveError(null);

    // Apply the new times to the current state before saving
    const updatedDayHours = new Map(dayHoursRef.current);
    const dayData = updatedDayHours.get(editJsDay);
    if (dayData) {
      const newRanges = [...dayData.ranges];
      newRanges[editRangeIndex] = {
        ...newRanges[editRangeIndex],
        startTime: newStartTime,
        endTime: newEndTime,
      };
      updatedDayHours.set(editJsDay, { ...dayData, ranges: newRanges });
    }

    // Update the ref with the applied changes
    dayHoursRef.current = updatedDayHours;

    const success = await performSave(businessId, updatedDayHours);

    if (success) {
      setDirty(false);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
      await fetchHours(businessId);
    }

    setSaving(false);
  }, [businessId, saving, performSave, fetchHours]);

  if (loading) {
    return (
      <DashboardLayout currentTab="hours">
        <div className="flex items-center justify-center py-12">
          <LoadingSpinner />
        </div>
      </DashboardLayout>
    );
  }

  if (!access.canSee('hours')) {
    return <NoAccess sectionLabel="de Horarios" currentTab="hours" />;
  }

  return (
    <DashboardLayout currentTab="hours">
      <div className="ed-shell">
        <div className="ed-shell-inner">
          {/* Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8 ed-fade-in">
            <div className="flex items-center gap-4">
              <div className="ed-hero-icon">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="10" />
                  <path d="M12 6v6l4 2" strokeLinecap="round" />
                </svg>
              </div>
              <div>
                <p className="ed-kicker">Horario</p>
                <div className="flex items-center gap-2 mt-1">
                  <h1 className="ed-display" style={{ fontSize: 'clamp(1.5rem, 3vw, 2rem)', color: 'var(--ed-ink)' }}>Horarios de atención</h1>
                  <HelpButton label="Cómo funcionan los horarios" onClick={() => setHelpOpen(true)} />
                </div>
                <p className="text-sm mt-0.5" style={{ color: 'var(--ed-muted)' }}>Definí qué días y horarios tu negocio atiende. Los días cerrados no mostrarán turnos disponibles.</p>
              </div>
            </div>
          </div>

          <HolidaysNotice />

          {!canEdit && (
            <div
              className="flex items-center gap-2.5 rounded-2xl px-4 py-3 mb-6 text-sm"
              style={{ background: 'var(--ed-surface)', border: '1px solid var(--ed-hairline)', color: 'var(--ed-ink-soft)' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0" aria-hidden="true">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
                <circle cx="12" cy="12" r="3" />
              </svg>
              Estás en modo solo lectura: solo el propietario o un administrador pueden modificar los horarios.
            </div>
          )}

          {/* Days grid */}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {DAYS.map((day, index) => {
              const jsDay = index;
              const dayData = dayHours.get(jsDay);
              const hasErrors = validationErrors[jsDay];
              const isOpen = isDayOpen(jsDay);

              return (
                <div
                  key={day}
                  className="ed-card overflow-hidden"
                  style={{ opacity: isOpen ? 1 : 0.85 }}
                >
                  {/* Top accent bar */}
                  {isOpen && (
                    <div
                      style={{
                        height: 4,
                        background: 'linear-gradient(90deg, var(--color-accent-600), var(--color-accent-400))',
                      }}
                    />
                  )}

                  <div className="p-4 sm:p-5">
                    {/* Day header row */}
                    <div className="flex items-center justify-between mb-4">
                      <div className="flex items-center gap-3">
                        {/* Day icon */}
                        <div
                          className="w-11 h-11 rounded-xl flex items-center justify-center text-base font-semibold shrink-0"
                          style={
                            isOpen
                              ? {
                                  background: 'linear-gradient(145deg, var(--ed-ink), var(--ed-ink-soft))',
                                  color: 'var(--ed-paper)',
                                  boxShadow: 'var(--ed-shadow-sm)',
                                  fontFamily: 'var(--ed-font-display)',
                                }
                              : {
                                  background: 'var(--ed-paper-deep)',
                                  border: '1px solid var(--ed-hairline-soft)',
                                  color: 'var(--ed-muted)',
                                  fontFamily: 'var(--ed-font-display)',
                                }
                          }
                        >
                          {day.charAt(0)}
                        </div>
                        <div>
                          <span
                            className="text-sm font-semibold block"
                            style={{ color: isOpen ? 'var(--ed-ink)' : 'var(--ed-muted)' }}
                          >
                            {day}
                          </span>
                          <span
                            className="text-xs font-medium"
                            style={{ color: isOpen ? 'var(--ed-muted)' : 'var(--ed-muted)' }}
                          >
                            {isOpen ? 'Horario activo' : 'Día cerrado'}
                          </span>
                        </div>
                      </div>

                      {/* Day toggle */}
                      <button
                        onClick={() => toggleDay(jsDay)}
                        disabled={!canEdit}
                        data-on={isOpen}
                        className="ed-switch"
                        style={canEdit ? undefined : { opacity: 0.45, cursor: 'not-allowed' }}
                        aria-label={isOpen ? 'Cerrar día' : 'Abrir día'}
                        role="switch"
                        aria-checked={isOpen}
                      />
                    </div>

                    {/* Day content - time ranges */}
                    {isOpen && dayData && (
                      <div className="space-y-2">
                        {dayData.ranges.map((range, rangeIndex) => (
                          <div
                            key={rangeIndex}
                            className="rounded-xl transition-all duration-200 overflow-visible"
                            style={{
                              background: range.isActive ? 'var(--ed-surface)' : 'var(--ed-paper-deep)',
                              border: '1px solid var(--ed-hairline-soft)',
                              boxShadow: range.isActive ? 'var(--ed-shadow-sm)' : 'none',
                              opacity: range.isActive ? 1 : 0.6,
                            }}
                          >
                            {/* Row header: active toggle + delete */}
                            <div className="flex items-center justify-between px-2.5 pt-2 pb-0.5">
                              <button
                                onClick={() => toggleRange(jsDay, rangeIndex)}
                                disabled={!canEdit}
                                className="flex items-center gap-2 px-2 py-1 rounded-lg transition-all duration-200"
                                style={{ color: range.isActive ? 'var(--ed-ink)' : 'var(--ed-muted)', opacity: canEdit ? 1 : 0.45, cursor: canEdit ? 'pointer' : 'not-allowed' }}
                                aria-label={range.isActive ? 'Desactivar franja' : 'Activar franja'}
                                title={range.isActive ? 'Franja activa' : 'Franja desactivada'}
                              >
                                <div
                                  className="w-5 h-5 rounded flex items-center justify-center transition-all duration-200"
                                  style={{
                                    background: range.isActive ? 'var(--color-accent-fill)' : 'var(--ed-hairline)',
                                    color: '#fff',
                                  }}
                                >
                                  {range.isActive && (
                                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.5">
                                      <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                                    </svg>
                                  )}
                                </div>
                              </button>
                              {canEdit && dayData.ranges.length > 1 && (
                                <button
                                  onClick={() => removeRange(jsDay, rangeIndex)}
                                  className="w-6 h-6 rounded-lg flex items-center justify-center transition-all duration-200"
                                  style={{ color: 'var(--ed-muted)' }}
                                  aria-label="Eliminar franja"
                                  title="Eliminar franja"
                                  onMouseEnter={(e) => { e.currentTarget.style.color = '#BE123C'; e.currentTarget.style.background = 'rgba(244,63,94,0.10)'; }}
                                  onMouseLeave={(e) => { e.currentTarget.style.color = 'var(--ed-muted)'; e.currentTarget.style.background = 'transparent'; }}
                                >
                                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                                    <path d="M18 6L6 18M6 6l12 12" strokeLinecap="round" />
                                  </svg>
                                </button>
                              )}
                            </div>

                            {/* Capacity selector */}
                            <div className="px-2.5 pb-1">
                              <label className="block text-[10px] font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--ed-muted)', fontFamily: 'var(--ed-font-mono)' }}>
                                Turnos máx.
                              </label>
                              <CapacitySelect
                                value={range.maxAppointments}
                                disabled={!canEdit || !range.isActive}
                                onChange={(n) => {
                                  setDirty(true);
                                  setDayHours((prev) => {
                                    const next = new Map(prev);
                                    const dayData = next.get(jsDay);
                                    if (!dayData) return prev;
                                    const newRanges = [...dayData.ranges];
                                    newRanges[rangeIndex] = { ...newRanges[rangeIndex], maxAppointments: n };
                                    next.set(jsDay, { ...dayData, ranges: newRanges });
                                    return next;
                                  });
                                }}
                              />
                            </div>

                            {/* Time inputs */}
                            <div className="px-2.5 pb-2">
                              <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-3">
                                <div>
                                  <label className="block text-[10px] font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--ed-muted)', fontFamily: 'var(--ed-font-mono)' }}>
                                    Inicio
                                  </label>
                                </div>
                                <div>
                                  <label className="block text-[10px] font-semibold uppercase tracking-widest mb-1" style={{ color: 'var(--ed-muted)', fontFamily: 'var(--ed-font-mono)' }}>
                                    Fin
                                  </label>
                                </div>
                              </div>
                              <TimePicker
                                startTime={range.startTime}
                                endTime={range.endTime}
                                onStartChange={(v) => updateRange(jsDay, rangeIndex, 'startTime', v)}
                                onEndChange={(v) => updateRange(jsDay, rangeIndex, 'endTime', v)}
                                onSave={handleAutoSave}
                                jsDay={jsDay}
                                rangeIndex={rangeIndex}
                                disabled={!canEdit || !range.isActive}
                              />
                            </div>
                          </div>
                        ))}

                        {/* Add range button (solo lectura: oculto) */}
                        {canEdit && (dayData.ranges.length < 4 ? (
                          <button
                            onClick={() => addRange(jsDay)}
                            className="w-full flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl text-sm font-semibold transition-all duration-200"
                            style={{
                              border: '1.5px dashed var(--ed-hairline)',
                              color: 'var(--ed-ink-soft)',
                              background: 'transparent',
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.borderColor = 'var(--color-accent-fill)'; e.currentTarget.style.color = 'var(--color-accent-ink)'; e.currentTarget.style.background = 'var(--ed-accent-tint)'; }}
                            onMouseLeave={(e) => { e.currentTarget.style.borderColor = 'var(--ed-hairline)'; e.currentTarget.style.color = 'var(--ed-ink-soft)'; e.currentTarget.style.background = 'transparent'; }}
                          >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                            </svg>
                            Agregar otra franja horaria
                          </button>
                        ) : (
                          <div className="w-full flex items-center justify-center gap-2 py-3.5 px-4 rounded-xl text-xs font-semibold" style={{ border: '1.5px dashed var(--ed-hairline-soft)', color: 'var(--ed-muted)' }}>
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                              <path d="M12 5v14M5 12h14" strokeLinecap="round" />
                            </svg>
                            Máximo 4 franjas alcanzado
                          </div>
                        ))}

                        {/* Validation errors */}
                        {hasErrors && (
                          <div className="mt-2 p-3 rounded-xl text-xs ed-error-box">
                            {hasErrors.map((error, i) => (
                              <div key={i} className="flex items-center gap-1.5">
                                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
                                  <circle cx="12" cy="12" r="10" />
                                  <path d="M12 8v4M12 16h.01" strokeLinecap="round" />
                                </svg>
                                {error}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Closed day state */}
                    {!isOpen && (
                      <div className="flex items-center justify-center gap-2 py-6" style={{ color: 'var(--ed-muted)' }}>
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                          <circle cx="12" cy="12" r="10" />
                          <path d="M8 12h8" strokeLinecap="round" />
                        </svg>
                        <span className="text-sm font-medium">Este día está cerrado</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Success toast */}
        {saveSuccess && (
          <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 ed-toast">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Cambios guardados correctamente
          </div>
        )}

        {/* Save button - floating, centered over the content column
            (oculto para empleados: la vista es de solo lectura) */}
        {canEdit && (
        <div className="ed-hours-save fixed bottom-6 z-40">
          <button
            onClick={handleSave}
            disabled={saving}
            className="ed-cta"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="shrink-0">
              <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
              <path d="M17 21v-8H7v8M7 3v5h8" />
            </svg>
            {saving ? 'Guardando...' : 'Guardar cambios'}
          </button>
        </div>
        )}

        {saveError && <ErrorModal message={saveError} onClose={() => setSaveError(null)} />}

        {/* Unsaved-changes prompt: shown when the user tries to navigate
            away (sidebar links) with edits that were never saved. */}
        {pendingNav && (
          <ConfirmDialog
            title="¿Salir sin guardar?"
            message="Tenés cambios en los horarios que no se guardaron. Si salís ahora se van a perder."
            confirmLabel="Salir igualmente"
            cancelLabel="Quedarme"
            icon={null}
            onConfirm={() => {
              const nav = pendingNav;
              setPendingNav(null);
              setDirty(false);
              nav();
            }}
            onCancel={() => setPendingNav(null)}
          />
        )}

        {/* Ayuda: qué hace cada control de la página */}
        {helpOpen && (
          <HelpModal title="Cómo funcionan los horarios" onClose={() => setHelpOpen(false)} wide>
            <ul className="space-y-3">
              <HelpItem term="Interruptor del día">
                Abre o cierra ese día. Si está cerrado, no se ofrecen turnos
                en ese día de la semana.
              </HelpItem>
              <HelpItem term="Franja horaria">
                Un bloque de horas en el que el negocio atiende (Inicio → Fin).
                Cada día admite hasta 4 franjas, por ejemplo una de mañana y
                otra de tarde.
              </HelpItem>
              <HelpItem term="Palomita de la franja">
                Activa o desactiva la franja sin borrarla. Una franja desactivada
                se queda guardada pero no ofrece turnos.
              </HelpItem>
              <HelpItem term="Turnos máx.">
                La cantidad de turnos que se pueden reservar al mismo tiempo
                dentro de esa franja — la capacidad del negocio. Ejemplo: 4
                significa que entran 4 clientes simultáneos (como 4 peluqueros
                trabajando a la vez).
              </HelpItem>
              <HelpItem term="Inicio / Fin">
                El horario de la franja. Al confirmar la hora en el selector,
                se guarda sola.
              </HelpItem>
              <HelpItem term="× de la franja">
                Borra esa franja del día (mientras quede al menos una).
              </HelpItem>
              <HelpItem term="Agregar otra franja horaria">
                Suma una franja nueva al día abierto.
              </HelpItem>
              <HelpItem term="Guardar cambios">
                Aplica los cambios pendientes (interruptores, capacidad, días
                abiertos o cerrados). Los horarios elegidos en Inicio/Fin ya se
                guardan automáticamente.
              </HelpItem>
            </ul>
            <HelpShot
              src="horarios-franja.jpg"
              alt="Tarjeta del día Lunes con dos franjas horarias: palomita activada, selector de turnos máximos y horarios de inicio y fin"
              caption="Ejemplo: el día Lunes con dos franjas. La palomita activa cada una y «Turnos máx.» define cuántos clientes entran a la vez."
            />
          </HelpModal>
        )}
      </div>
    </DashboardLayout>
  );
}
