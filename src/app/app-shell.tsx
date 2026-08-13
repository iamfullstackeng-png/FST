import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation, useNavigate } from 'react-router-dom'

import { LanguageSwitcher } from '@/app/language-switcher'
import { currentSession, signOut } from '@/shared/lib/auth'
import { supabase } from '@/shared/lib/supabase'
import { cn } from '@/shared/lib/utils'
import { BackButton, StageStrip } from '@/shared/ui/stage-nav'

/**
 * The application shell: a sidebar, and whatever screen you are on.
 *
 * The nav is ordered the way STEEL MOVES, not the way the modules were built.
 * Goods in, then the cutter, then pickling, rolling, slitting, the pipe mill —
 * the same six stages as SYSTEM_DESIGN §2 and the same order painted on the
 * machines. A clerk who knows the factory can find a screen without being told
 * where it is, and someone who does not know the factory learns it by reading
 * the sidebar.
 *
 * That ordering is the whole point. The previous top-nav listed Catalogue,
 * Goods in, Stock, Traceability, Approvals — five things with no relationship to
 * each other, which is what made the system look like a pile of screens rather
 * than a plant.
 *
 * NOT USED ON THE OPERATOR SCREEN. §8: "No back button, no menu, no
 * navigation." A wall tablet gets one job and no way to leave it.
 */

interface NavItem {
  to: string
  labelKey: string
  /** 1-6 for the production stages — the number painted on the machine. */
  stage?: number
  /** False when the module behind it has not landed. Rendered, but marked. */
  ready?: boolean
  /** Which live count to show, if any. */
  count?: 'stock' | 'approvals'
}

interface NavGroup {
  titleKey: string
  items: NavItem[]
}

const NAV: NavGroup[] = [
  {
    // The line, in order. Five of the six have no job card yet; they are listed
    // anyway, because a sidebar that hides them describes a different factory.
    titleKey: 'nav.groupProduction',
    items: [
      { to: '/production/goods-in', labelKey: 'nav.stageReceipt', stage: 1, ready: true },
      { to: '/production/hr-cutter', labelKey: 'nav.stageHrCutter', stage: 2, ready: true },
      { to: '/production/pickling', labelKey: 'nav.stagePickling', stage: 3, ready: true },
      { to: '/production/rolling', labelKey: 'nav.stageRolling', stage: 4, ready: true },
      { to: '/production/slitting', labelKey: 'nav.stageSlitting', stage: 5, ready: true },
      { to: '/production/pipe-mill', labelKey: 'nav.stagePipeMill', stage: 6, ready: true },
    ],
  },
  {
    titleKey: 'nav.groupInventory',
    items: [
      { to: '/stock', labelKey: 'nav.stock', ready: true, count: 'stock' },
      // Item 7. Sits under /stock rather than beside it: the same clerk asks
      // both, and finished goods is the half they are asked for by name.
      { to: '/inventory', labelKey: 'nav.finishedStock', ready: true },
      { to: '/traceability', labelKey: 'nav.traceability', ready: true },
    ],
  },
  {
    titleKey: 'nav.groupSupervision',
    items: [{ to: '/approvals', labelKey: 'nav.approvals', ready: true, count: 'approvals' }],
  },
  {
    titleKey: 'nav.groupMasterData',
    items: [
      { to: '/master-data/suppliers', labelKey: 'nav.suppliers', ready: true },
      { to: '/catalogue', labelKey: 'nav.catalogue', ready: true },
      // Item 9. Master data is where a clerk already goes to change what the
      // system knows; the standards belong in the same group and not in a
      // settings drawer nobody opens.
      { to: '/master-data/standards', labelKey: 'nav.standards', ready: true },
    ],
  },
  {
    titleKey: 'nav.groupInsight',
    items: [
      { to: '/reports', labelKey: 'nav.reports', ready: true },
      { to: '/dashboard', labelKey: 'nav.dashboard', ready: true },
    ],
  },
]

