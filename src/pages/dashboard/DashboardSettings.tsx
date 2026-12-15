import * as React from 'react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import AppearanceSettings from '@/components/ui/AppearanceSettings';
import { PaymentsSettings } from '@/components/dashboard/PaymentsSettings';
import { PlanSettings } from '@/components/dashboard/PlanSettings';
import { TaxesSettings } from '@/components/dashboard/TaxesSettings';
import { LoyaltySettings } from '@/components/dashboard/LoyaltySettings';
import { WspSettings } from '@/components/dashboard/WspSettings';
import { useAuth } from '@/contexts/AuthContext';
import { useAccess } from '@/hooks/useAccess';
import { NoAccess } from '@/components/common/NoAccess';
import { useBusiness } from '@/hooks/useBusiness';
import { supabase } from '@/lib/supabase';
import {
  disablePushOnDevice,
  enablePushOnDevice,
  isIosNotInstalled,
  isPushSupported,
} from '@/lib/push';

type DeviceState = 'checking' | 'enabled' | 'off' | 'denied' | 'unsupported';

export function DashboardSettings() {
  const [saved, setSaved] = React.useState(false);
  const { businessSlug, role } = useAuth();
  const access = useAccess();
  const { business, businessId } = useBusiness(businessSlug);

  // ---- Datos del negocio (form real, los guarda la RLS del OWNER) ----------
  const [formName, setFormName] = React.useState('');
  const [formPhone, setFormPhone] = React.useState('');
  const [formEmail, setFormEmail] = React.useState('');
  const [formAddress, setFormAddress] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  React.useEffect(() => {
    if (!business) return;
    setFormName(business.name ?? '');
    setFormPhone(business.phone ?? '');
    setFormEmail(business.email ?? '');
    setFormAddress((business as { address?: string | null }).address ?? '');
  }, [business]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!businessId || saving) return;
    const name = formName.trim();
    if (!name) {
      setSaveError('El nombre del negocio no puede quedar vacío.');
      return;
    }
    setSaving(true);
    setSaveError(null);
    const { error } = await ((supabase as any)
      .from('businesses')
      .update({
        name,
        phone: formPhone.trim() || null,
        email: formEmail.trim() || null,
        address: formAddress.trim() || null,
      })
      .eq('id', businessId)) as { error: string | null };
    setSaving(false);
    if (error) {
      console.error('Error guardando la configuración del negocio:', error);
      setSaveError('No se pudo guardar. Intentá de nuevo.');
      return;
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

  const bookingUrl = businessSlug ? `https://agenda.neudiweb.com/${businessSlug}` : '';
  const handleCopyBookingUrl = async () => {
    if (!bookingUrl) return;
    try {
      await navigator.clipboard.writeText(bookingUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard bloqueado: seleccionable a mano, no pasa nada.
    }
  };

  // ---- Notificaciones ------------------------------------------------------
  const [notifyNew, setNotifyNew] = React.useState<boolean | null>(null);
  const [notifyUpcoming, setNotifyUpcoming] = React.useState<boolean | null>(null);
  const [notifSaved, setNotifSaved] = React.useState(false);
  const [deviceState, setDeviceState] = React.useState<DeviceState>('checking');
  const [deviceBusy, setDeviceBusy] = React.useState(false);
  const [deviceError, setDeviceError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (business) {
      setNotifyNew(business.notify_new_appointments);
      setNotifyUpcoming(business.notify_upcoming_appointments);
    }
  }, [business]);

  const refreshDeviceState = React.useCallback(async () => {
    if (!isPushSupported()) {
      setDeviceState('unsupported');
      return;
    }
    const permission = Notification.permission;
    if (permission === 'denied') {
      setDeviceState('denied');
      return;
    }
    if (permission !== 'granted') {
      setDeviceState('off');
      return;
    }
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = registration ? await registration.pushManager.getSubscription() : null;
    setDeviceState(subscription ? 'enabled' : 'off');
  }, []);

  React.useEffect(() => {
    void refreshDeviceState();
  }, [refreshDeviceState]);

  const saveNotificationPrefs = async (which: 'new' | 'upcoming', value: boolean) => {
    if (!businessId || notifyNew === null || notifyUpcoming === null) return;
    const nextNew = which === 'new' ? value : notifyNew;
    const nextUpcoming = which === 'upcoming' ? value : notifyUpcoming;
    if (which === 'new') setNotifyNew(value);
    else setNotifyUpcoming(value);

    const { error } = await supabase.rpc('set_business_notification_prefs', {
      p_business_id: businessId,
      p_new_appointments: nextNew,
      p_upcoming_appointments: nextUpcoming,
    } as any);

    if (error) {
      console.error('Error guardando preferencias de notificaciones:', error);
      // Revertir el switch si no se pudo guardar.
      if (which === 'new') setNotifyNew(!value);
      else setNotifyUpcoming(!value);
      return;
    }
    setNotifSaved(true);
    setTimeout(() => setNotifSaved(false), 2500);
  };

  const handleDeviceToggle = async () => {
    if (!businessId || deviceBusy) return;
    setDeviceBusy(true);
    setDeviceError(null);
    try {
      if (deviceState === 'enabled') {
        await disablePushOnDevice();
      } else {
        const result = await enablePushOnDevice(businessId);
        if (!result.ok) {
          setDeviceError(
            result.error === 'denied'
              ? 'Bloqueaste las notificaciones del sitio. Habilitalas desde los ajustes del navegador.'
              : result.error === 'unsupported'
                ? 'Este navegador no soporta notificaciones push.'
                : 'No se pudo activar en este dispositivo. Intentá de nuevo.',
          );
        }
      }
    } finally {
      await refreshDeviceState();
      setDeviceBusy(false);
    }
  };

  const iosHint = isIosNotInstalled();

  if (!access.canSee('settings')) {
    return <NoAccess sectionLabel="de Configuración" currentTab="settings" />;
  }

  return (
    <DashboardLayout currentTab="settings">
      <div className="ed-shell">
        <div className="ed-shell-inner">
          {/* Header */}
          <div className="flex items-center gap-4 mb-8 ed-fade-in">
            <div className="ed-hero-icon">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.01a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </div>
            <div>
              <p className="ed-kicker">Configuración</p>
              <h1 className="ed-display mt-1" style={{ fontSize: 'clamp(1.5rem, 3vw, 2rem)', color: 'var(--ed-ink)' }}>Configuración</h1>
              <p className="text-sm mt-0.5" style={{ color: 'var(--ed-muted)' }}>Información de tu negocio</p>
            </div>
          </div>

          {/* Notificaciones */}
          <div className="mb-10 max-w-2xl">
            <h2 className="ed-section-label mb-4">Notificaciones</h2>

            {notifSaved && (
              <div
                className="flex items-center gap-2 text-sm font-semibold rounded-xl px-4 py-3 mb-4"
                style={{
                  color: 'var(--color-accent-ink)',
                  background: 'var(--ed-accent-tint)',
                  border: '1px solid color-mix(in srgb, var(--color-accent-fill) 28%, transparent)',
                }}
              >
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0">
                  <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                Preferencias guardadas.
              </div>
            )}

            <div className="ed-card p-6">
              <div className="space-y-5">
                {/* Toggle: turnos nuevos */}
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
                      Avisar turnos nuevos
                    </p>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                      Notificación cuando alguien reserva desde tu página pública. Los turnos que creás vos desde Neudi no avisan.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => saveNotificationPrefs('new', !(notifyNew ?? false))}
                    data-on={notifyNew ?? false}
                    disabled={notifyNew === null}
                    className="ed-switch shrink-0"
                    role="switch"
                    aria-checked={notifyNew ?? false}
                    aria-label="Avisar turnos nuevos"
                  />
                </div>

                <div style={{ borderTop: '1px solid var(--ed-hairline, rgba(0,0,0,0.06))' }} />

                {/* Toggle: turnos próximos */}
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
                      Recordar turnos por comenzar
                    </p>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                      Un resumen cada 30 minutos con los turnos confirmados que empiezan en la próxima media hora.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => saveNotificationPrefs('upcoming', !(notifyUpcoming ?? false))}
                    data-on={notifyUpcoming ?? false}
                    disabled={notifyUpcoming === null}
                    className="ed-switch shrink-0"
                    role="switch"
                    aria-checked={notifyUpcoming ?? false}
                    aria-label="Recordar turnos por comenzar"
                  />
                </div>

                <div style={{ borderTop: '1px solid var(--ed-hairline, rgba(0,0,0,0.06))' }} />

                {/* Estado del dispositivo */}
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <p className="text-sm font-semibold" style={{ color: 'var(--ed-ink)' }}>
                      Este dispositivo
                    </p>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--ed-muted)' }}>
                      {deviceState === 'enabled' && 'Notificaciones activas en este dispositivo.'}
                      {deviceState === 'off' && 'Activá las notificaciones para recibir los avisos acá.'}
                      {deviceState === 'denied' && 'Las notificaciones están bloqueadas para este sitio en el navegador.'}
                      {deviceState === 'unsupported' && 'Este navegador no soporta notificaciones push.'}
                      {deviceState === 'checking' && 'Comprobando el estado…'}
                    </p>
                    {deviceError && (
                      <p className="text-xs mt-1" style={{ color: 'var(--ed-danger, #e11d48)' }}>{deviceError}</p>
                    )}
                    {iosHint && deviceState !== 'enabled' && (
                      <p className="text-xs mt-1" style={{ color: 'var(--ed-muted)' }}>
                        En iPhone primero instalá la app: Safari → Compartir → «Agregar a pantalla de Inicio».
                      </p>
                    )}
                  </div>
                  {deviceState !== 'unsupported' && deviceState !== 'denied' && (
                    <button
                      type="button"
                      onClick={handleDeviceToggle}
                      disabled={deviceBusy || !businessId}
                      className="ed-btn shrink-0"
                    >
                      {deviceBusy ? '…' : deviceState === 'enabled' ? 'Desactivar' : 'Activar'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Plan / Suscripción Neudi (Fase A3) */}
          {businessId && (
            <PlanSettings businessId={businessId} role={role} />
          )}

          {/* Pagos (Mercado Pago + señas por transferencia) */}
          {business && businessId && (
            <PaymentsSettings business={business} businessId={businessId} role={role} />
          )}

          {/* Mis impuestos (para el resumen de Economía) */}
          {businessId && role === 'OWNER' && (
            <TaxesSettings businessId={businessId} />
          )}

          {/* Success message */}
          {saved && (
            <div
              className="flex items-center gap-2 text-sm font-semibold rounded-xl px-4 py-3 mb-6"
              style={{
                color: 'var(--color-accent-ink)',
                background: 'var(--ed-accent-tint)',
                border: '1px solid color-mix(in srgb, var(--color-accent-fill) 28%, transparent)',
              }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="shrink-0 mt-0.5">
                <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              Configuración guardada correctamente.
            </div>
          )}

          {/* Save error */}
          {saveError && (
            <div
              className="flex items-center gap-2 text-sm font-semibold rounded-xl px-4 py-3 mb-6"
              style={{
                color: '#BE123C',
                background: 'rgba(244,63,94,0.08)',
                border: '1px solid rgba(244,63,94,0.28)',
              }}
            >
              {saveError}
            </div>
          )}

          {/* Form — datos reales del negocio (RLS: solo OWNER actualiza) */}
          <form onSubmit={handleSubmit} className="ed-card p-6 max-w-2xl">
            <div className="space-y-5">
              <div>
                <label htmlFor="businessName" className="ed-section-label">Nombre del negocio</label>
                <input
                  id="businessName"
                  type="text"
                  placeholder="Peluquería Juan"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  className="ed-input"
                />
              </div>
              <div>
                <label htmlFor="email" className="ed-section-label">Email de contacto</label>
                <input
                  id="email"
                  type="email"
                  placeholder="contacto@tunegocio.com"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  className="ed-input"
                />
              </div>
              <div>
                <label htmlFor="phone" className="ed-section-label">Teléfono</label>
                <input
                  id="phone"
                  type="tel"
                  placeholder="+54 9 11 2345-6789"
                  value={formPhone}
                  onChange={(e) => setFormPhone(e.target.value)}
                  className="ed-input"
                />
              </div>
              <div>
                <label htmlFor="address" className="ed-section-label">Dirección</label>
                <input
                  id="address"
                  type="text"
                  placeholder="Av. Corrientes 1234, CABA"
                  value={formAddress}
                  onChange={(e) => setFormAddress(e.target.value)}
                  className="ed-input"
                />
              </div>

              {/* Booking URL — se genera del slug real del negocio */}
              <div>
                <label htmlFor="bookingUrl" className="ed-section-label">Link de reserva</label>
                <div className="flex gap-2">
                  <input
                    id="bookingUrl"
                    type="text"
                    value={bookingUrl}
                    readOnly
                    className="ed-input"
                    style={{
                      background: 'var(--ed-paper-deep)',
                      color: 'var(--ed-muted)',
                      fontFamily: 'var(--ed-font-mono)',
                      fontSize: '12px',
                    }}
                  />
                  <button type="button" onClick={handleCopyBookingUrl} className="ed-btn shrink-0">
                    {copied ? '¡Copiado!' : 'Copiar'}
                  </button>
                </div>
                <p className="text-xs mt-1.5" style={{ color: 'var(--ed-muted)' }}>
                  Compartí este link para que tus clientes reserven online.
                </p>
              </div>

              {/* Save */}
              <div className="pt-2">
                <button type="submit" className="ed-cta" disabled={saving || !access.canEdit('settings')}>
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                    <polyline points="17,21 17,13 7,13 7,21" />
                    <polyline points="7,3 7,8 15,8" />
                  </svg>
                  {saving ? 'Guardando…' : 'Guardar cambios'}
                </button>
              </div>
            </div>
          </form>

          {/* Fidelidad (estampitas): solo OWNER/ADMIN pueden guardar (RLS) */}
          {(role === 'OWNER' || role === 'ADMIN') && businessId && (
            <div className="mt-10 max-w-2xl">
              <h2 className="ed-section-label mb-4">Fidelidad</h2>
              <LoyaltySettings businessId={businessId} />
            </div>
          )}

          {/* Mensajes de WhatsApp predeterminados: solo OWNER/ADMIN (RLS) */}
          {(role === 'OWNER' || role === 'ADMIN') && businessId && (
            <div className="mt-10 max-w-2xl">
              <h2 className="ed-section-label mb-4">Mensajes de WhatsApp</h2>
              <WspSettings businessId={businessId} />
            </div>
          )}

          {/* Appearance */}
          <div className="mt-10 max-w-2xl">
            <h2 className="ed-section-label mb-4">Apariencia</h2>
            <div className="ed-card p-6">
              <AppearanceSettings />
            </div>
          </div>

          {/* Danger zone */}
          <div className="mt-10 max-w-2xl">
            <h2 className="ed-section-label mb-4 ed-danger-text">Zona de peligro</h2>
            <div className="ed-card p-5" style={{ border: '1px solid rgba(244,63,94,0.32)' }}>
              <p className="text-sm mb-4" style={{ color: 'var(--ed-muted)' }}>Eliminar tu cuenta es irreversible. Todos los datos de tu negocio serán eliminados permanentemente.</p>
              <button type="button" className="ed-btn-danger">Eliminar cuenta</button>
            </div>
          </div>
        </div>
      </div>
    </DashboardLayout>
  );
}
