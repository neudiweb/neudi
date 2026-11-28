import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';

export type ThemeFamily = 'pastel' | 'armonioso';
export type ThemeMode = 'claro' | 'oscuro' | 'auto';
export type ResolvedMode = 'claro' | 'oscuro';
export type ResolvedTheme =
  | 'pastel-claro'
  | 'pastel-oscuro'
  | 'armonioso-claro'
  | 'armonioso-oscuro';

export const THEMES: ResolvedTheme[] = [
  'pastel-claro',
  'pastel-oscuro',
  'armonioso-claro',
  'armonioso-oscuro',
];

export const FAMILY_LABELS: Record<ThemeFamily, string> = {
  pastel: 'Pastel',
  armonioso: 'Armonioso',
};

interface ThemeContextValue {
  /** Familia elegida por el usuario (acento). */
  family: ThemeFamily;
  /** Modo elegido: claro / oscuro / auto (sigue al SO pero conserva la familia). */
  mode: ThemeMode;
  /** Tema resuelto (4 valores). */
  theme: ResolvedTheme;
  isDark: boolean;
  setFamily: (family: ThemeFamily) => void;
  setMode: (mode: ThemeMode) => void;
  /** Atajo: fija familia + modo a partir del tema resuelto. */
  setTheme: (theme: ResolvedTheme) => void;
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

const STORAGE_FAMILY_KEY = 'neudi-theme-family';
const STORAGE_MODE_KEY = 'neudi-theme-mode';

function getSystemPreference(): ResolvedMode {
  if (typeof window === 'undefined') return 'claro';
  return window.matchMedia('(prefers-color-scheme: dark)').matches
    ? 'oscuro'
    : 'claro';
}

function resolveMode(mode: ThemeMode, systemMode: ResolvedMode): ResolvedMode {
  return mode === 'auto' ? systemMode : mode;
}

function resolveTheme(family: ThemeFamily, mode: ThemeMode, systemMode: ResolvedMode): ResolvedTheme {
  return `${family}-${resolveMode(mode, systemMode)}` as ResolvedTheme;
}

function readStoredFamily(): ThemeFamily {
  try {
    const raw = localStorage.getItem(STORAGE_FAMILY_KEY);
    if (raw === 'pastel' || raw === 'armonioso') return raw;
  } catch { /* localStorage unavailable */ }
  return 'armonioso';
}

function readStoredMode(): ThemeMode {
  try {
    const raw = localStorage.getItem(STORAGE_MODE_KEY);
    // Legacy values (old theme system): light/dark/auto
    if (raw === 'light') return 'claro';
    if (raw === 'dark') return 'oscuro';
    if (raw === 'auto' || raw === 'claro' || raw === 'oscuro') return raw;
  } catch { /* localStorage unavailable */ }
  return 'auto';
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [family, setFamilyState] = useState<ThemeFamily>(readStoredFamily);
  const [mode, setModeState] = useState<ThemeMode>(readStoredMode);
  const [systemMode, setSystemMode] = useState<ResolvedMode>(getSystemPreference);

  // Seguir el cambio de apariencia del sistema (la familia elegida se conserva)
  useEffect(() => {
    const mql = window.matchMedia('(prefers-color-scheme: dark)');
    const listener = () => setSystemMode(mql.matches ? 'oscuro' : 'claro');
    mql.addEventListener('change', listener);
    return () => mql.removeEventListener('change', listener);
  }, []);

  const theme = resolveTheme(family, mode, systemMode);
  const isDark = theme.endsWith('-oscuro');

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-theme', theme);
    // Limpieza de la key legacy de acento (ignorada, no se borra)
    root.removeAttribute('data-accent');
    const dynamicAccent = document.getElementById('dynamic-accent-style');
    if (dynamicAccent) dynamicAccent.remove();

    // Meta tags por tema resuelto
    const meta = (name: string) =>
      document.querySelector(`meta[name="${name}"]`);
    const themeColor =
      theme === 'pastel-claro' ? '#fdeef6'
      : theme === 'pastel-oscuro' ? '#1f1420'
      : theme === 'armonioso-claro' ? '#f6f1e9'
      : '#101a15';
    const colorScheme = isDark ? 'dark' : 'light';

    const tc = meta('theme-color');
    if (tc) tc.setAttribute('content', themeColor);
    const cm = meta('color-scheme');
    if (cm) cm.setAttribute('content', colorScheme);
  }, [theme, isDark]);

  function persist(familyValue: ThemeFamily, modeValue: ThemeMode) {
    try {
      localStorage.setItem(STORAGE_FAMILY_KEY, familyValue);
      localStorage.setItem(STORAGE_MODE_KEY, modeValue);
    } catch { /* localStorage unavailable */ }
  }

  function setFamily(newFamily: ThemeFamily) {
    setFamilyState(newFamily);
    persist(newFamily, mode);
  }

  function setMode(newMode: ThemeMode) {
    setModeState(newMode);
    persist(family, newMode);
  }

  function setTheme(newTheme: ResolvedTheme) {
    const [newFamily, resolved] = newTheme.split('-') as [ThemeFamily, ResolvedMode];
    setFamilyState(newFamily);
    setModeState(resolved);
    persist(newFamily, resolved);
  }

  return (
    <ThemeContext.Provider
      value={{ family, mode, theme, isDark, setFamily, setMode, setTheme }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext);
  if (context === undefined) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return context;
}
