import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { currentUserEmail, signInWithPin, signOut } from '@/shared/lib/auth'
import { cn } from '@/shared/lib/utils'
import { NumericKeypad } from '@/shared/ui/numeric-keypad'

/**
 * The shop floor's sign-in: a PIN on the same keypad they use for weights.
 *
 * SYSTEM_DESIGN §6: "Operators authenticate by PIN or badge scan — never a
 * password, because they will share passwords and destroy the audit trail's
 * value." A shared password makes every entry unattributable, and an
 * unattributable weight is the one thing this system cannot tolerate.
 *
 * So this is not SignInGate with a different label. SignInGate offers an email
 * field and a password field, and putting that on a wall tablet is how §6 erodes
 * into "a password box that happens to accept digits". There is no text input on
 * this screen at all.
 *
 * The email is not asked for. The tablet is bolted to one machine and knows
 * whose station it is; what the operator supplies is six digits. When M05's real
 * PIN flow lands it replaces the call inside `signInWithPin` and nothing here
 * changes.
 */
export interface PinGateProps {
  children: ReactNode
  /** The worker this tablet belongs to. Not shown as an editable field. */
  email: string
  /** Which machine this tablet is bolted to, for the header. */
  machineLabel: string
}

const PIN_LENGTH = 6

export function PinGate({ children, email, machineLabel }: PinGateProps) {
  const { t } = useTranslation()
  // `undefined` while the persisted session is read. Rendering the keypad during
  // that check flashes a login at an operator who IS signed in — the tablet
  // reopens after a shift break and briefly claims otherwise.
  const [authed, setAuthed] = useState<boolean | undefined>(undefined)
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // ---------------------------------------------------------------------------
  // WHOSE SESSION, NOT WHETHER THERE IS ONE
  // ---------------------------------------------------------------------------
  //
  // This used to ask `currentSession() !== null` and let anyone through. In a
  // browser it meant walking from the cutter tablet to the pickling tablet never
  // asked for a PIN: the cutter operator's session carried over, RLS kept
  // scoping lots to HRC-01, and the pickling screen offered the cutter's coil at
  // its PRE-CUT weight. That is how it was found — "the coil in pickling was
  // showing the previous weight".
  //
  // The stale weight was the mild half. A card saved on that screen would have
  // been filed as the CUTTER's operator, at the CUTTER's machine, and §6 exists
  // precisely so that cannot happen: "operators authenticate by PIN... because
  // they will share passwords and destroy the audit trail's value". A session
  // that silently follows you between machines is a shared password with extra
  // steps.
  //
  // On real hardware each tablet is a separate device, so this is less likely in
  // production than in a browser — which is exactly the kind of defect that
  // survives to production, because the place it shows up is the place nobody
  // treats as real.
  useEffect(() => {
    let cancelled = false
    void currentUserEmail().then(async (current) => {
      if (cancelled) return
      if (current === email) {
        setAuthed(true)
        return
      }
      // Somebody else is signed in on this device. Clear them out before showing
      // the keypad, so the next PIN starts from no identity at all rather than
      // layering on top of one.
      if (current !== null) await signOut()
      if (!cancelled) setAuthed(false)
    })
    return () => {
      cancelled = true
    }
  }, [email])

  if (authed === undefined) {
    return (
      <div data-density="operator" className="flex h-dvh items-center justify-center bg-bg">
        <p className="text-h2 text-ink-2">{t('common.loading')}</p>
      </div>
    )
  }

  if (authed) return <>{children}</>

  async function submit(next: string): Promise<void> {
    setBusy(true)
    setError(null)
    try {
      await signInWithPin(email, next)
      setAuthed(true)
    } catch (e: unknown) {
      // Says the PIN was wrong. Never "no data".
      setError(e instanceof Error ? e.message : t('auth.invalidCredentials'))
      setPin('')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      data-slot="pin-gate"
      data-density="operator"
      className="flex h-dvh flex-col bg-bg text-ink select-none"
    >
      <header
        data-slot="topbar"
        className="flex h-16 shrink-0 items-center gap-4 bg-chrome px-6 text-chrome-fg"
      >
        <span className="rounded-(--radius-control) bg-primary px-3.5 py-0.5 text-body font-semibold text-primary-fg">
          {machineLabel}
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 py-6">
        <h1 className="text-h1 font-semibold">{t('auth.enterPin')}</h1>

        {/* Six slots: the operator can see how many digits are in without the
            number being readable over their shoulder. */}
        <div dir="ltr" className="flex gap-3">
          {Array.from({ length: PIN_LENGTH }, (_, i) => (
            <span
              key={i}
              className={cn(
                'size-5 rounded-full border-2',
                i < pin.length ? 'border-ink bg-ink' : 'border-ink-3 bg-transparent'
              )}
            />
          ))}
        </div>

        {error !== null && (
          <p role="alert" className="text-body font-semibold text-danger">
            {error}
          </p>
        )}

        <NumericKeypad
          size="solo"
          value={pin}
          disabled={busy}
          onChange={(next) => {
            // Digits only — the decimal key has no meaning in a PIN.
            const digits = next.replace(/\D/g, '').slice(0, PIN_LENGTH)
            setPin(digits)
            // Submits ITSELF on the sixth digit. A separate "sign in" button is
            // one more 64px target to find with a gloved hand for no decision:
            // a six-digit PIN is complete or it is not.
            if (digits.length === PIN_LENGTH) void submit(digits)
          }}
          maxDecimals={0}
          labels={{ decimal: t('keypad.decimal'), backspace: t('keypad.backspace') }}
        />
      </div>
    </div>
  )
}
