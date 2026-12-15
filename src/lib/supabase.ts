import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

// En desarrollo sin .env, usar placeholders para que el build no crashee
const _url = supabaseUrl || 'https://placeholder.supabase.co';
const _key = supabaseKey || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.placeholder';

if (!supabaseUrl || !supabaseKey) {
  console.warn(
    '⚠️ Variables de entorno de Supabase no configuradas. ' +
    'El cliente usará placeholders. En producción, seteá ' +
    'VITE_SUPABASE_URL y VITE_SUPABASE_PUBLISHABLE_KEY.'
  );
}

export interface Database {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          full_name: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          full_name: string | null;
        };
        Update: Partial<{
          full_name: string | null;
        }>;
      };
      businesses: {
        Row: {
          id: string;
          name: string;
          slug: string;
          description: string | null;
          address: string | null;
          city: string | null;
          phone: string | null;
          email: string | null;
          timezone: string;
          currency: string;
          logo_url: string | null;
          is_active: boolean;
          plan: 'FREE' | 'PRO';
          notify_new_appointments: boolean;
          notify_upcoming_appointments: boolean;
          // Pagos (migración 024 — fase A1; modelo v6: sin mp_fee_percent)
          mp_enabled: boolean;
          deposit_transfer_enabled: boolean;
          deposit_transfer_discount_enabled: boolean;
          deposit_transfer_discount_percent: number;
          payment_alias: string | null;
          payment_cbu: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          name: string;
          slug: string;
          description: string | null;
          address: string | null;
          city: string | null;
          phone: string | null;
          email: string | null;
          timezone: string;
          currency: string;
          logo_url: string | null;
          is_active: boolean;
          plan?: 'FREE' | 'PRO';
          notify_new_appointments?: boolean;
          notify_upcoming_appointments?: boolean;
        };
        Update: Partial<{
          name: string;
          slug: string;
          description: string | null;
          address: string | null;
          city: string | null;
          phone: string | null;
          email: string | null;
          timezone: string;
          currency: string;
          logo_url: string | null;
          is_active: boolean;
          plan: 'FREE' | 'PRO';
          notify_new_appointments: boolean;
          notify_upcoming_appointments: boolean;
        }>;
      };
      business_members: {
        Row: {
          id: string;
          business_id: string;
          user_id: string;
          role: 'OWNER' | 'ADMIN' | 'STAFF';
          member_title: string | null;
          member_phone: string | null;
          section_access: Record<string, 'full' | 'read' | 'hidden'> | null;
          created_at: string;
        };
        Insert: {
          business_id: string;
          user_id: string;
          role: 'OWNER' | 'ADMIN' | 'STAFF';
        };
        Update: Partial<{
          business_id: string;
          user_id: string;
          role: 'OWNER' | 'ADMIN' | 'STAFF';
        }>;
      };
      services: {
        Row: {
          id: string;
          business_id: string;
          name: string;
          description: string | null;
          duration_minutes: number;
          price: number;
          currency: string;
          is_active: boolean;
          deposit_mode: 'none' | 'optional' | 'mandatory';
          deposit_percent: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          business_id: string;
          name: string;
          description: string | null;
          duration_minutes: number;
          price: number;
          currency: string;
          is_active: boolean;
          deposit_mode?: 'none' | 'optional' | 'mandatory';
          deposit_percent?: number | null;
        };
        Update: Partial<{
          business_id: string;
          name: string;
          description: string | null;
          duration_minutes: number;
          price: number;
          currency: string;
          is_active: boolean;
          deposit_mode: 'none' | 'optional' | 'mandatory';
          deposit_percent: number | null;
        }>;
      };
      business_hours: {
        Row: {
          id: string;
          business_id: string;
          day_of_week: number;
          start_time: string;
          end_time: string;
          is_active: boolean;
          max_appointments: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          business_id: string;
          day_of_week: number;
          start_time: string;
          end_time: string;
          is_active: boolean;
          max_appointments?: number;
        };
        Update: Partial<{
          business_id: string;
          day_of_week: number;
          start_time: string;
          end_time: string;
          is_active: boolean;
          max_appointments: number;
          updated_at: string;
        }>;
      };
      appointments: {
        Row: {
          id: string;
          business_id: string;
          service_id: string;
          customer_id: string;
          customer_name: string;
          customer_phone: string;
          customer_email: string | null;
          notes: string | null;
          start_at: string;
          end_at: string;
          status: 'PENDING' | 'CONFIRMED' | 'REQUIRES_DEPOSIT' | 'REJECTED' | 'EXPIRED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW' | 'DEPOSIT_EXPIRED';
          expires_at: string | null;
          deposit_amount: number | null;
          deposit_percent_snapshot: Array<{ service_id: string; percent: number | null; amount: number }> | null;
          deposit_channel: 'mp' | 'transfer' | null;
          payment_status: 'none' | 'pending' | 'paid' | 'manual_transfer' | 'refunded' | 'expired';
          deposit_paid_at: string | null;
          hold_expires_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          business_id: string;
          service_id: string;
          customer_id: string;
          customer_name: string;
          customer_phone: string;
          customer_email: string | null;
          notes: string | null;
          start_at: string;
          end_at: string;
          status: 'PENDING' | 'CONFIRMED' | 'REQUIRES_DEPOSIT' | 'REJECTED' | 'EXPIRED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW' | 'DEPOSIT_EXPIRED';
          expires_at: string | null;
        };
        Update: Partial<{
          business_id: string;
          service_id: string;
          customer_id: string;
          customer_name: string;
          customer_phone: string;
          customer_email: string | null;
          notes: string | null;
          start_at: string;
          end_at: string;
          status: 'PENDING' | 'CONFIRMED' | 'REQUIRES_DEPOSIT' | 'REJECTED' | 'EXPIRED' | 'CANCELLED' | 'COMPLETED' | 'NO_SHOW' | 'DEPOSIT_EXPIRED';
          expires_at: string | null;
        }>;
      };
      customers: {
        Row: {
          id: string;
          business_id: string;
          name: string;
          phone: string;
          email: string | null;
          created_at: string;
          updated_at: string;
          archived_at: string | null;
        };
        Insert: {
          business_id: string;
          name: string;
          phone: string;
          email: string | null;
        };
        Update: Partial<{
          business_id: string;
          name: string;
          phone: string;
          email: string | null;
          archived_at: string | null;
        }>;
      };
      business_exceptions: {
        Row: {
          id: string;
          business_id: string;
          date: string;
          is_closed: boolean;
          start_time: string | null;
          end_time: string | null;
          reason: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          business_id: string;
          date: string;
          is_closed: boolean;
          start_time: string | null;
          end_time: string | null;
          reason: string | null;
        };
        Update: Partial<{
          date: string;
          is_closed: boolean;
          start_time: string | null;
          end_time: string | null;
          reason: string | null;
        }>;
      };
      appointment_services: {
        Row: {
          id: string;
          appointment_id: string;
          service_id: string;
          price: number;
          duration_minutes: number;
          created_at: string;
        };
        Insert: {
          appointment_id: string;
          service_id: string;
          price: number;
          duration_minutes: number;
        };
        Update: Partial<{
          price: number;
          duration_minutes: number;
        }>;
      };
      business_taxes: {
        Row: {
          id: string;
          business_id: string;
          name: string;
          pct: number;
          /** 'iva_incluido' = el % está dentro del precio; 'adicional' = sobre el total. */
          calc_kind: 'iva_incluido' | 'adicional';
          position: number;
          created_at: string;
        };
        Insert: {
          business_id: string;
          name: string;
          pct: number;
          calc_kind?: 'iva_incluido' | 'adicional';
          position?: number;
        };
        Update: Partial<{
          name: string;
          pct: number;
          calc_kind: 'iva_incluido' | 'adicional';
          position: number;
        }>;
      };
      push_subscriptions: {
        Row: {
          id: string;
          business_id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          created_at: string;
          last_error_at: string | null;
        };
        Insert: {
          business_id: string;
          user_id: string;
          endpoint: string;
          p256dh: string;
          auth: string;
          last_error_at?: string | null;
        };
        Update: Partial<{
          business_id: string;
          p256dh: string;
          auth: string;
          last_error_at: string | null;
        }>;
      };
    };
    Functions: {
      get_available_slots: {
        Args: {
          p_business_slug: string;
          p_service_ids?: string[];
          p_date: string;
          p_exclude_appointment_id?: string;
        };
        Returns: { date: string; slots: Array<{ time: string; available: boolean }> };
      };
      create_public_appointment: {
        Args: {
          p_business_slug: string;
          p_service_ids: string[];
          p_start_at: string;
          p_end_at: string;
          p_customer_name: string;
          p_customer_phone: string;
          p_customer_email: string | null;
          p_notes: string | null;
          p_exclude_appointment_id: string | null;
        };
        Returns: { success: boolean; appointment_id?: string; message?: string; error?: string }[];
      };
      reschedule_appointment: {
        Args: {
          p_appointment_id: string;
          p_new_start_at: string;
          p_new_end_at: string;
        };
        Returns: { success: boolean; appointment_id?: string; status?: string; start_at?: string; end_at?: string; total_duration?: number; message?: string }[];
      };
      create_business_for_current_user: {
        Args: {
          p_name: string;
          p_slug: string;
          p_product_code?: string;
          p_timezone?: string;
          p_currency?: string;
        };
        Returns: { business_id: string }[];
      };
      set_business_notification_prefs: {
        Args: {
          p_business_id: string;
          p_new_appointments: boolean;
          p_upcoming_appointments: boolean;
        };
        Returns: undefined;
      };
      get_user_businesses: {
        Args: Record<string, never>;
        Returns: Array<{ business_id: string; name: string; slug: string; plan: string; product_code: string; product_name: string | null; is_active: boolean; role: string }>;
      };
    };
  };
}

