import * as React from 'react';
import { supabase, type Profile, type BusinessMember } from '@/lib/supabase';
import type { SectionAccess } from '@/lib/permissions';
import { generateSlug, isReservedSlug } from '@/utils/validation';

export interface UserBusiness {
  businessId: string;
  name: string;
  slug: string;
  plan: 'FREE' | 'PRO';
  /** Tipo de negocio (= primer producto, tabla products). */
  productCode: string;
  productName: string | null;
  role: 'OWNER' | 'ADMIN' | 'STAFF';
  /** Título/cargo del miembro (solo display; migración 042). */
  memberTitle: string | null;
  /** Niveles de acceso por sección (migración 042); null/{} = todo full. */
  sectionAccess: SectionAccess | null;
  /** Acceso al producto del negocio (fuente de verdad: business_product_access). */
  hasAccess: boolean;
  accessStatus: 'trial' | 'active' | 'grace' | 'expired' | 'cancelled' | null;
  trialUntil: string | null;
  validUntil: string | null;
  /** Precio mensual del producto en ARS (para el paywall / Settings). */
  priceArs: number | null;
}

export interface User {
  id: string;
  email: string;
  businessName: string;
  businessSlug: string;
  hasProAccess: boolean;
  businessId: string;
  businesses: UserBusiness[];
}

interface AuthState {
  user: User | null;
  isLoading: boolean;
  onboardingRequired?: boolean;
  /** Email de la sesión sin negocio asociado (para la landing de espera). */
  pendingEmail?: string;
}

interface AuthContextValue extends AuthState {
  businessSlug: string;
  hasProAccess: boolean;
  businessId: string;
  businesses: UserBusiness[];
  /** Rol del usuario en el negocio activo. */
  role?: 'OWNER' | 'ADMIN' | 'STAFF';
  /** Niveles de acceso por sección del miembro en el negocio activo (042). */
  sectionAccess: SectionAccess | null;
  /** Título/cargo del miembro en el negocio activo (solo display). */
  memberTitle: string | null;
  /** Recarga el estado de sesión desde la BD (p. ej. tras recibir una invitación). */
  reloadAuth: () => Promise<AuthState>;
  login: (email: string, password: string) => Promise<{ error?: string }>;
  /** Login/registro con cuenta Google (OAuth vía Supabase). */
  loginWithGoogle: () => Promise<{ error?: string }>;
  register: (
    name: string,
    email: string,
    password: string
  ) => Promise<{ error?: string }>;
  createBusiness: (businessName: string, productCode?: string) => Promise<{ error?: string }>;
  switchBusiness: (businessId: string) => Promise<{ error?: string }>;
  resetPassword: (email: string) => Promise<{ error?: string }>;
  logout: () => Promise<void>;
}

const AuthContext = React.createContext<AuthContextValue | null>(null);


/** Shape devuelto por la RPC get_user_businesses (v4: + permisos por sección). */
interface RawUserBusiness {
  business_id: string;
  name: string;
  slug: string;
  plan: 'FREE' | 'PRO';
  product_code: string;
  product_name: string | null;
  is_active: boolean;
  role: 'OWNER' | 'ADMIN' | 'STAFF';
  has_access?: boolean | null;
  trial_until?: string | null;
  valid_until?: string | null;
  access_status?: string | null;
  price_ars?: number | string | null;
  member_title?: string | null;
  section_access?: Record<string, 'full' | 'read' | 'hidden'> | null;
}

function mapRawBusiness(b: RawUserBusiness): UserBusiness {
  return {
    businessId: b.business_id,
    name: b.name,
    slug: b.slug,
    plan: b.plan,
    productCode: b.product_code ?? 'agenda',
    productName: b.product_name ?? null,
    role: b.role,
    memberTitle: b.member_title ?? null,
    sectionAccess: b.section_access ?? null,
    // Sin columna has_access (RPC vieja) caemos al plan histórico.
    hasAccess: b.has_access ?? b.plan === 'PRO',
    accessStatus: (b.access_status as UserBusiness['accessStatus']) ?? null,
    trialUntil: b.trial_until ?? null,
    validUntil: b.valid_until ?? null,
    priceArs: b.price_ars != null ? Number(b.price_ars) : null,
  };
}

