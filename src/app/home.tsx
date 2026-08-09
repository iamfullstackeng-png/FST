import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'

import { signIn, signInWithPin } from '@/shared/lib/auth'
import { cn } from '@/shared/lib/utils'
import { NumericKeypad } from '@/shared/ui/numeric-keypad'

/**
 * The front door: pick a role, sign in the way that role signs in.
 *
 * SYSTEM_DESIGN §6 gives each role a different device and a different
 * credential, and the two are not interchangeable:
 *
 *   owner       phone     read-only dashboards, no entry
 *   office      laptop    email and password
 *   supervisor  tablet    email and password
 *   operator    wall tablet   6-DIGIT PIN, never a password
 *
 * §6 on that last one: "Operators authenticate by PIN or badge scan -- never a
 * password, because they will share passwords and destroy the audit trail's
 * value." A shared password makes every entry unattributable, and an
 * unattributable weight is the one thing this system cannot tolerate. So the
 * operator gets a keypad, not a text field -- the same 64px keypad they use for
 * weights, because it is the only input a gloved hand can hit reliably.
 *
 * Scaffold deliverable 4 replaces this with a real post-login redirect and
 * badge scanning. Until then this is how the system is walked.
 */

type RoleKey = 'operator' | 'supervisor' | 'office' | 'owner'

interface Role {
  key: RoleKey
  titleKey: string
  bodyKey: string
  deviceKey: string
  /** Where a successful sign-in lands. */
  to: string
  email: string
  /** PIN keypad instead of email and password. */
  pin: boolean
  ready: boolean
}

const ROLES: Role[] = [
  {
    key: 'operator',
    titleKey: 'home.operatorTitle',
    bodyKey: 'home.operatorBody',
    deviceKey: 'home.deviceWallTablet',
    to: '/operator/pickling',
    email: 'operator@foreststeel.local',
    pin: true,
    ready: true,
  },
  {
    key: 'supervisor',
    titleKey: 'home.approvalsTitle',
    bodyKey: 'home.approvalsBody',
    deviceKey: 'home.deviceTablet',
    to: '/approvals',
    email: 'supervisor@foreststeel.local',
    pin: false,
    ready: true,
  },
  {
    key: 'office',
    titleKey: 'home.officeTitle',
    bodyKey: 'home.officeBody',
    deviceKey: 'home.deviceLaptop',
    to: '/office/skus',
    email: 'office@foreststeel.local',
    pin: false,
    ready: true,
  },
  {
    key: 'owner',
    titleKey: 'home.dashboardTitle',
    bodyKey: 'home.dashboardBody',
    deviceKey: 'home.devicePhone',
    to: '/dashboard',
    email: 'owner@foreststeel.local',
    pin: false,
    ready: false,
  },
]

export function Home() {
  const { t } = useTranslation()
  const [role, setRole] = useState<Role | null>(null)

  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-6 py-8 lg:grid-cols-[1fr_20rem]">
      <main>
        <h1 className="text-(length:--text-h1) font-semibold text-ink">{t('home.title')}</h1>
        <p className="mt-1 max-w-2xl text-(length:--text-body) text-ink-2">{t('home.subtitle')}</p>

        {role === null ? (
          <>
            <h2 className="mt-6 text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
              {t('home.chooseRole')}
            </h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {ROLES.map((r) => (
                <RoleCard key={r.key} role={r} onPick={setRole} />
              ))}
            </div>
          </>
        ) : (
          <SignInPanel
            role={role}
            onBack={() => {
              setRole(null)
            }}
          />
        )}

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
      </main>

      <ProjectPanel />
    </div>
  )
}

function RoleCard({ role, onPick }: { role: Role; onPick: (r: Role) => void }) {
  const { t } = useTranslation()

  const body = (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-(length:--text-h2) font-semibold text-ink">{t(role.titleKey)}</span>
        <span className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-3">
          {t(`nav.${role.key}`)}
        </span>
      </div>
      <p className="mt-1 text-(length:--text-body) text-ink-2">{t(role.bodyKey)}</p>
      <p className="mt-2 text-(length:--text-caption) text-ink-3">
        {t(role.deviceKey)} · {role.pin ? t('home.credPin') : t('home.credPassword')}
      </p>
    </>
  )

  // Not-yet-built roles are shown and marked, never hidden. A visible gap reads
  // as a plan; a missing one reads as something the product forgot.
  if (!role.ready) {
    return (
      <div
        aria-disabled="true"
        className="rounded-(--radius-card) border border-dashed border-border bg-bg p-4 opacity-60"
      >
        {body}
        <p className="mt-2 text-(length:--text-caption) font-medium text-warn">
          {t('home.notBuilt')}
        </p>
      </div>
    )
  }

  return (
    <button
      type="button"
      onClick={() => {
        onPick(role)
      }}
      className="rounded-(--radius-card) border border-border bg-surface p-4 text-start hover:border-primary"
    >
      {body}
    </button>
  )
}

