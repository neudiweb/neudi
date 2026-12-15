import { createClient } from '@supabase/supabase-js'

const KEY = 'neudi-auth-token'
const COOKIE = 'neudi-session'

// La sesión vive en una cookie de dominio .neudiweb.com para que la
// plataforma y la app de agenda compartan login. Fuera de neudiweb.com
// (localhost, pages.dev) la cookie es host-only.
function cookieDomain(): string | undefined {
  const h = location.hostname
  return h === 'neudiweb.com' || h.endsWith('.neudiweb.com') ? '.neudiweb.com' : undefined
}

function readCookie(): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]*)`))
  return m ? decodeURIComponent(m[1]) : null
}

function writeCookie(value: string | null) {
  const d = cookieDomain()
  const domain = d ? `; domain=${d}` : ''
  if (value === null) {
    document.cookie = `${COOKIE}=; path=/; max-age=0${domain}; secure; samesite=lax`
    return
  }
  document.cookie = `${COOKIE}=${encodeURIComponent(value)}; path=/; max-age=${60 * 60 * 24 * 30}${domain}; secure; samesite=lax`
}

type CookieAuthStorage = {
  getItem(key: string): Promise<string | null> | string | null
  setItem(key: string, value: string): Promise<void> | void
  removeItem(key: string): Promise<void> | void
}

const authStorage: CookieAuthStorage = {
  getItem(key: string) {
    if (key !== KEY) return null
    const fromCookie = readCookie()
    if (fromCookie) return fromCookie
    // Migración: sesiones viejas en localStorage (agenda app).
    try {
      const legacy = localStorage.getItem(KEY)
      if (legacy) {
        writeCookie(legacy)
        localStorage.removeItem(KEY)
        return legacy
      }
    } catch {
      /* localStorage no disponible */
    }
    return null
  },
  setItem(key: string, value: string) {
    if (key !== KEY) return
    writeCookie(value)
  },
  removeItem(key: string) {
    if (key !== KEY) return
    writeCookie(null)
  },
}

const url = import.meta.env.VITE_SUPABASE_URL as string
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string

export const supabase = createClient(url, key, {
  auth: {
    storage: authStorage,
    storageKey: KEY,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
})

export const AGENDA_URL = 'https://agenda.neudiweb.com'