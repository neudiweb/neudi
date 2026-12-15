import { createClient } from '@supabase/supabase-js'

const KEY = 'neudi-auth-token'
const COOKIE = 'neudi-session'

// La sesión vive en una cookie de dominio .neudiweb.com para que la
// plataforma y la app de agenda compartan login. Fuera de neudiweb.com
// (localhost, pages.dev) la cookie es host-only.
//
// OJO: el límite de una cookie es ~4KB. El JSON de sesión de Supabase
// (sobre todo con Google: identities, metadata) lo supera y
// document.cookie falla en silencio. Guardamos una sesión MINIMA
// (solo tokens + id/email del user) en base64url, sin escaping.
function cookieDomain(): string | undefined {
  const h = location.hostname
  return h === 'neudiweb.com' || h.endsWith('.neudiweb.com') ? '.neudiweb.com' : undefined
}

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str)
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(str: string): string {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4)
  const bin = atob(b64)
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

function minimalSession(raw: string): string {
  try {
    const s = JSON.parse(raw)
    const u = s.user ?? {}
    return JSON.stringify({
      access_token: s.access_token,
      refresh_token: s.refresh_token,
      expires_at: s.expires_at,
      expires_in: s.expires_in,
      token_type: s.token_type ?? 'Bearer',
      user: { id: u.id, email: u.email, aud: 'authenticated', role: 'authenticated' },
    })
  } catch {
    return raw
  }
}

function encodeSession(raw: string): string {
  return toBase64Url(minimalSession(raw))
}

function decodeSession(raw: string): string | null {
  if (/^[A-Za-z0-9_-]+$/.test(raw)) {
    try {
      return fromBase64Url(raw)
    } catch {
      return null
    }
  }
  return raw.startsWith('{') ? raw : null
}

function readCookie(): string | null {
  const m = document.cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]*)`))
  return m ? decodeSession(m[1]) : null
}

function writeCookie(value: string | null) {
  const d = cookieDomain()
  const domain = d ? `; domain=${d}` : ''
  if (value === null) {
    document.cookie = `${COOKIE}=; path=/; max-age=0${domain}; secure; samesite=lax`
    return
  }
  document.cookie = `${COOKIE}=${encodeSession(value)}; path=/; max-age=${60 * 60 * 24 * 30}${domain}; secure; samesite=lax`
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