/**
 * The two numbers worth carrying in the chrome.
 *
 * `null` means the count could not be read, and renders as NOTHING rather than
 * as a zero. A sidebar reading "Stock 0" over a yard full of steel is the
 * empty-versus-broken failure this project keeps hunting, and the chrome is the
 * worst place for it: it is on screen all day and nobody looks at it twice.
 */
interface Counts {
  stock: number | null
  approvals: number | null
}

/** Slow enough to be invisible, fast enough that a saved card shows up. */
const COUNT_POLL_MS = 10000

function useCounts(signedIn: boolean, pathname: string): Counts {
  const [counts, setCounts] = useState<Counts>({ stock: null, approvals: null })

  useEffect(() => {
    if (!signedIn) return
    let cancelled = false

    const read = async (): Promise<void> => {
      const [stock, approvals] = await Promise.all([
        supabase
          .from('v_lot_current')
          .select('lot_id', { count: 'exact', head: true })
          .eq('status', 'available'),
        supabase.from('v_approval_queue').select('job_card_id', { count: 'exact', head: true }),
      ])
      if (cancelled) return
      // Each count is kept or dropped on ITS OWN result. Writing both from one
      // branch meant a single failure blanked the other, which is how the
      // approvals badge disappeared while stock was reading fine.
      setCounts((previous) => ({
        stock: stock.error !== null ? previous.stock : (stock.count ?? null),
        approvals: approvals.error !== null ? previous.approvals : (approvals.count ?? null),
      }))
    }

    void read()

    // POLLED, not read once. The first read can land in the gap between
    // `getSession` resolving and supabase-js attaching the token to outgoing
    // requests — a 401 that is nobody's fault and never retried, which left the
    // approvals badge blank for the rest of the session.
    //
    // It also earns its keep: an operator filing a card raises the supervisor's
    // badge without anyone reloading anything.
    const handle = setInterval(() => {
      void read()
    }, COUNT_POLL_MS)

    return () => {
      cancelled = true
      clearInterval(handle)
    }
    // Also re-reads on navigation, so approving a card updates the badge at once
    // rather than up to ten seconds later.
  }, [signedIn, pathname])

  return counts
}

