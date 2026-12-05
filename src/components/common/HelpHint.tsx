import * as React from 'react';
import { Modal } from '@/components/ui/Modal';
import { useModalBackGesture } from '@/hooks/useModalBackGesture';

/**
 * Mini botón "?" que abre la ayuda del elemento al que acompaña
 * (tarjetas de métricas, títulos de sección, etc.).
 */
export function HelpButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`Qué es "${label}"? Ayuda`}
      title={`Qué es "${label}"?`}
      className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 transition-opacity hover:opacity-70"
      style={{ border: '1px solid var(--ed-hairline)', color: 'var(--ed-muted)', background: 'var(--ed-surface)' }}
    >
      ?
    </button>
  );
}

/**
 * Modal de ayuda: respeta el tema (variables --ed-*), cierra con el gesto
 * "back" del sistema y hace scroll interno cuando el contenido es largo.
 */
export function HelpModal({
  title,
  onClose,
  wide,
  children,
}: {
  title: string;
  onClose: () => void;
  /** Panel más ancho (para contenido con capturas). */
  wide?: boolean;
  children: React.ReactNode;
}) {
  // El modal se monta condicionalmente, así que el gesto vive siempre activo.
  useModalBackGesture(true, onClose);

  return (
    <Modal
      backdropClassName="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm"
      onBackdropClick={onClose}
      panelClassName={`fixed inset-x-4 top-1/2 -translate-y-1/2 z-[60] sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full ${wide ? 'sm:max-w-lg' : 'sm:max-w-sm'}`}
      role="dialog"
      ariaModal
    >
      <div
        className="help-scroll rounded-3xl p-5 sm:p-6 max-h-[85vh] overflow-y-auto"
        style={{ background: 'var(--ed-paper-deep)', border: '1px solid var(--ed-hairline)' }}
      >
        <div className="flex items-start justify-between gap-3 mb-4">
          <h3 className="text-base font-bold" style={{ color: 'var(--ed-ink)' }}>
            {title}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 flex items-center justify-center rounded-xl shrink-0"
            style={{ color: 'var(--ed-muted)' }}
            aria-label="Cerrar ayuda"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        </div>
        {children}
      </div>
    </Modal>
  );
}

/** Ítem de la lista de ayuda: término en negrita + explicación. */
export function HelpItem({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2.5">
      <span
        className="w-1.5 h-1.5 rounded-full mt-2 shrink-0"
        style={{ background: 'var(--color-accent-fill)' }}
        aria-hidden="true"
      />
      <p className="text-sm leading-relaxed" style={{ color: 'var(--ed-ink-soft)' }}>
        <strong style={{ color: 'var(--ed-ink)' }}>{term}:</strong> {children}
      </p>
    </li>
  );
}

/** Captura de pantalla embebida en la ayuda (ruta relativa a public/help/). */
export function HelpShot({ src, alt, caption }: { src: string; alt: string; caption?: string }) {
  return (
    <figure className="mt-5">
      <img
        src={`${import.meta.env.BASE_URL}help/${src}`}
        alt={alt}
        loading="lazy"
        className="w-full rounded-2xl"
        style={{ border: '1px solid var(--ed-hairline)' }}
      />
      {caption && (
        <figcaption className="text-xs mt-2 leading-relaxed" style={{ color: 'var(--ed-muted)' }}>
          {caption}
        </figcaption>
      )}
    </figure>
  );
}