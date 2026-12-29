import * as React from 'react';
import { isUiSoundEnabled, setUiSoundEnabled, playClick } from '@/lib/uiSound';

/**
 * Botón para activar/silenciar los ruiditos de la UI (cobros, acciones).
 * Comparte la preferencia con el Almacén (mismo localStorage). Al reactivar
 * hace un tick de prueba para confirmar que sigue funcionando.
 */
export function SoundToggle() {
  const [on, setOn] = React.useState(() => isUiSoundEnabled());

  const toggle = () => {
    const next = !on;
    setOn(next);
    setUiSoundEnabled(next);
    if (next) playClick();
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={on ? 'Silenciar sonidos' : 'Activar sonidos'}
      title={on ? 'Sonidos activados (click para silenciar)' : 'Sonidos silenciados (click para activar)'}
      className="flex items-center justify-center rounded-xl px-2.5 py-2 transition-all duration-200 hover:bg-[var(--ed-surface-hover)] hover:scale-105"
      style={{ color: on ? 'var(--ed-ink-soft)' : 'var(--ed-muted)', opacity: on ? 1 : 0.55 }}
    >
      {on ? (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
      ) : (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <line x1="23" y1="9" x2="17" y2="15" />
          <line x1="17" y1="9" x2="23" y2="15" />
        </svg>
      )}
    </button>
  );
}