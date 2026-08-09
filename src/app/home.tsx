import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

/**
 * The landing screen: the four roles, and where each one goes.
 *
 * SYSTEM_DESIGN §6 gives every role a different device and a different job --
 * owner on a phone reading dashboards, office on a laptop, supervisor on a
 * tablet approving, operator on a wall tablet entering one number. This page
 * makes that structure visible instead of leaving it as four URLs someone has
 * to be told.
 *
 * Built now so the system can be WALKED end to end. The real post-login
 * redirect (send each role straight to its own surface) is scaffold
 * deliverable 4 and replaces this front door.
 */

interface Surface {
  to: string
  titleKey: string
  bodyKey: string
  roleKey: string
  device: string
  /** Not yet built — shown, but marked, rather than quietly missing. */
  ready: boolean
}

const SURFACES: Surface[] = [
  {
    to: '/operator/pickling',
    titleKey: 'home.operatorTitle',
    bodyKey: 'home.operatorBody',
    roleKey: 'nav.operator',
    device: 'operator@foreststeel.local · 123456',
    ready: true,
  },
  {
    to: '/approvals',
    titleKey: 'home.approvalsTitle',
    bodyKey: 'home.approvalsBody',
    roleKey: 'nav.supervisor',
    device: 'supervisor@foreststeel.local · forest123',
    ready: true,
  },
  {
    to: '/office/skus',
    titleKey: 'home.skusTitle',
    bodyKey: 'home.skusBody',
    roleKey: 'nav.office',
    device: 'office@foreststeel.local · forest123',
    ready: true,
  },
  {
    to: '/lots',
    titleKey: 'home.lotsTitle',
    bodyKey: 'home.lotsBody',
    roleKey: 'nav.office',
    device: 'office@foreststeel.local · forest123',
    ready: true,
  },
  {
    to: '/dashboard',
    titleKey: 'home.dashboardTitle',
    bodyKey: 'home.dashboardBody',
    roleKey: 'nav.owner',
    device: '—',
    ready: false,
  },
]

export function Home() {
  const { t } = useTranslation()

  return (
    <div className="mx-auto max-w-6xl px-6 py-8">
      <h1 className="text-(length:--text-h1) font-semibold text-ink">{t('home.title')}</h1>
      <p className="mt-1 max-w-2xl text-(length:--text-body) text-ink-2">{t('home.subtitle')}</p>

      <div className="mt-6 grid gap-3 sm:grid-cols-2">
        {SURFACES.map((s) => {
          const card = (
            <>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-(length:--text-h2) font-semibold text-ink">
                  {t(s.titleKey)}
                </span>
                <span className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-3">
                  {t(s.roleKey)}
                </span>
              </div>
              <p className="mt-1 text-(length:--text-body) text-ink-2">{t(s.bodyKey)}</p>
              <p dir="ltr" className="mt-2 text-(length:--text-caption) text-ink-3">
                {s.device}
              </p>
            </>
          )

          // Not-yet-built surfaces render as plainly unavailable rather than as
          // a link that goes nowhere. A dead link reads as a broken app; a
          // marked gap reads as a plan.
          return s.ready ? (
            <Link
              key={s.to}
              to={s.to}
              className="rounded-(--radius-card) border border-border bg-surface p-4 hover:border-primary"
            >
              {card}
            </Link>
          ) : (
            <div
              key={s.to}
              aria-disabled="true"
              className="rounded-(--radius-card) border border-dashed border-border bg-bg p-4 opacity-60"
            >
              {card}
              <p className="mt-2 text-(length:--text-caption) font-medium text-warn">
                {t('home.notBuilt')}
              </p>
            </div>
          )
        })}
      </div>

      <section className="mt-8 border-t border-border pt-6">
        <h2 className="text-(length:--text-h2) font-semibold text-ink">{t('home.devTitle')}</h2>
        <div className="mt-3 flex flex-wrap gap-2">
          {[
            { to: '/dev/components', label: t('home.devComponents') },
            { to: '/operator/demo', label: t('home.devOperatorDemo') },
          ].map((l) => (
            <Link
              key={l.to}
              to={l.to}
              className="flex min-h-(--size-touch-office) items-center rounded-(--radius-control) border border-border bg-surface px-3 text-(length:--text-body) text-ink-2"
            >
              {l.label}
            </Link>
          ))}
        </div>
      </section>
    </div>
  )
}
