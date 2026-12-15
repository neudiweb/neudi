import { useEffect, useState } from 'react'
import type { Session, User } from '@supabase/supabase-js'
import { supabase, AGENDA_URL } from './supabase'

const LOGO = 'https://agenda.neudiweb.com/pwa-192x192.png'

type Mode = 'login' | 'register' | 'forgot'

export default function App() {
  const [session, setSession] = useState<Session | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session)
      setUser(data.session?.user ?? null)
      setLoading(false)
    })
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => {
      setSession(s)
      setUser(s?.user ?? null)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  if (loading) {
    return (
      <div className="page">
        <div className="center">
          <img src={LOGO} width={56} height={56} alt="Neudi" />
        </div>
      </div>
    )
  }

  if (!user) {
    return <AuthScreen />
  }

  return (
    <div className="page">
      <div className="topbar">
        <div className="who">
          <img src={LOGO} width={28} height={28} alt="" style={{ borderRadius: 7 }} />
          <span>{user.email}</span>
        </div>
        <button
          onClick={() => {
            supabase.auth.signOut()
          }}
        >
          Cerrar sesión
        </button>
      </div>
      <div className="center">
        <h2>¿Qué querés abrir?</h2>
        <div className="app-grid">
          <a className="app-card" href={`${AGENDA_URL}/agenda`}>
            <div className="emoji">📅</div>
            <h3>Agenda</h3>
            <p>Turnos y reservas para tu negocio.</p>
          </a>
          <div className="app-card soon">
            <div className="emoji">✨</div>
            <h3>Próximamente</h3>
            <p>Estamos trabajando en más apps.</p>
          </div>
        </div>
      </div>
    </div>
  )
}

function AuthScreen() {
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const reset = () => {
    setError(null)
    setNotice(null)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    reset()
    setBusy(true)
    try {
      if (mode === 'login') {
        const { error: err } = await supabase.auth.signInWithPassword({ email, password })
        if (err) throw err
      } else if (mode === 'register') {
        const { error: err } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: AGENDA_URL },
        })
        if (err) throw err
        setNotice('Te mandamos un mail para confirmar la cuenta. Revisá también la carpeta de spam.')
      } else {
        const { error: err } = await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${AGENDA_URL}/reset-password`,
        })
        if (err) throw err
        setNotice('Listo: te mandamos un mail con el link para cambiar la contraseña.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Algo se rompió, probá de nuevo.')
    } finally {
      setBusy(false)
    }
  }

  async function google() {
    reset()
    setBusy(true)
    const { error: err } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.origin },
    })
    if (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <div className="hero">
        <div className="brand">
          <img src={LOGO} alt="Neudi" />
          <h1>Neudi</h1>
          <p>
            Tus apps de gestión en un solo lugar. Iniciá sesión y elegí la app que
            querés usar — por ahora, <strong>Agenda</strong>: turnos y reservas para
            tu negocio.
          </p>
        </div>
        <div className="card">
          {mode !== 'forgot' && (
            <div className="tabs">
              <button
                type="button"
                className={mode === 'login' ? 'active' : ''}
                onClick={() => {
                  setMode('login')
                  reset()
                }}
              >
                Entrar
              </button>
              <button
                type="button"
                className={mode === 'register' ? 'active' : ''}
                onClick={() => {
                  setMode('register')
                  reset()
                }}
              >
                Crear cuenta
              </button>
            </div>
          )}
          <form onSubmit={submit}>
            {mode === 'forgot' && <label>Nueva contraseña</label>}
            {mode !== 'forgot' && (
              <>
                <label>Email</label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <label>Contraseña</label>
                <input
                  type="password"
                  required
                  minLength={6}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </>
            )}
            <button className="btn" type="submit" disabled={busy}>
              {mode === 'login' && 'Entrar'}
              {mode === 'register' && 'Crear cuenta'}
              {mode === 'forgot' && 'Enviar link de cambio'}
            </button>
          </form>
          {mode !== 'forgot' && (
            <>
              <button
                className="btn ghost"
                type="button"
                onClick={google}
                disabled={busy}
                style={{ marginTop: 10 }}
              >
                Continuar con Google
              </button>
              <button
                className="linkish"
                type="button"
                onClick={() => {
                  setMode('forgot')
                  reset()
                }}
              >
                ¿Olvidaste tu contraseña?
              </button>
            </>
          )}
          {mode === 'forgot' && (
            <button
              className="linkish"
              type="button"
              onClick={() => {
                setMode('login')
                reset()
              }}
            >
              Volver a entrar
            </button>
          )}
          {error && <div className="msg error">{error}</div>}
          {notice && <div className="msg ok">{notice}</div>}
        </div>
      </div>
    </div>
  )
}