/**
 * The sign-in form, shaped by the role.
 *
 * Two forms, not one with a toggle: an operator must never be offered a
 * password field, and an office user has no PIN. Making them separate is what
 * keeps §6's rule from eroding into "a password box that also accepts a PIN".
 */
function SignInPanel({ role, onBack }: { role: Role; onBack: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const credential = role.pin ? pin : password
  const ready = role.pin ? pin.length === 6 : password.length > 0

  async function submit(): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      if (role.pin) await signInWithPin(role.email, credential)
      else await signIn(role.email, credential)
      // Straight to the role's own surface. §6 gives each role one place to be.
      void navigate(role.to)
    } catch (e: unknown) {
      // Says sign-in failed, never "no data".
      setError(e instanceof Error ? e.message : t('auth.invalidCredentials'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-6 max-w-md rounded-(--radius-card) border border-border bg-surface p-5">
      <button
        type="button"
        onClick={onBack}
        className="text-(length:--text-body) text-ink-2 hover:text-ink"
      >
        ← {t('home.chooseRole')}
      </button>

      <h2 className="mt-3 text-(length:--text-h2) font-semibold text-ink">{t(role.titleKey)}</h2>
      <p dir="ltr" className="mt-1 text-(length:--text-caption) text-ink-3">
        {role.email}
      </p>

      {role.pin ? (
        <div className="mt-4 flex flex-col items-center gap-3">
          <p className="text-(length:--text-body) text-ink-2">{t('auth.enterPin')}</p>
          {/* Six slots, so an operator can see how many digits are in without
              reading the number back. The PIN itself is never shown. */}
          <div dir="ltr" className="flex gap-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <span
                key={i}
                className={cn(
                  'h-10 w-8 rounded-(--radius-control) border',
                  i < pin.length ? 'border-primary bg-primary' : 'border-border bg-bg'
                )}
              />
            ))}
          </div>
          <NumericKeypad
            value={pin}
            onChange={(v) => {
              if (v.length <= 6) setPin(v.replace('.', ''))
            }}
            maxDecimals={0}
            labels={{ decimal: t('keypad.decimal'), backspace: t('keypad.backspace') }}
            className="w-full max-w-xs"
          />
        </div>
      ) : (
        <label className="mt-4 flex flex-col gap-1">
          <span className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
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
            className="min-h-(--size-touch-supervisor) rounded-(--radius-control) border border-border bg-bg px-3 text-(length:--text-body)"
          />
        </label>
      )}

      {error !== null && (
        <p role="alert" className="mt-3 text-(length:--text-body) font-medium text-danger">
          {error}
        </p>
      )}

      <button
        type="button"
        data-slot="button"
        disabled={busy || !ready}
        onClick={() => void submit()}
        className="mt-4 min-h-(--size-touch-supervisor) w-full rounded-(--radius-control) bg-primary text-(length:--text-body) font-semibold text-primary-fg disabled:opacity-50"
      >
        {busy ? t('common.loading') : t('auth.signIn')}
      </button>
    </div>
  )
}

/** What this system is, beside the door you walk in through. */
function ProjectPanel() {
  const { t } = useTranslation()

  const stages = ['receipt', 'hrCutter', 'pickling', 'rolling', 'slitting', 'pipeMill']

  return (
    <aside className="flex flex-col gap-5 lg:border-s lg:border-border lg:ps-6">
      <section>
        <h2 className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
          {t('home.aboutTitle')}
        </h2>
        <p className="mt-2 text-(length:--text-body) text-ink-2">{t('home.aboutBody')}</p>
      </section>

      <section>
        <h2 className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
          {t('home.ruleTitle')}
        </h2>
        {/* The one rule the whole system enforces. SYSTEM_DESIGN §1. */}
        <p
          dir="ltr"
          data-numeric
          className="mt-2 rounded-(--radius-control) border border-border bg-surface px-3 py-2 text-(length:--text-body) font-medium text-ink"
        >
          input = output + scrap + loss
        </p>
        <p className="mt-2 text-(length:--text-caption) text-ink-2">{t('home.ruleBody')}</p>
      </section>

      <section>
        <h2 className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
          {t('home.stagesTitle')}
        </h2>
        <ol className="mt-2 flex flex-col gap-1">
          {stages.map((s, i) => (
            <li key={s} className="flex items-baseline gap-2 text-(length:--text-body) text-ink-2">
              <span data-numeric className="text-ink-3">
                {i + 1}
              </span>
              <span>{t(`home.stage.${s}`)}</span>
            </li>
          ))}
        </ol>
      </section>

      <section>
        <h2 className="text-(length:--text-label) uppercase tracking-[0.06em] text-ink-2">
          {t('home.statusTitle')}
        </h2>
        <p className="mt-2 text-(length:--text-caption) text-ink-2">{t('home.statusBody')}</p>
      </section>
    </aside>
  )
}
