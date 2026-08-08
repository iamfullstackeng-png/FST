import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { isSignedIn, signInWithPassword } from '@/shared/lib/session'

/**
 * Blocks a screen until someone is signed in, and offers a way to do it.
 *
 * WHY THIS EXISTS. Two of my screens shipped with no sign-in path at all: they
 * used the shared supabase-js client, which sent the ANON key, and M04 grants
 * anon nothing. /office/skus rendered "0 current SKUs" over a database holding
 * 136 of them, because three requests were 401ing underneath and the screen had
 * no way to say so. That is the empty-versus-broken rule failing at the
 * application's front door: not signed in looked exactly like no data.
 *
 * Signing in writes to shared/lib/session, the SAME store agent B's screens
 * use, so a session started here works on the lot browser and the approval
 * queue and vice versa. A second store would have been a third way to be signed
 * in, which is how the supervisor queue and the operator screen end up
 * disagreeing about who is at the tablet.
 *
 * Scaffolding, like B's panels. Real auth is SYSTEM_DESIGN §6 — email/password
 * for office and supervisor, a 6-digit PIN for operators, never a password on
 * the floor because operators share passwords and destroy the audit trail.
 */
export interface SignInGateProps {
  children: ReactNode
  /** Pre-fills the email, so a demo tablet is one tap from signed in. */
  suggestedEmail?: string
}

export function SignInGate({ children, suggestedEmail = '' }: SignInGateProps) {
  const { t } = useTranslation()
  const [authed, setAuthed] = useState(isSignedIn)
  const [email, setEmail] = useState(suggestedEmail)
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  if (authed) return <>{children}</>

  async function submit(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await signInWithPassword(
        import.meta.env.VITE_SUPABASE_URL,
        import.meta.env.VITE_SUPABASE_ANON_KEY,
        email.trim(),
        password
      )
      setAuthed(true)
    } catch (e: unknown) {
      // Says sign-in failed. Never "no data" — that was the original bug.
      setError(e instanceof Error ? e.message : t('auth.invalidCredentials'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex h-dvh items-center justify-center bg-bg px-6">
      <div className="flex w-full max-w-sm flex-col gap-3">
        <h1 className="text-[length:--text-h1] font-semibold text-ink">{t('auth.signIn')}</h1>

        <label className="flex flex-col gap-1">
          <span className="text-[length:--text-label] uppercase tracking-[0.06em] text-ink-2">
            {t('auth.email')}
          </span>
          <input
            type="email"
            value={email}
            onChange={(e) => {
              setEmail(e.target.value)
            }}
            dir="ltr"
            autoComplete="username"
            className="min-h-[--size-touch-supervisor] rounded-[--radius-control] border border-border bg-surface px-3 text-[length:--text-body]"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className="text-[length:--text-label] uppercase tracking-[0.06em] text-ink-2">
            {t('auth.password')}
          </span>
          <input
            type="password"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit()
            }}
            dir="ltr"
            autoComplete="current-password"
            className="min-h-[--size-touch-supervisor] rounded-[--radius-control] border border-border bg-surface px-3 text-[length:--text-body]"
          />
        </label>

        {error !== null && (
          <p role="alert" className="text-[length:--text-body] font-medium text-danger">
            {error}
          </p>
        )}

        <button
          type="button"
          data-slot="button"
          disabled={busy || email.trim() === '' || password === ''}
          onClick={() => void submit()}
          className="min-h-[--size-touch-supervisor] rounded-[--radius-control] bg-primary text-[length:--text-body] font-semibold text-primary-fg disabled:opacity-50"
        >
          {busy ? t('common.loading') : t('auth.signIn')}
        </button>
      </div>
    </div>
  )
}
