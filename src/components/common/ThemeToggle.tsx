import * as React from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  useTheme,
  THEMES,
  FAMILY_LABELS,
  type ThemeFamily,
  type ResolvedTheme,
} from '@/contexts/ThemeContext';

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

/**
 * Selector de tema compartido (dropdown/popover).
 *
 * - `auth` (default): botón circular fijo (Login/Register).
 * - `landing`: botón circular estilado por la landing.
 * - `pill`: botón con etiqueta (Dashboard).
 *
 * Muestra los 4 temas (Pastel / Armonioso x Claro / Oscuro) + automático.
 */
export function ThemeToggle({
  variant = 'auth',
  isDark: isDarkProp,
}: {
  variant?: ThemeToggleVariant;
  isDark?: boolean;
}) {
  const { family, mode, theme, setTheme, setMode, setFamily } = useTheme();
  const isDark = isDarkProp ?? theme.endsWith('-oscuro');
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

  const sunIcon = (className = '') => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
    </svg>
  );

  const moonIcon = (className = '') => (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  );

  const chevron = (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className={`opacity-70 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );

  const isAuto = mode === 'auto';

  const triggerBase =
    variant === 'pill'
      ? 'relative flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium transition-all duration-200 hover:bg-[var(--ed-surface-hover)] text-[var(--ed-ink-soft)] hover:text-[var(--ed-ink)]'
      : variant === 'landing'
      ? 'relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center gap-0.5 rounded-full border border-[var(--lp-hairline-strong)] bg-[var(--lp-surface)] text-[var(--lp-ink-2)] transition-all duration-200 hover:scale-105 hover:text-[var(--lp-accent)]'
      : 'relative flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[var(--ed-hairline)] bg-[var(--ed-surface)] shadow-lg shadow-[var(--ed-hairline)] backdrop-blur-sm transition-all duration-300 hover:scale-105';

  const popover = (
    <div
      role="menu"
      aria-label="Seleccionar tema"
      className={`absolute right-0 z-50 mt-2 w-[248px] rounded-2xl border border-[var(--color-border-primary)] bg-[var(--color-bg-surface)] p-2 shadow-xl backdrop-blur-xl origin-top-right transition-all duration-150 ${
        open ? 'scale-100 opacity-100' : 'scale-95 opacity-0 invisible pointer-events-none'
      }`}
      style={{ backgroundColor: 'color-mix(in srgb, var(--color-bg-surface) 94%, transparent)' }}
    >
      <p className="px-2.5 pb-1.5 pt-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--color-text-secondary)]">
        Temas
      </p>
      <div className="grid grid-cols-2 gap-1.5">
        {THEMES.map((t) => {
          const active = mode !== 'auto' && t === theme;
          return (
            <button
              key={t}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              onClick={() => { setTheme(t); setOpen(false); }}
              className={`group flex flex-col items-center gap-1.5 rounded-xl border p-2.5 transition-all duration-150 ${
                active
                  ? 'border-[var(--color-accent-500)] bg-[color-mix(in_srgb,var(--color-accent-500)_12%,transparent)]'
                  : 'border-transparent hover:bg-[var(--color-bg-surface-hover)]'
              }`}
            >
              <span
                className="h-6 w-6 rounded-full shadow-inner ring-1 ring-black/10 dark:ring-white/20"
                style={{ background: swatchFor(t) }}
                aria-hidden="true"
              />
              <span className="text-[10px] font-medium leading-tight text-center text-[var(--color-text-primary)]">
                {THEME_LABELS[t]}
              </span>
            </button>
          );
        })}
      </div>

      <div className="my-2 h-px bg-[var(--color-border-primary)]" />

      <button
        type="button"
        role="menuitemradio"
        aria-checked={isAuto}
        onClick={() => { setMode('auto'); setOpen(false); }}
        className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors duration-150 ${
          isAuto
            ? 'bg-[color-mix(in_srgb,var(--color-accent-500)_12%,transparent)]'
            : 'hover:bg-[var(--color-bg-surface-hover)]'
        }`}
      >
        <span className="flex h-6 w-6 items-center justify-center rounded-full border border-[var(--color-border-strong)] text-[var(--color-text-secondary)]">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="4" />
            <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
          </svg>
        </span>
        <span className="flex-1">
          <span className="block text-xs font-semibold text-[var(--color-text-primary)]">Automático</span>
          <span className="block text-[10px] leading-tight text-[var(--color-text-secondary)]">
            Sigue el tema del sistema
          </span>
        </span>
        {isAuto && (
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--color-accent-500)]">
            <path d="M20 6 9 17l-5-5" />
          </svg>
        )}
      </button>

      {mode === 'auto' && (
        <p className="px-2.5 pb-1 pt-1.5 text-[10px] text-[var(--color-text-secondary)]">
          Familia: {FAMILY_LABELS[family]}
        </p>
      )}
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
          {isDark ? sunIcon() : moonIcon()}
          <span className="sr-only">{open ? 'Cerrar' : 'Abrir'} selector de tema</span>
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
          {isDark ? sunIcon() : moonIcon()}
          <span className="hidden xl:inline">{isAuto ? 'Automático' : THEME_LABELS[theme]}</span>
          {chevron}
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
        className={`${triggerBase} ${isDark ? 'text-[var(--ed-muted)]' : 'text-[var(--ed-ink-soft)]'}`}
      >
        {isDark ? sunIcon('text-[var(--ed-muted)]') : moonIcon('text-[var(--ed-ink-soft)]')}
      </button>
      {popover}
    </div>
  );
}
