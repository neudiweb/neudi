import * as React from 'react';
import { createPortal } from 'react-dom';

export interface DropdownOption {
  value: string;
  label: string;
}

/**
 * Themed dropdown replacing native <select> (whose open list can't be
 * styled). The trigger looks like an .ed-input-style control (pass
 * `triggerClassName` to match the surrounding design); the menu renders
 * through a portal with fixed positioning so ancestor `overflow` rules
 * never clip it. Opens upward when there isn't room below.
 *
 * Closes on outside tap, Escape, or page scroll (the fixed menu would
 * detach from the trigger) — scrolling INSIDE the menu is fine.
 */
export function DropdownSelect({ value, options, onChange, disabled, ariaLabel, triggerClassName, triggerStyle }: {
  value: string;
  options: DropdownOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  ariaLabel: string;
  triggerClassName?: string;
  triggerStyle?: React.CSSProperties;
}) {
  const [open, setOpen] = React.useState(false);
  const [pos, setPos] = React.useState<{ left: number; width: number; top?: number; bottom?: number } | null>(null);
  const btnRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!btnRef.current?.contains(t) && !menuRef.current?.contains(t)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    // The menu is fixed-positioned, so it would detach from the trigger
    // while the page scrolls under it. Scrolling INSIDE the menu (to
    // reach options past the max-height) must not close it.
    const onScroll = (e: Event) => {
      const t = e.target;
      if (t instanceof Node && menuRef.current?.contains(t)) return;
      setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const toggle = () => {
    if (open) { setOpen(false); return; }
    const r = btnRef.current!.getBoundingClientRect();
    // Open upward when there isn't enough room below (menu ≈ 280px tall).
    const openUp = window.innerHeight - r.bottom < 290 && r.top > 290;
    setPos(openUp
      ? { left: r.left, width: r.width, bottom: window.innerHeight - r.top + 6 }
      : { left: r.left, width: r.width, top: r.bottom + 6 });
    setOpen(true);
  };

  const selected = options.find((o) => o.value === value);

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={toggle}
        className={triggerClassName ?? 'ed-input flex items-center justify-between gap-2 text-left'}
        style={{
          opacity: disabled ? 0.6 : 1,
          cursor: disabled ? 'not-allowed' : 'pointer',
          ...triggerStyle,
        }}
      >
        <span className="tabular-nums font-medium truncate">{selected?.label ?? value}</span>
        <svg
          width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5"
          className="shrink-0"
          style={{ color: 'var(--ed-muted)', transition: 'transform .15s ease', transform: open ? 'rotate(180deg)' : undefined }}
          aria-hidden="true"
        >
          <polyline points="6 9 12 15 18 9" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open && pos && createPortal(
        <div
          ref={menuRef}
          role="listbox"
          aria-label={ariaLabel}
          className="fixed z-[65] rounded-xl border p-1 shadow-xl"
          style={{
            left: pos.left,
            width: pos.width,
            top: pos.top,
            bottom: pos.bottom,
            maxHeight: 272,
            overflowY: 'auto',
            backgroundColor: 'color-mix(in srgb, var(--ed-surface) 97%, transparent)',
            borderColor: 'var(--ed-hairline)',
          }}
        >
          {options.map((o) => {
            const isSelected = o.value === value;
            return (
              <button
                key={o.value}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => { onChange(o.value); setOpen(false); }}
                className="w-full flex items-center justify-between rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors hover:bg-[var(--ed-surface-hover)]"
                style={{
                  color: isSelected ? 'var(--color-accent-ink)' : 'var(--ed-ink-soft)',
                  background: isSelected ? 'color-mix(in srgb, var(--color-accent-fill) 10%, transparent)' : undefined,
                }}
              >
                <span className="tabular-nums">{o.label}</span>
                {isSelected && (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" aria-hidden="true">
                    <path d="M20 6L9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                )}
              </button>
            );
          })}
        </div>,
        document.body
      )}
    </>
  );
}