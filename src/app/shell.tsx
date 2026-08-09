import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'

import { LanguageSwitcher } from '@/app/language-switcher'
import { currentSession, signOut } from '@/shared/lib/auth'
import { cn } from '@/shared/lib/utils'

/**
 * The office and supervisor chrome: navigation, who is signed in, a way out.
 *
 * DELIBERATELY NOT USED ON THE OPERATOR SCREEN. SYSTEM_DESIGN §8: "No back
 * button, no menu, no navigation. Scan → enter → save → next." A wall tablet
 * bolted to a pickling line has one job, and every extra control on it is
 * something to hit by accident with a gloved hand. The operator route is
 * reached from here and never wrapped by this.
 */

interface NavItem {
  to: string
  labelKey: string
  /** Whose surface this is, per SYSTEM_DESIGN §6. */
  roleKey: string
}

const NAV: NavItem[] = [
  { to: '/office/skus', labelKey: 'nav.skus', roleKey: 'nav.office' },
  { to: '/lots', labelKey: 'nav.lots', roleKey: 'nav.office' },
  { to: '/approvals', labelKey: 'nav.approvals', roleKey: 'nav.supervisor' },
]

export function Shell({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const [signedIn, setSignedIn] = useState(false)

  useEffect(() => {
    let cancelled = false
    void currentSession().then((tok) => {
      if (!cancelled) setSignedIn(tok !== null)
    })
    return () => {
      cancelled = true
    }
  }, [pathname])

  return (
    <div data-density="office" className="flex min-h-dvh flex-col bg-bg">
      <header className="shrink-0 border-b border-border bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-4 px-6 py-3">
          <Link to="/" className="text-(length:--text-h2) font-semibold text-ink">
            {t('app.name')}
          </Link>

          <nav className="flex flex-wrap items-center gap-1" aria-label={t('app.sections')}>
            {NAV.map((item) => {
              const active = pathname === item.to
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'flex min-h-(--size-touch-office) items-center rounded-(--radius-control) px-3',
                    'text-(length:--text-body)',
                    active ? 'bg-primary text-primary-fg' : 'text-ink-2 hover:bg-bg hover:text-ink'
                  )}
                >
                  {t(item.labelKey)}
                </Link>
              )
            })}
          </nav>

          <div className="ms-auto flex items-center gap-2">
            <LanguageSwitcher />
            {signedIn && (
              <button
                type="button"
                data-slot="button"
                onClick={() => {
                  void signOut().then(() => {
                    setSignedIn(false)
                    window.location.reload()
                  })
                }}
                className="min-h-(--size-touch-office) rounded-(--radius-control) border border-border px-3 text-(length:--text-body) text-ink-2"
              >
                {t('auth.signOut')}
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="min-h-0 flex-1">{children}</div>
    </div>
  )
}
