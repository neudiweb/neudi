import { useScrollReveal } from '@/hooks/useScrollReveal';

/**
 * Round floating action buttons anchored at the bottom of the viewport:
 * a secondary glass "search" button and an optional primary accent "+"
 * button. Mobile: one button per bottom corner. From `sm` up: side by
 * side, centered over the content column. They slide in once the page
 * header/toolbar scroll out of view. `label`s are only used for screen
 * readers/tooltips; the buttons themselves show no text.
 */
export function FloatingActionButtons({ onAdd, onSearch, showSearch = true, addLabel, searchLabel }: {
  onAdd?: () => void;
  onSearch?: () => void;
  showSearch?: boolean;
  addLabel?: string;
  searchLabel?: string;
}) {
  const { sentinelRef, visible } = useScrollReveal<HTMLSpanElement>();

  return (
    <>
      {/* Sentinel: height 0, sits after the header controls */}
      <span ref={sentinelRef} aria-hidden="true" style={{ display: 'block', height: 0 }} />

      <div className="ed-fabs" data-show={visible} role="group" aria-label="Acciones rápidas">
        {showSearch && onSearch && (
          <button
            type="button"
            onClick={onSearch}
            className="ed-fab ed-fab-secondary"
            aria-label={searchLabel ?? 'Buscar'}
            title={searchLabel ?? 'Buscar'}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8" />
              <path d="M21 21l-4.35-4.35" />
            </svg>
          </button>
        )}
        {onAdd && (
          <button
            type="button"
            onClick={onAdd}
            className="ed-fab"
            aria-label={addLabel ?? 'Agregar'}
            title={addLabel ?? 'Agregar'}
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
              <path d="M12 5v14M5 12h14" strokeLinecap="round" />
            </svg>
          </button>
        )}
      </div>
    </>
  );
}