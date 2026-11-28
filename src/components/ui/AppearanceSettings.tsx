import {
  useTheme,
  THEMES,
  FAMILY_LABELS,
  type ThemeFamily,
  type ResolvedTheme,
} from '@/contexts/ThemeContext';

const THEME_LABELS: Record<ResolvedTheme, string> = {
  'pastel-claro': 'Pastel claro',
  'pastel-oscuro': 'Pastel oscuro',
  'armonioso-claro': 'Armonioso claro',
  'armonioso-oscuro': 'Armonioso oscuro',
};

const THEME_DESCRIPTIONS: Record<ThemeFamily, string> = {
  pastel: 'Rosado y tinta suave',
  armonioso: 'Verde salvia y arena',
};

const SWATCHES: Record<ResolvedTheme, string> = {
  'pastel-claro': 'linear-gradient(135deg,#fdeef6 0%,#c0407c 100%)',
  'pastel-oscuro': 'linear-gradient(135deg,#332339 0%,#f29ac1 100%)',
  'armonioso-claro': 'linear-gradient(135deg,#f6f1e9 0%,#33786b 100%)',
  'armonioso-oscuro': 'linear-gradient(135deg,#101a15 0%,#58d2a5 100%)',
};

export default function AppearanceSettings() {
  const { family, mode, theme, setFamily, setMode, setTheme } = useTheme();
  const isAuto = mode === 'auto';

  return (
    <div className="space-y-6">
      {/* Tema */}
      <div>
        <h3 className="text-sm font-semibold text-[var(--color-text-primary)] mb-1">Tema</h3>
        <p className="text-xs text-[var(--color-text-secondary)] mb-3">
          Elegí tu tema. Los colores se aplican a toda la app.
        </p>
        <div className="grid grid-cols-2 gap-2.5">
          {THEMES.map((t) => {
            const active = !isAuto && t === theme;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTheme(t)}
                aria-pressed={active}
                className={`group flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-all ${
                  active
                    ? 'border-[var(--color-accent-500)] bg-[color-mix(in_srgb,var(--color-accent-500)_12%,transparent)] shadow-sm'
                    : 'border-[var(--color-border-primary)] bg-[var(--color-bg-surface)] hover:bg-[var(--color-bg-surface-hover)]'
                }`}
              >
                <span
                  className="h-8 w-8 shrink-0 rounded-lg ring-1 ring-black/10 dark:ring-white/20 shadow-inner"
                  style={{ background: SWATCHES[t] }}
                  aria-hidden="true"
                />
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[var(--color-text-primary)] leading-tight truncate">
                    {THEME_LABELS[t]}
                  </span>
                  <span className="block text-[10px] leading-tight text-[var(--color-text-secondary)] truncate">
                    {THEME_DESCRIPTIONS[t.split('-')[0] as ThemeFamily]}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Automático */}
      <div>
        <h3 className="text-sm font-semibold text-[var(--color-text-primary)] mb-1">Automático</h3>
        <p className="text-xs text-[var(--color-text-secondary)] mb-3">
          Seguir el tema del sistema. Se conserva la familia elegida{' '}
          <span className="font-semibold text-[var(--color-text-primary)]">
            ({FAMILY_LABELS[family]})
          </span>
          .
        </p>
        <label
          className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-all ${
            isAuto
              ? 'border-[var(--color-accent-500)] bg-[color-mix(in_srgb,var(--color-accent-500)_12%,transparent)]'
              : 'border-[var(--color-border-primary)] bg-[var(--color-bg-surface)] hover:bg-[var(--color-bg-surface-hover)]'
          }`}
        >
          <div className="flex items-center gap-3">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-[var(--color-text-secondary)]">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" />
            </svg>
            <div>
              <p className="text-sm font-medium text-[var(--color-text-primary)]">Seguir el sistema</p>
              <p className="text-[11px] text-[var(--color-text-secondary)]">Claro u oscuro según el SO</p>
            </div>
          </div>
          <span
            role="switch"
            aria-checked={isAuto}
            onClick={(e) => {
              e.preventDefault();
              setMode(isAuto ? 'claro' : 'auto');
            }}
            className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
              isAuto ? 'bg-[var(--color-accent-500)]' : 'bg-[var(--ed-hairline)]'
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                isAuto ? 'translate-x-[22px]' : 'translate-x-0.5'
              }`}
              aria-hidden="true"
            />
          </span>
        </label>
      </div>

      {/* Familia (solo visible en automático) */}
      {isAuto && (
        <div>
          <h3 className="text-sm font-semibold text-[var(--color-text-primary)] mb-1">Familia</h3>
          <p className="text-xs text-[var(--color-text-secondary)] mb-3">La acentuación que se conserva en modo auto.</p>
          <div className="grid grid-cols-2 gap-2.5">
            {(['pastel', 'armonioso'] as ThemeFamily[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFamily(f)}
                aria-pressed={family === f}
                className={`rounded-xl border px-3 py-2.5 text-center transition-all ${
                  family === f
                    ? 'border-[var(--color-accent-500)] bg-[color-mix(in_srgb,var(--color-accent-500)_12%,transparent)]'
                    : 'border-[var(--color-border-primary)] bg-[var(--color-bg-surface)] hover:bg-[var(--color-bg-surface-hover)]'
                }`}
              >
                <span className="block text-sm font-semibold text-[var(--color-text-primary)]">
                  {FAMILY_LABELS[f]}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