// La sesión vive en una cookie de dominio .neudiweb.com para que la
// plataforma (neudiweb.com) y la agenda (agenda.neudiweb.com) compartan
// login. Fuera de neudiweb.com (localhost, pages.dev) la cookie es
// host-only y cada subdominio tiene su propia sesión.
//
// OJO: el límite de una cookie es ~4KB. El JSON de sesión de Supabase
// (sobre todo con Google: identities, metadata) supera ese límite y
// document.cookie falla en silencio. Guardamos una sesión MINIMA
// (solo lo que la app usa: tokens + id/email del user) en base64url,
// que no necesita escaping y queda holgadamente abajo del límite.
const SESSION_COOKIE = 'neudi-session';

function cookieDomain(): string | undefined {
  const h = location.hostname;
  return h === 'neudiweb.com' || h.endsWith('.neudiweb.com') ? '.neudiweb.com' : undefined;
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): string {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  const bin = atob(b64);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Recorta la sesión al mínimo que consume la app (id + email). */
function minimalSession(raw: string): string {
  try {
    const s = JSON.parse(raw);
    const u = s.user ?? {};
    return JSON.stringify({
      access_token: s.access_token,
      refresh_token: s.refresh_token,
      expires_at: s.expires_at,
      expires_in: s.expires_in,
      token_type: s.token_type ?? 'Bearer',
      user: { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated' },
    });
  } catch {
    return raw;
  }
}

function encodeSession(raw: string): string {
  return toBase64Url(minimalSession(raw));
}

/** Devuelve el JSON de sesión; acepta base64url (nuevo) y JSON plano (legacy). */
function decodeSession(raw: string): string | null {
  if (/^[A-Za-z0-9_-]+$/.test(raw)) {
    try {
      return fromBase64Url(raw);
    } catch {
      return null;
    }
  }
  return raw.startsWith('{') ? raw : null;
}

function readCookie(): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${SESSION_COOKIE}=([^;]*)`));
  return m ? decodeSession(m[1]) : null;
}

function writeCookie(value: string | null) {
  const d = cookieDomain();
  const domain = d ? `; domain=${d}` : '';
  if (value === null) {
    document.cookie = `${SESSION_COOKIE}=; path=/; max-age=0${domain}; secure; samesite=lax`;
    return;
  }
  document.cookie = `${SESSION_COOKIE}=${encodeSession(value)}; path=/; max-age=${60 * 60 * 24 * 30}${domain}; secure; samesite=lax`;
}

type CookieAuthStorage = {
  getItem(key: string): Promise<string | null> | string | null;
  setItem(key: string, value: string): Promise<void> | void;
  removeItem(key: string): Promise<void> | void;
};

const authStorage: CookieAuthStorage = {
  getItem(key: string) {
    if (key !== 'neudi-auth-token') return null;
    const fromCookie = readCookie();
    if (fromCookie) return fromCookie;
    // Migración: sesiones viejas en localStorage.
    try {
      const legacy = localStorage.getItem(key);
      if (legacy) {
        writeCookie(legacy);
        localStorage.removeItem(key);
        return legacy;
      }
    } catch {
      /* localStorage no disponible */
    }
    return null;
  },
  setItem(key: string, value: string) {
    if (key !== 'neudi-auth-token') return;
    writeCookie(value);
  },
  removeItem(key: string) {
    if (key !== 'neudi-auth-token') return;
    writeCookie(null);
  },
};

export const supabase = createClient<Database>(_url, _key, {
  auth: {
    autoRefreshToken: true,
    persistSession: true,
    storage: authStorage,
    storageKey: 'neudi-auth-token',
    // El login con Google (OAuth) vuelve a la app con la sesión en el hash
    // de la URL; el cliente necesita procesarla. ResetPasswordPage sigue
    // siendo compatible: también parsea el hash a mano y llama setSession,
    // que es idempotente si el cliente ya procesó la sesión.
    detectSessionInUrl: true,
  },
});

export type Profile = Database['public']['Tables']['profiles']['Row'];
export type Business = Database['public']['Tables']['businesses']['Row'];
export type BusinessMember =
  Database['public']['Tables']['business_members']['Row'];
export type Service = Database['public']['Tables']['services']['Row'];
export type BusinessHour =
  Database['public']['Tables']['business_hours']['Row'];
export type Appointment =
  Database['public']['Tables']['appointments']['Row'];
export type Customer = Database['public']['Tables']['customers']['Row'];
export type BusinessException =
  Database['public']['Tables']['business_exceptions']['Row'];
