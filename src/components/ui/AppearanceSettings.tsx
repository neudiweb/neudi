import {
  useTheme,
  THEMES,
  type ThemeFamily,
} from '@/contexts/ThemeContext';
import type { ResolvedTheme } from '@/contexts/ThemeContext';

const THEME_LABELS: Record<ResolvedTheme, string> = {
  'pastel-claro': 'Pastel claro',
  'pastel-oscuro': 'Pastel oscuro',
  'armonioso-claro': 'Armonioso claro',
  'armonioso-oscuro': 'Armonioso oscuro',
};

const FAMILY_LABELS: Record<ThemeFamily, string> = {
  pastel: 'Pastel',
  armonioso: 'Armonioso',
};

const SWATCHES: Record<ResolvedTheme, string> = {
  'pastel-claro': 'linear-gradient(135deg,#fdeef6 0%,#c0407c 100%)',
  'pastel-oscuro': 'linear-gradient(135deg,#332339 0%,#f29ac1 100%)',
  'armonioso-claro': 'linear-gradient(135deg,#f6f1e9 0%,#33786b 100%)',
  'armonioso-oscuro': 'linear-gradient(135deg,#101a15 0%,#58d2a5 100%)',
};

const FAMILY_SWATCHES: Record<ThemeFamily, string> = {
  pastel: SWATCHES['pastel-claro'],
  armonioso: SWATCHES['armonioso-claro'],
};

/** Dot representing the "Automático" (system) option: half light, half dark. */
const AUTO_SWATCH =
  'linear-gradient(135deg,#fafaf9 0%,#fafaf9 49%,#1c1917 51%,#1c1917 100%)';

export default function AppearanceSettings() {
  const { family, mode, theme, setFamily, setMode, setTheme } = useTheme();
  const isAuto = mode === 'auto';

  return (
    <div className="space-y-6">
      {/* Tema */}
      <div>
        <h3 className="text-sm font-semibold text-[var(--color-text-primary)] mb-3">Tema</h3>
        <div className="grid grid-cols-4 gap-2.5">
          {THEMES.map((t) => {
            const active = !isAuto && t === theme;
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTheme(t)}
                aria-label={THEME_LABELS[t]}
                aria-pressed={active}
                title={THEME_LABELS[t]}
                className={`flex items-center justify-center rounded-xl border p-2.5 transition-all ${
                  active
                    ? 'border-[var(--color-accent-fill)] bg-[color-mix(in_srgb,var(--color-accent-fill)_12%,transparent)] shadow-sm'
                    : 'border-[var(--color-border-primary)] bg-[var(--color-bg-surface)] hover:bg-[var(--color-bg-surface-hover)]'
                }`}
              >
                <span
                  className="h-8 w-8 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/20 shadow-inner"
                  style={{ background: SWATCHES[t] }}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </div>
      </div>

      {/* Automático */}
      <div>
        <h3 className="text-sm font-semibold text-[var(--color-text-primary)] mb-3">Automático</h3>
        <div
          className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-4 py-3 transition-all ${
            isAuto
              ? 'border-[var(--color-accent-fill)] bg-[color-mix(in_srgb,var(--color-accent-fill)_12%,transparent)]'
              : 'border-[var(--color-border-primary)] bg-[var(--color-bg-surface)] hover:bg-[var(--color-bg-surface-hover)]'
          }`}
        >
          <span
            className="h-6 w-6 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/20 shadow-inner"
            style={{ background: AUTO_SWATCH }}
            aria-hidden="true"
          />
          <span
            role="switch"
            aria-checked={isAuto}
            aria-label="Automático"
            onClick={(e) => {
              e.preventDefault();
              setMode(isAuto ? 'claro' : 'auto');
            }}
            className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
              isAuto ? 'bg-[var(--color-accent-fill)]' : 'bg-[var(--ed-hairline)]'
            }`}
          >
            <span
              className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${
                isAuto ? 'translate-x-[22px]' : 'translate-x-0.5'
              }`}
              aria-hidden="true"
            />
          </span>
        </div>
      </div>

      {/* Familia (solo visible en automático) */}
      {isAuto && (
        <div>
          <h3 className="text-sm font-semibold text-[var(--color-text-primary)] mb-3">Familia</h3>
          <div className="grid grid-cols-2 gap-2.5">
            {(['pastel', 'armonioso'] as ThemeFamily[]).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFamily(f)}
                aria-pressed={family === f}
                aria-label={FAMILY_LABELS[f]}
                title={FAMILY_LABELS[f]}
                className={`flex items-center justify-center rounded-xl border px-3 py-3 transition-all ${
                  family === f
                    ? 'border-[var(--color-accent-fill)] bg-[color-mix(in_srgb,var(--color-accent-fill)_12%,transparent)]'
                    : 'border-[var(--color-border-primary)] bg-[var(--color-bg-surface)] hover:bg-[var(--color-bg-surface-hover)]'
                }`}
              >
                <span
                  className="h-8 w-8 shrink-0 rounded-full ring-1 ring-black/10 dark:ring-white/20 shadow-inner"
                  style={{ background: FAMILY_SWATCHES[f] }}
                  aria-hidden="true"
                />
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
