import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'

import { LanguageSwitcher } from '@/app/language-switcher'
import { currentSession, signOut } from '@/shared/lib/auth'
import { cn } from '@/shared/lib/utils'
import { OfficeTopbar, type OfficeNavItem } from '@/shared/ui/topbar'

/**
 * The class an active office nav item wears: the dark chip from the design.
 *
 * It lives here rather than beside OfficeTopbar because the nav item IS a
 * router <Link> and the shared component must not import a router. Keeping it
 * in the ui/ file also broke fast refresh, which only works when a module
 * exports components and nothing else.
 */
function navItemClass(active: boolean, ready: boolean): string {
  return cn(
    'rounded-(--radius-control) px-3 py-1.5 text-body',
    active ? 'bg-chrome font-semibold text-chrome-fg' : 'text-ink-2 hover:text-ink',
    // A section whose module is not built is DIMMED, not badged. The click
    // still works and lands on a page explaining what it will be — finding out
    // after navigating reads as a broken link, and a marker glyph next to the
    // label reads as a typo. Dimming says "later" without needing a legend.
    !ready && 'text-ink-3'
  )
}

/**
 * The office and supervisor chrome: navigation, who is signed in, a way out.
 *
 * DELIBERATELY NOT USED ON THE OPERATOR SCREEN. SYSTEM_DESIGN §8: "No back
 * button, no menu, no navigation. Scan → enter → save → next." A wall tablet
 * bolted to a pickling line has one job, and every extra control on it is
 * something to hit by accident with a gloved hand. The operator route is
 * reached from here and never wrapped by this.
 *
 * The five sections are the design's, in the design's order, and that order is
 * the order steel moves: it arrives (Goods in), it sits somewhere (Stock), it
 * is traced (Traceability), exceptions are cleared (Approvals). Catalogue leads
 * because nothing downstream can be recorded against a product that does not
 * exist yet.
 */

/** `ready: false` renders the item and marks it, rather than hiding it. */
const NAV: OfficeNavItem[] = [
  { to: '/office/skus', label: 'nav.catalogue', ready: true },
  { to: '/office/goods-in', label: 'nav.goodsIn', ready: false },
  { to: '/lots', label: 'nav.stock', ready: true },
  { to: '/traceability', label: 'nav.traceability', ready: true },
  { to: '/approvals', label: 'nav.approvals', ready: true },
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
      <OfficeTopbar
        items={NAV}
        activeTo={pathname}
        renderItem={(item, active) => (
          <Link
            key={item.to}
            to={item.to}
            aria-current={active ? 'page' : undefined}
            title={item.ready === false ? t('stub.notBuilt') : undefined}
            className={navItemClass(active, item.ready !== false)}
          >
            {t(item.label)}
          </Link>
        )}
        user={
          <span className="flex items-center gap-3">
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
                className="rounded-(--radius-control) border-(length:--rule) border-border px-3 text-caption text-ink-2"
              >
                {t('auth.signOut')}
              </button>
            )}
          </span>
        }
      />

      <div className="min-h-0 flex-1">{children}</div>
    </div>
  )
}