export function AppShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const [signedIn, setSignedIn] = useState<boolean | undefined>(undefined)

  useEffect(() => {
    let cancelled = false
    void currentSession().then((token) => {
      if (cancelled) return
      setSignedIn(token !== null)
      // The shell is for signed-in users. Sending them to the login screen here
      // rather than rendering an empty sidebar means a 401 can never be mistaken
      // for a plant with nothing in it.
      if (token === null) void navigate('/login', { replace: true })
    })
    return () => {
      cancelled = true
    }
  }, [pathname, navigate])

  const counts = useCounts(signedIn === true, pathname)

  // Which stage the strip should mark as current, if this screen is one.
  // Undefined on Stock, Approvals and the rest — they are not on the line, and
  // marking one of them would tell a clerk the steel is somewhere it is not.
  const stageSlug = pathname.startsWith('/production/')
    ? pathname.slice('/production/'.length)
    : undefined

  if (signedIn === undefined) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-bg">
        <p className="text-h2 text-ink-2">{t('common.loading')}</p>
      </div>
    )
  }

  return (
    <div data-density="office" className="flex min-h-dvh bg-bg">
      <aside
        data-slot="topbar"
        className="hidden w-64 shrink-0 flex-col bg-chrome px-3 py-4 lg:flex"
      >
        <Link to="/stock" className="px-2 pb-3 text-h2 font-bold tracking-[0.03em] text-chrome-fg">
          FOREST STEEL <span className="text-primary">ERP</span>
        </Link>

        <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {NAV.map((group) => (
            <nav key={group.titleKey} className="mt-3 flex flex-col gap-0.5">
              <h2 className="px-2 pb-1 text-caption font-bold uppercase tracking-[0.1em] text-ink-3">
                {t(group.titleKey)}
              </h2>
              {group.items.map((item) => {
                const active = pathname === item.to
                const ready = item.ready !== false
                const value = item.count === undefined ? undefined : counts[item.count]
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={active ? 'page' : undefined}
                    title={ready ? undefined : t('stub.notBuilt')}
                    className={cn(
                      'flex min-h-9 items-center gap-2.5 rounded-(--radius-control) px-2 text-body',
                      active
                        ? 'bg-surface font-semibold text-chrome-fg'
                        : 'text-chrome-fg-2 hover:bg-surface/50 hover:text-chrome-fg',
                      !ready && !active && 'text-ink-3'
                    )}
                  >
                    {/* The stage number, matching the number painted on the
                      machine — straight from the design's machine-select
                      screen, and the reason an operator can be told "go to 3". */}
                    {item.stage !== undefined && (
                      <span
                        data-numeric
                        className={cn(
                          'w-4 shrink-0 text-caption font-semibold',
                          ready ? 'text-primary' : 'text-ink-3'
                        )}
                      >
                        {item.stage}
                      </span>
                    )}
                    <span className="truncate">{t(item.labelKey)}</span>
                    {/* Nothing at all when the count could not be read. */}
                    {value !== undefined && value !== null && (
                      <span
                        data-numeric
                        className={cn(
                          'ms-auto rounded-full px-1.5 text-caption font-semibold',
                          item.count === 'approvals' && value > 0
                            ? 'bg-warn-surface text-warn'
                            : 'text-chrome-fg-2'
                        )}
                      >
                        {value}
                      </span>
                    )}
                  </Link>
                )
              })}
            </nav>
          ))}
        </div>

        <div className="mt-3 flex shrink-0 flex-col gap-2 border-t-(length:--rule) border-border pt-3">
          <LanguageSwitcher className="px-1" />
          <button
            type="button"
            data-slot="button"
            onClick={() => {
              void signOut().then(() => navigate('/login', { replace: true }))
            }}
            className="rounded-(--radius-control) border-(length:--rule) border-border px-2 text-body text-chrome-fg-2 hover:text-chrome-fg"
          >
            {t('auth.signOut')}
          </button>
        </div>
      </aside>

      <div className="flex min-h-dvh min-w-0 flex-1 flex-col">
        {/* Small screens get a strip instead of the sidebar. The owner's phone
            is the case that forced it — his dashboard is the one surface
            designed for a handset, and 256px of chrome left 174px for the
            numbers. Everyone else keeps a way to move around. */}
        <div
          data-slot="topbar"
          className="flex h-12 shrink-0 items-center gap-3 overflow-x-auto bg-chrome px-3 lg:hidden"
        >
          <Link to="/stock" className="shrink-0 text-body font-bold text-chrome-fg">
            FOREST STEEL <span className="text-primary">ERP</span>
          </Link>
          <nav className="flex items-center gap-1">
            {NAV.flatMap((g) => g.items)
              .filter((i) => i.ready !== false)
              .map((item) => (
                <Link
                  key={item.to}
                  to={item.to}
                  aria-current={pathname === item.to ? 'page' : undefined}
                  className={cn(
                    'shrink-0 rounded-(--radius-control) px-2 py-1 text-caption',
                    pathname === item.to
                      ? 'bg-surface font-semibold text-chrome-fg'
                      : 'text-chrome-fg-2'
                  )}
                >
                  {t(item.labelKey)}
                </Link>
              ))}
          </nav>
        </div>

        {/* Back, and the route as a strip.
            §8 gave the office a sidebar and nothing else; the owner asked for a
            way back and a way forward on every screen. The strip repeats the
            sidebar's six stages deliberately — the sidebar is hidden below
            `lg`, and on a laptop the strip is what makes "which stage comes
            next" answerable without reading the whole nav. */}
        <div className="flex h-12 shrink-0 items-center gap-3 border-b-(length:--rule) border-border bg-surface px-3">
          <BackButton />
          <StageStrip variant="office" {...(stageSlug !== undefined && { currentSlug: stageSlug })} />
        </div>

        <main className="flex min-h-0 flex-1 flex-col">{children}</main>
      </div>
    </div>
  )
}