function mapProfileToUser(userId: string, fullName: string | null, email: string, businessSlug: string, businessId: string, hasProAccess: boolean, businesses: UserBusiness[]): User {
  return {
    id: userId,
    email,
    businessName: fullName ?? '',
    businessSlug,
    businessId,
    hasProAccess,
    businesses,
  };
}

async function loadUserFromSession(): Promise<AuthState> {
  try {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session?.user) {
      return { user: null, isLoading: false, onboardingRequired: false };
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', session.user.id)
      .maybeSingle() as { data: Profile | null; error: string | null };

    if (profileError || !profile) {
      return { user: null, isLoading: false, onboardingRequired: false };
    }

    // Usar la nueva RPC que devuelve TODOS los negocios del usuario
    const { data: businessesData, error: bizError } = await supabase
      .rpc('get_user_businesses') as { data: RawUserBusiness[] | null; error: unknown };

    if (bizError) {
      return { user: null, isLoading: false, onboardingRequired: false };
    }

    // User has no businesses → show onboarding (puede crear el suyo o
    // esperar a que lo agreguen a uno). Guardamos el email para la landing.
    if (!businessesData || businessesData.length === 0) {
      return {
        user: null,
        isLoading: false,
        onboardingRequired: true,
        pendingEmail: session.user.email ?? undefined,
      };
    }

    // Convertir al formato UserBusiness
    const userBusinesses: UserBusiness[] = businessesData.map(mapRawBusiness);

    // Preferencia de negocio activo:
    // 1. La guardada en localStorage por usuario (persiste entre sesiones;
    //    si el negocio todavía existe). Fallback legacy a sessionStorage.
    // 2. Si no, un negocio CON ACCESO al producto (trial/activo/grace) — así
    //    un usuario que ya tiene un negocio activo no queda trabado en el
    //    paywall solo porque creó (o quedó enganchado a) otro negocio nuevo.
    // 3. Si no hay ninguno, el más reciente.
    const prefKey = `selectedBusinessId:${session.user.id}`;
    const savedBusinessId = typeof window !== 'undefined'
      ? window.localStorage.getItem(prefKey) ?? window.sessionStorage.getItem('selectedBusinessId')
      : null;
    const savedBiz = savedBusinessId
      ? userBusinesses.find(b => b.businessId === savedBusinessId)
      : undefined;
    const primaryBiz = savedBiz ?? userBusinesses.find(b => b.hasAccess) ?? userBusinesses[0];

    const user = mapProfileToUser(
      session.user.id,
      profile.full_name,
      session.user.email ?? '',
      primaryBiz.slug,
      primaryBiz.businessId,
      primaryBiz.hasAccess,
      userBusinesses
    );
    return { user, isLoading: false, onboardingRequired: false };
  } catch {
    return { user: null, isLoading: false, onboardingRequired: false };
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = React.useState<AuthState>({
    user: null,
    isLoading: true,
    onboardingRequired: false,
  });

  React.useEffect(() => {
    let mounted = true;

    async function init() {
      if (!mounted) return;

      // First load from persisted session
      const initial = await loadUserFromSession();
      setState(initial);

      // Listen for auth changes
      const { data: listener } = supabase.auth.onAuthStateChange(
        async (_event, session) => {
          if (!mounted) return;

          if (session?.user) {
            const loaded = await loadUserFromSession();
            setState(loaded);
          } else {
            setState({ user: null, isLoading: false });
          }
        }
      );

      return () => {
        mounted = false;
        listener.subscription.unsubscribe();
      };
    }

    init();
  }, []);

  const login = async (email: string, password: string) => {
    setState((prev) => ({ ...prev, isLoading: true }));

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        setState((prev) => ({ ...prev, isLoading: false }));
        const message = error.message ?? '';
        const code = error.code;
        console.log('Supabase auth error:', { message, code });
        const mapped = getAuthErrorMessage(message, code);
        console.log('Mapped error:', mapped);
        return { error: mapped };
      }

      const loaded = await loadUserFromSession();
      setState(loaded);
      return {};
    } catch (err) {
      setState((prev) => ({ ...prev, isLoading: false }));
      return { error: 'Error de red. Verificá tu conexión.' };
    }
  };

  const loginWithGoogle = async (): Promise<{ error?: string }> => {
    try {
      // Supabase redirige a Google; al volver, el cliente procesa la sesión
      // desde la URL (detectSessionInUrl: true) y onAuthStateChange actualiza
      // el estado → PublicGuard lleva al dashboard o al onboarding.
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: `${window.location.origin}/login`,
          queryParams: { prompt: 'select_account' },
        },
      });

      if (error) {
        console.log('[AuthContext] Google OAuth error:', error);
        return { error: 'No pudimos conectar con Google. Intentá de nuevo.' };
      }
      return {};
    } catch {
      return { error: 'Error de red. Verificá tu conexión.' };
    }
  };

  const register = async (
    name: string,
    email: string,
    password: string
  ) => {
    setState((prev) => ({ ...prev, isLoading: true }));
    console.log('[AuthContext] register called with email:', email);

    try {
      const { data: authData, error: authError } =
        await supabase.auth.signUp({
          email,
          password,
          options: {
            data: { full_name: name },
            emailRedirectTo: `${window.location.origin}/login`,
          },
        });

      console.log('[AuthContext] signUp result:', { authData: !!authData, authError });

      if (authError) {
        // Reset loading but preserve user state — prevents PublicGuard from redirecting
        setState((prev) => ({ ...prev, isLoading: false }));
        const errorMsg = getAuthErrorMessage(authError.message, authError.code);
        console.log('[AuthContext] signUp error:', errorMsg);
        return { error: errorMsg };
      }

      if (!authData.user) {
        setState((prev) => ({ ...prev, isLoading: false }));
        console.log('[AuthContext] signUp returned no user');
        return { error: 'No se pudo crear la cuenta.' };
      }

      console.log('[AuthContext] signUp succeeded, user ID:', authData.user.id);

      // Profile created automatically by handle_new_user trigger.
      // After signUp, onAuthStateChange fires and updates the auth state.
      // The PublicGuard checks for the 'register_success' flag to keep
      // RegisterPage mounted so the redirect can execute.
      setState({ user: null, isLoading: false });
      return {};
    } catch (err) {
      console.log('[AuthContext] signUp caught error:', err);
      setState((prev) => ({ ...prev, isLoading: false }));
      return { error: 'Error de red. Verificá tu conexión.' };
    }
  };

  const createBusiness = async (businessName: string, productCode = 'agenda') => {
    setState((prev) => ({ ...prev, isLoading: true }));

    try {
      const slug = generateSlug(businessName);

      // Las rutas del panel viven en el mismo nivel que /:slug (páginas de
      // reserva); un slug reservado volvería invisible la URL del negocio.
      if (isReservedSlug(slug)) {
        setState((prev) => ({ ...prev, isLoading: false }));
        return {
          error: `El link "${slug}.neudiweb.com" ya está reservado por la app. Probá con un nombre más específico (ej. "${businessName.trim()} 1").`,
        };
      }

      const { data, error: rpcError } = await supabase.rpc('create_business_for_current_user', {
        p_name: businessName,
        p_slug: slug,
        p_product_code: productCode,
        p_timezone: 'America/Argentina/Buenos_Aires',
        p_currency: 'ARS',
      } as any) as { data: string | null; error: { message?: string } | null };

      if (rpcError) {
        setState((prev) => ({ ...prev, isLoading: false }));
        const msg = rpcError.message ?? '';
        if (msg.startsWith('DUPLICATE_NAME_TYPE')) {
          // La cuenta ya tiene un negocio con ese nombre Y ese tipo.
          const productName = msg.includes(':') ? msg.split(':').slice(1).join(':') : 'Agenda';
          return {
            error: `Esta cuenta ya tiene un negocio llamado '${businessName.trim()}' de tipo ${productName}. Probá con otro nombre u otro tipo.`,
          };
        }
        if (msg === 'PRODUCT_NOT_FOUND' || msg === 'PRODUCT_NOT_AVAILABLE') {
          return { error: 'Ese tipo de negocio todavía no está disponible.' };
        }
        return { error: 'No se pudo crear el negocio. Intentá de nuevo.' };
      }

      // RPC returned business_id — reload session to pick up the new membership
      const loaded = await loadUserFromSession();
      setState(loaded);
      return {};
    } catch {
      setState((prev) => ({ ...prev, isLoading: false }));
      return { error: 'Error de red. Verificá tu conexión.' };
    }
  };

  const switchBusiness = async (businessId: string) => {
    setState((prev) => ({ ...prev, isLoading: true }));

    try {
      // Reload all businesses
      const { data: businessesData, error: rpcError } = await supabase
        .rpc('get_user_businesses') as { data: RawUserBusiness[] | null; error: unknown };

      if (rpcError) {
        setState((prev) => ({ ...prev, isLoading: false }));
        return { error: 'No se pudo obtener la lista de negocios.' };
      }

      if (!businessesData || businessesData.length === 0) {
        setState((prev) => ({ ...prev, isLoading: false }));
        return { error: 'No tenés negocios asociados.' };
      }

      const userBusinesses: UserBusiness[] = businessesData.map(mapRawBusiness);

      const target = userBusinesses.find((b) => b.businessId === businessId);
      if (!target) {
        setState((prev) => ({ ...prev, isLoading: false }));
        return { error: 'Negocio no encontrado.' };
      }

      // Get profile for full_name
      const session = await supabase.auth.getSession();
      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('id', session.data.session?.user.id ?? '')
        .maybeSingle() as { data: { full_name: string } | null; error: unknown };

      const user = mapProfileToUser(
        session.data.session?.user.id ?? '',
        profile?.full_name ?? '',
        session.data.session?.user.email ?? '',
        target.slug,
        target.businessId,
        target.hasAccess,
        userBusinesses
      );
      setState({ user, isLoading: false });
      
      // Save selected business preference (por usuario, persiste entre sesiones).
      if (typeof window !== 'undefined') {
        const userId = session.data.session?.user.id;
        if (userId) {
          window.localStorage.setItem(`selectedBusinessId:${userId}`, businessId);
        }
        // Legacy: también en sessionStorage para pestañas abiertas de la versión anterior.
        window.sessionStorage.setItem('selectedBusinessId', businessId);
      }
      
      // Ir a la interfaz del tipo del negocio destino, en el MISMO origen
      // (la sesión de Supabase es por origen: cruzar subdominio la rompería).
      // Si ya estamos en esa ruta, recarga para que todo el árbol tome el
      // negocio nuevo.
      const targetPath = target.productCode === 'almacenes' ? '/almacenes' : '/agenda';
      if (window.location.pathname === targetPath) {
        window.location.reload();
      } else {
        window.location.href = targetPath;
      }
      return {};
    } catch {
      setState((prev) => ({ ...prev, isLoading: false }));
      return { error: 'Error de red. Verificá tu conexión.' };
    }
  };

  const resetPassword = async (email: string) => {
    setState((prev) => ({ ...prev, isLoading: true }));

    try {
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/reset-password`,
      });

      if (error) {
        setState((prev) => ({ ...prev, isLoading: false }));
        return { error: 'No se pudo enviar el correo de recuperación.' };
      }

      setState((prev) => ({ ...prev, isLoading: false }));
      return {};
    } catch {
      setState((prev) => ({ ...prev, isLoading: false }));
      return { error: 'Error de red. Verificá tu conexión.' };
    }
  };

  const logout = async () => {
    await supabase.auth.signOut();
    setState({ user: null, isLoading: false });
  };

  const reloadAuth = async (): Promise<AuthState> => {
    const loaded = await loadUserFromSession();
    setState(loaded);
    return loaded;
  };

  const currentBusiness = state.user?.businesses.find(
    (b) => b.businessId === state.user?.businessId
  );

  const ctxValue: AuthContextValue = {
    ...state,
    businessSlug: state.user?.businessSlug ?? '',
    hasProAccess: state.user?.hasProAccess ?? false,
    businessId: state.user?.businessId ?? '',
    businesses: state.user?.businesses ?? [],
    role: currentBusiness?.role,
    sectionAccess: currentBusiness?.sectionAccess ?? null,
    memberTitle: currentBusiness?.memberTitle ?? null,
    reloadAuth,
    login,
    loginWithGoogle,
    register,
    createBusiness,
    switchBusiness,
    resetPassword,
    logout,
  };

  return (
    <AuthContext.Provider value={ctxValue}>
      {children}
    </AuthContext.Provider>
  );
}

function getAuthErrorMessage(message: string, code?: string): string {
  // Email address invalid: extract the email and show a localized message
  if (code === 'email_address_invalid') {
    const match = message.match(/["'](.*?)["']/);
    const email = match ? match[1] : 'el email';
    return `El email "${email}" no es válido.`;
  }
  // Email not confirmed (login with unverified account)
  if (code === 'email_not_confirmed') {
    return 'Email aún no autenticado. Por favor verifique su correo electrónico.';
  }
  if (code === 'invalid_credentials') {
    return 'Email o contraseña incorrectos. Verificá tus datos e intentá de nuevo.';
  }
  if (message.includes('Invalid login credentials') || message.includes('Credenciales de inicio de sesión no válidas')) {
    return 'Email o contraseña incorrectos. Verificá tus datos e intentá de nuevo.';
  }
  if (message.includes('email') && message.includes('password')) {
    return 'Email o contraseña incorrectos. Verificá tus datos e intentá de nuevo.';
  }
  if (message.includes('Invalid API key') || message.includes('API key')) {
    return 'Error de configuración. Contactá al administrador.';
  }
  if (message.includes('email') && message.includes('already registered') || message.includes('already been used')) {
    return 'Ya existe una cuenta con ese email.';
  }
  // Email ya registrado pero sin verificar: Supabase envía rate limit al intentar reenviar
  if (code === 'over_email_send_rate_limit' || message.includes('over_email_send_rate_limit')) {
    // Distinguir entre rate limit en registro nuevo vs reenvío para usuario existente
    if (message.includes('already') || message.includes('registered') || message.includes('used')) {
      return 'Este email ya está registrado. Se envió un mail de verificación. Revisá tu bandeja de entrada o spam.';
    }
    return 'Demasiados intentos de registro. Esperá unos minutos e intentá de nuevo.';
  }
  if (
    message.includes('Password should be at least') ||
    message.includes('weak') ||
    message.includes('Contraseña')
  ) {
    return 'La contraseña debe tener al menos 6 caracteres.';
  }
  if (message.includes('rate limit') || message.includes('Too many requests') || message.includes('demasiados')) {
    return 'Demasiados intentos. Esperá un momento e intentá de nuevo.';
  }
  if (message.includes('User not found') || message.includes('no user record') || message.includes('not found')) {
    return 'No se encontró una cuenta con ese email.';
  }
  return 'Error inesperado. Intentá de nuevo.';
}

export function useAuth() {
  const context = React.useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
