import * as React from 'react';
import { Modal } from '@/components/ui/Modal';

/**
 * Floating search bar (bottom sheet) deployed by the FAB search button.
 * Only the input field floats — the caller's list filters live via
 * `query` (share the same state as the page's toolbar search input).
 * Closes via swipe-down (the panel follows the finger and closes past
 * ~80px, otherwise springs back), backdrop tap, the × button, or the
 * system back gesture — pair this with useModalBackGesture(open, close).
 */
export function FloatingSearchBar({ open, query, onQueryChange, onClose, placeholder, ariaLabel }: {
  open: boolean;
  query: string;
  onQueryChange: (value: string) => void;
  onClose: () => void;
  placeholder: string;
  ariaLabel: string;
}) {
  const dragStartY = React.useRef<number | null>(null);
  const [dragY, setDragY] = React.useState(0);
  const [dragging, setDragging] = React.useState(false);

  if (!open) return null;

  return (
    <Modal
      backdropClassName="fixed inset-0 z-50 bg-black/25"
      onBackdropClick={onClose}
      panelClassName="fixed inset-x-4 bottom-8 z-[60] sm:inset-x-auto sm:left-1/2 sm:bottom-12 sm:-translate-x-1/2 sm:w-full sm:max-w-lg"
    >
      <div
        className="ed-modal-panel rounded-3xl overflow-hidden flex items-center gap-3 px-5 py-4"
        style={{
          transform: dragY ? `translateY(${dragY}px)` : undefined,
          transition: dragging ? 'none' : 'transform 0.25s ease',
        }}
        onTouchStart={(e) => {
          dragStartY.current = e.touches[0].clientY;
          setDragging(true);
        }}
        onTouchMove={(e) => {
          if (dragStartY.current === null) return;
          // Only downward drags move the sheet.
          setDragY(Math.max(0, e.touches[0].clientY - dragStartY.current));
        }}
        onTouchEnd={() => {
          if (dragY > 80) {
            onClose();
            setDragY(0);
          } else {
            setDragY(0);
          }
          dragStartY.current = null;
          setDragging(false);
        }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" style={{ color: 'var(--color-accent-600)' }} aria-hidden="true">
          <circle cx="11" cy="11" r="8" />
          <path d="M21 21l-4.35-4.35" />
        </svg>
        <input
          autoFocus
          type="text"
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder={placeholder}
          aria-label={ariaLabel}
          className="flex-1 min-w-0 bg-transparent outline-none text-sm font-medium"
          style={{ color: 'var(--ed-ink)' }}
        />
        {query && (
          <button
            type="button"
            onClick={() => onQueryChange('')}
            className="w-7 h-7 flex items-center justify-center rounded-lg transition-colors shrink-0"
            style={{ color: 'var(--ed-muted)' }}
            aria-label="Limpiar búsqueda"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
              <path d="M18 6L6 18M6 6l12 12" />
            </svg>
          </button>
        )}
        <button
          type="button"
          onClick={onClose}
          className="w-8 h-8 flex items-center justify-center rounded-xl transition-colors shrink-0"
          style={{ color: 'var(--ed-muted)' }}
          aria-label="Cerrar búsqueda"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
            <path d="M18 6L6 18M6 6l12 12" />
          </svg>
        </button>
      </div>
    </Modal>
  );
}