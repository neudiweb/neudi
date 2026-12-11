import * as React from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { useAuth } from '@/contexts/AuthContext';

/** Logo oficial de Google (la "G" de 4 colores). */
function GoogleLogo() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}

/**
 * Botón "Continuar con Google" para login/registro (OAuth vía Supabase).
 * Al tocarlo, Supabase redirige a Google y la vuelta cae en /neudi/login,
 * donde PublicGuard lleva al dashboard (o al onboarding si es cuenta nueva).
 */
export function GoogleSignInButton({ label = 'Continuar con Google' }: { label?: string }) {
  const { loginWithGoogle } = useAuth();
  const { isDark } = useTheme();
  const [isLoading, setIsLoading] = React.useState(false);
  const [error, setError] = React.useState('');

  const handleClick = async () => {
    if (isLoading) return;
    setIsLoading(true);
    setError('');
    const result = await loginWithGoogle();
    // Si hay error volvemos acá; si no, la página ya se está redirigiendo.
    if (result.error) {
      setError(result.error);
      setIsLoading(false);
    }
  };

  return (
    <div>
      <button
        type="button"
        onClick={handleClick}
        disabled={isLoading}
        data-testid="google-signin-button"
        className={`w-full inline-flex items-center justify-center gap-3 rounded-xl border px-4 py-3 text-sm font-semibold transition-all duration-300 hover:scale-[1.01] active:scale-[0.99] disabled:opacity-60 disabled:cursor-not-allowed ${
          isDark
            ? 'border-zinc-500/30 bg-zinc-900/50 text-zinc-100 hover:border-zinc-400/50 hover:bg-zinc-800/60'
            : 'border-zinc-300 bg-white text-zinc-800 hover:border-zinc-400 hover:bg-zinc-50 shadow-sm'
        }`}
      >
        {isLoading ? (
          <>
            <svg className="animate-spin h-4 w-4" viewBox="0 0 24 24" fill="none">
              <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
              <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
            </svg>
            Conectando con Google…
          </>
        ) : (
          <>
            <GoogleLogo />
            {label}
          </>
        )}
      </button>
      {error && (
        <p className="mt-2 text-xs text-red-600 dark:text-red-400 font-medium text-center">{error}</p>
      )}
    </div>
  );
}

/** Separador "o" entre el botón de Google y el formulario de email. */
export function OrDivider() {
  const { isDark } = useTheme();
  return (
    <div className="flex items-center gap-3 my-4" role="separator">
      <div className={`flex-1 h-px ${isDark ? 'bg-zinc-500/20' : 'bg-zinc-200'}`} />
      <span className={`text-xs font-medium ${isDark ? 'text-zinc-400' : 'text-zinc-500'}`}>o</span>
      <div className={`flex-1 h-px ${isDark ? 'bg-zinc-500/20' : 'bg-zinc-200'}`} />
    </div>
  );
}