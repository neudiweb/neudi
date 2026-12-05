import * as React from 'react';
import { DashboardLayout } from '@/components/layout/DashboardLayout';
import AppearanceSettings from '@/components/ui/AppearanceSettings';

export function DashboardSettings() {
  const [saved, setSaved] = React.useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setSaved(true);
    setTimeout(() => setSaved(false), 3000);
  };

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

          {/* Form */}
          <form onSubmit={handleSubmit} className="ed-card p-6 max-w-2xl">
            <div className="space-y-5">
              <div>
                <label htmlFor="businessName" className="ed-section-label">Nombre del negocio</label>
                <input id="businessName" type="text" placeholder="Peluquería Juan" defaultValue="Peluquería Juan" className="ed-input" />
              </div>
              <div>
                <label htmlFor="ownerName" className="ed-section-label">Nombre del titular</label>
                <input id="ownerName" type="text" placeholder="Juan Pérez" defaultValue="Juan Pérez" className="ed-input" />
              </div>
              <div>
                <label htmlFor="email" className="ed-section-label">Email de contacto</label>
                <input id="email" type="email" placeholder="contacto@peluqueriajuan.com" defaultValue="info@peluqueriajuan.com" className="ed-input" />
              </div>
              <div>
                <label htmlFor="phone" className="ed-section-label">Teléfono</label>
                <input id="phone" type="tel" placeholder="+54 9 11 2345-6789" defaultValue="+54 9 11 2345-6789" className="ed-input" />
              </div>
              <div>
                <label htmlFor="address" className="ed-section-label">Dirección</label>
                <input id="address" type="text" placeholder="Av. Corrientes 1234, CABA" defaultValue="Av. Corrientes 1234, CABA" className="ed-input" />
              </div>

              {/* Booking URL */}
              <div>
                <label htmlFor="bookingUrl" className="ed-section-label">Link de reserva</label>
                <div className="flex gap-2">
                  <input
                    id="bookingUrl"
                    type="text"
                    value="https://neudi.app/peluqueria-juan"
                    readOnly
                    className="ed-input"
                    style={{
                      background: 'var(--ed-paper-deep)',
                      color: 'var(--ed-muted)',
                      fontFamily: 'var(--ed-font-mono)',
                      fontSize: '12px',
                    }}
                  />
                  <button type="button" className="ed-btn shrink-0">Copiar</button>
                </div>
              </div>

              {/* Save */}
              <div className="pt-2">
                <button type="submit" className="ed-cta">
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
                    <polyline points="17,21 17,13 7,13 7,21" />
                    <polyline points="7,3 7,8 15,8" />
                  </svg>
                  Guardar cambios
                </button>
              </div>
            </div>
          </form>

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
