import * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useTheme, THEMES, type ResolvedTheme } from '@/contexts/ThemeContext';

type ThemeToggleVariant = 'auth' | 'landing' | 'pill';

const THEME_LABELS: Record<ResolvedTheme, string> = {
  'pastel-claro': 'Pastel claro',
  'pastel-oscuro': 'Pastel oscuro',
  'armonioso-claro': 'Armonioso claro',
  'armonioso-oscuro': 'Armonioso oscuro',
};

const swatchFor = (theme: ResolvedTheme) =>
  theme === 'pastel-claro' ? 'linear-gradient(135deg,#fdeef6 0%,#c0407c 100%)'
  : theme === 'pastel-oscuro' ? 'linear-gradient(135deg,#332339 0%,#f29ac1 100%)'
  : theme === 'armonioso-claro' ? 'linear-gradient(135deg,#f6f1e9 0%,#33786b 100%)'
  : 'linear-gradient(135deg,#101a15 0%,#58d2a5 100%)';

/** Dot representing the "Automático" (system) option: half light, half dark. */
const AUTO_SWATCH =
  'linear-gradient(135deg,#fafaf9 0%,#fafaf9 49%,#1c1917 51%,#1c1917 100%)';

function SwatchDot({ theme, className }: { theme: ResolvedTheme; className: string }) {
  return (
    <span
      className={`${className} rounded-full shadow-inner ring-1 ring-black/10 dark:ring-white/20`}
      style={{ background: swatchFor(theme) }}
      aria-hidden="true"
    />
  );
}

/**
 * Selector de tema compartido (dropdown/popover).
 *
 * - `auth` (default): botón circular fijo (Login/Register).
 * - `landing`: botón circular estilado por la landing.
 * - `pill`: botón compacto (Dashboard).
 *
 * Muestra solo la bolita de cada tema (sin nombres ni iconos).
 */
export function ThemeToggle({
  variant = 'auth',
}: {
  variant?: ThemeToggleVariant;
}) {
  const { mode, theme, setTheme, setMode } = useTheme();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const isAuto = mode === 'auto';

  const triggerBase =
    variant === 'pill'
      ? 'relative flex items-center justify-center gap-2 rounded-xl px-2.5 py-2 text-xs font-medium transition-all duration-200 hover:bg-[var(--ed-surface-hover)] hover:scale-105 text-[var(--ed-ink-soft)] hover:text-[var(--ed-ink)]'
      : variant === 'landing'
      ? 'relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-full border border-[var(--lp-hairline-strong)] bg-[var(--lp-surface)] text-[var(--lp-ink-2)] transition-all duration-200 hover:scale-105 hover:text-[var(--lp-accent)]'
      : 'relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--ed-hairline)] bg-[var(--ed-surface)] shadow-lg shadow-[var(--ed-hairline)] backdrop-blur-sm transition-all duration-300 hover:scale-105';

  const popover = (
    <div
      role="menu"
      aria-label="Seleccionar tema"
      className={`absolute right-0 z-50 mt-2 w-[208px] rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-surface)] p-2 shadow-xl backdrop-blur-xl origin-top-right transition-all duration-150 ${
        open ? 'scale-100 opacity-100' : 'scale-95 opacity-0 invisible pointer-events-none'
      }`}
      style={{ backgroundColor: 'color-mix(in srgb, var(--color-bg-surface) 94%, transparent)' }}
    >
      <div className="grid grid-cols-4 gap-1">
        {THEMES.map((t) => {
          const active = mode !== 'auto' && t === theme;
          return (
            <button
              key={t}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              aria-label={THEME_LABELS[t]}
              title={THEME_LABELS[t]}
              onClick={() => { setTheme(t); setOpen(false); }}
              className={`group flex items-center justify-center rounded-xl border p-2 transition-all duration-150 ${
                active
                  ? 'border-[var(--color-accent-fill)] bg-[color-mix(in_srgb,var(--color-accent-fill)_12%,transparent)]'
                  : 'border-transparent hover:bg-[var(--color-bg-surface-hover)]'
              }`}
            >
              <SwatchDot theme={t} className="h-7 w-7" />
            </button>
          );
        })}
      </div>

      <div className="my-1.5 h-px bg-[var(--color-border-primary)]" />

      <button
        type="button"
        role="menuitemradio"
        aria-checked={isAuto}
        aria-label="Automático"
        title="Automático"
        onClick={() => { setMode('auto'); setOpen(false); }}
        className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-2 transition-colors duration-150 ${
          isAuto
            ? 'bg-[color-mix(in_srgb,var(--color-accent-fill)_12%,transparent)]'
            : 'hover:bg-[var(--color-bg-surface-hover)]'
        }`}
      >
        <span
          className="h-6 w-6 shrink-0 rounded-full shadow-inner ring-1 ring-black/10 dark:ring-white/20"
          style={{ background: AUTO_SWATCH }}
          aria-hidden="true"
        />
        {isAuto && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="ml-auto text-[var(--color-accent-500)]">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        )}
      </button>
    </div>
  );

  if (variant === 'landing') {
    return (
      <div ref={rootRef} className="relative">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Cambiar tema"
          title="Cambiar tema"
          onClick={() => setOpen(!open)}
          className={triggerBase}
        >
          {isAuto ? (
            <span
              className="rounded-full shadow-inner ring-1 ring-black/10 dark:ring-white/20"
              style={{ background: AUTO_SWATCH, height: '18px', width: '18px' }}
              aria-hidden="true"
            />
          ) : (
            <SwatchDot theme={theme} className="h-[18px] w-[18px]" />
          )}
        </button>
        {popover}
      </div>
    );
  }

  if (variant === 'pill') {
    return (
      <div ref={rootRef} className="relative">
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Cambiar tema"
          title="Cambiar tema"
          onClick={() => setOpen(!open)}
          className={triggerBase}
        >
          {isAuto ? (
            <span
              className="rounded-full shadow-inner ring-1 ring-black/10 dark:ring-white/20"
              style={{ background: AUTO_SWATCH, height: '20px', width: '20px' }}
              aria-hidden="true"
            />
          ) : (
            <SwatchDot theme={theme} className="h-5 w-5" />
          )}
        </button>
        {popover}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="fixed top-4 right-4 z-50">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Cambiar tema"
        title="Cambiar tema"
        onClick={() => setOpen(!open)}
        className={triggerBase}
      >
        {isAuto ? (
          <span
            className="rounded-full shadow-inner ring-1 ring-black/10 dark:ring-white/20"
            style={{ background: AUTO_SWATCH, height: '18px', width: '18px' }}
            aria-hidden="true"
          />
        ) : (
          <SwatchDot theme={theme} className="h-[18px] w-[18px]" />
        )}
      </button>
      {popover}
    </div>
  );
}
