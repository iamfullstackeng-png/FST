import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { LanguageSwitcher } from '@/app/language-switcher'
import { currentSession, signIn } from '@/shared/lib/auth'

/**
 * One sign-in for the whole system.
 *
 * This replaced a front door that asked "which role are you?" and then showed a
 * different credential form per role. That was faithful to SYSTEM_DESIGN §6 —
 * four roles, four devices — and it read as a demo of an idea rather than as
 * software. Nobody evaluating an ERP has seen a product that opens by asking
 * them to classify themselves; they have seen a login box.
 *
 * §6 is not lost, it moved. The role now comes from the ACCOUNT, and the sidebar
 * shows what that account can reach. That is the same rule enforced in a more
 * ordinary place, and it is closer to how the real system has to work anyway: a
 * supervisor promoted to office should not need a different button on the door.
 *
 * The one genuine exception is the shop floor. §6: operators authenticate by PIN
 * or badge, "never a password, because they will share passwords and destroy the
 * audit trail's value". A wall tablet bolted to a machine is a different device
 * with a different threat model, so it keeps its keypad — reached by the link at
 * the bottom, not by a role card at the top.
 */
export function Login() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Someone arriving with a live session should not be shown a login box. The
  // tablet and the laptop both keep sessions across reloads (persistSession), and
  // a form that appears over a valid session reads as "you were logged out".
  useEffect(() => {
    let cancelled = false
    void currentSession().then((token) => {
      if (!cancelled && token !== null) void navigate('/stock', { replace: true })
    })
    return () => {
      cancelled = true
    }
  }, [navigate])

  async function submit(): Promise<void> {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await signIn(email.trim(), password)
      void navigate('/stock', { replace: true })
    } catch (e: unknown) {
      // Says the sign-in failed. NEVER "no data" — an unauthenticated screen
      // that renders as empty is the defect this whole project keeps finding.
      setError(e instanceof Error ? e.message : t('auth.invalidCredentials'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="flex h-14 shrink-0 items-center gap-6 border-b-(length:--rule) border-border bg-surface px-6">
        <div className="text-h2 font-bold tracking-[0.03em] text-ink">
          FOREST STEEL <span className="text-primary">ERP</span>
        </div>
        <div className="ms-auto">
          <LanguageSwitcher />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 items-center justify-center px-6 py-10">
        <div className="w-full max-w-sm">
          <h1 className="text-h1 font-bold text-ink">{t('auth.signIn')}</h1>
          <p className="mt-1 text-body text-ink-2">{t('auth.plant')}</p>

          <form
            className="mt-6 flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void submit()
            }}
          >
            <label className="flex flex-col gap-1.5">
              <span className="text-label font-bold uppercase tracking-[0.06em] text-ink-2">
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
                autoFocus
                className="min-h-(--size-touch-supervisor) rounded-(--radius-control) border-(length:--rule) border-border bg-surface px-3 text-body"
              />
            </label>

            <label className="flex flex-col gap-1.5">
              <span className="text-label font-bold uppercase tracking-[0.06em] text-ink-2">
                {t('auth.password')}
              </span>
              <input
                type="password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                }}
                dir="ltr"
                autoComplete="current-password"
                className="min-h-(--size-touch-supervisor) rounded-(--radius-control) border-(length:--rule) border-border bg-surface px-3 text-body"
              />
            </label>

            {error !== null && (
              <p role="alert" className="text-body font-semibold text-danger">
                {error}
              </p>
            )}

            <button
              type="submit"
              data-slot="button"
              disabled={busy || email.trim() === '' || password === ''}
              className="min-h-(--size-touch-supervisor) rounded-(--radius-control) bg-primary text-body font-bold text-primary-fg disabled:opacity-50"
            >
              {busy ? t('common.loading') : t('auth.signIn')}
            </button>
          </form>

          {/* §6's real exception, kept where it belongs: at the bottom, for the
              device it applies to, rather than as a peer of the office login. */}
          <div className="mt-8 border-t-(length:--rule) border-border pt-5">
            <p className="text-caption text-ink-3">{t('auth.floorNote')}</p>
            <Link
              to="/operator/pickling"
              className="mt-2 inline-flex min-h-(--size-touch-office) items-center rounded-(--radius-control) border-(length:--rule) border-border bg-surface px-3 text-body text-ink-2 hover:text-ink"
            >
              {t('auth.floorLink')}
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
