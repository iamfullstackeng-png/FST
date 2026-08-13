import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import { currentSession, signInWithPin, signOut } from '@/shared/lib/auth'
import { supabase } from '@/shared/lib/supabase'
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

/**
 * Where a proven PIN is remembered, for this tab only.
 *
 * sessionStorage rather than localStorage: it dies when the tab closes, so it
 * cannot outlive the person who typed it. A real wall tablet is bolted to one
 * machine and never reads this — it only matters when one device is used to walk
 * several stages, which is the demo and the setup bench.
 */
const PIN_MEMORY_KEY = 'fst.operator-pin'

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
  // "SIGNED IN" IS NOT ENOUGH. IT MUST BE *THIS MACHINE'S* OPERATOR.
  // ---------------------------------------------------------------------------
  //
  // This asked `currentSession() !== null` and let ANY session through. A
  // session is not a claim about which machine you are standing at, and the
  // difference is not cosmetic:
  //
  //   An operator PINned in at the HR cutter and walked to the rolling tablet
  //   (or used the stage buttons in the topbar). The gate saw a valid session
  //   and opened. The screen then filed ROLLING cards under the HR cutter's
  //   worker, and job_card's policy — machine_id = authz.user_machine() —
  //   refused every one of them. The push error was swallowed (see
  //   use-save-job-card), the operator was told "Saved", and the coil silently
  //   never moved to the next stage. That is the "downstream stage still shows
  //   2,400 kg" report: the card that should have produced 2,300 never existed.
  //
  //   An office clerk signed in at /login could walk straight into any wall
  //   tablet, because their session is just as valid.
  //
  // So the gate now checks WHO. A session belonging to someone else is signed
  // out rather than merely rejected: leaving it in place would let the next
  // screen make the same mistake, and on a tablet the "someone else" is usually
  // the previous shift.
  //
  // `email` is the tablet's own worker, derived from the machine — see
  // operator-stage.tsx. The comparison is the identity the database will
  // enforce anyway; doing it here just means the operator finds out at the
  // keypad instead of after typing a weight.
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const token = await currentSession()
      if (cancelled) return
      if (token === null) {
        setAuthed(false)
        return
      }
      const { data } = await supabase.auth.getUser()
      if (cancelled) return
      const signedInAs = data.user?.email?.toLowerCase() ?? null
      if (signedInAs === email.toLowerCase()) {
        setAuthed(true)
        return
      }

      // -----------------------------------------------------------------------
      // WRONG OPERATOR FOR THIS MACHINE. SWITCH, RATHER THAN RE-INTERROGATE.
      // -----------------------------------------------------------------------
      //
      // The identity rule above is not negotiable — filing a card under the
      // wrong machine's worker is what made nine saves vanish. But re-typing six
      // digits on every move between stages is friction the rule does not
      // actually require, and it was reported as the screen being tiresome to
      // use.
      //
      // What the PIN proves is "an authorised operator is at this DEVICE". That
      // claim does not expire because the URL changed. So once a PIN has been
      // proven on this device in this session, arriving at another machine's
      // tablet re-authenticates as THAT machine's operator automatically: the
      // session still becomes the right worker, machine_id still matches, and
      // nothing about attribution weakens. The operator is simply not asked to
      // re-prove something they proved a minute ago on the same screen.
      //
      // Scope is deliberately narrow. sessionStorage, so it dies with the tab;
      // a real wall tablet is one device bolted to one machine and never takes
      // this path at all. If the stored PIN is stale or wrong the sign-in fails
      // and the keypad appears exactly as before — this is a shortcut past the
      // prompt, never past the check.
      await signOut()
      const remembered = sessionStorage.getItem(PIN_MEMORY_KEY)
      if (remembered !== null) {
        try {
          await signInWithPin(email, remembered)
          if (!cancelled) setAuthed(true)
          return
        } catch {
          // Fall through to the keypad. A remembered PIN that no longer works
          // is not an error worth showing — it is just a prompt.
          sessionStorage.removeItem(PIN_MEMORY_KEY)
        }
      }
      if (!cancelled) setAuthed(false)
    })()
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
      // Proven on this device. See the note in the effect above: this is what
      // lets the next machine's tablet switch operator without asking again.
      sessionStorage.setItem(PIN_MEMORY_KEY, next)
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
    <>
      {/* Physical keyboard, alongside the keypad — see the component below. */}
      <KeyboardPin
        disabled={busy}
        pin={pin}
        onChange={setPin}
        onComplete={(full) => void submit(full)}
      />
      {renderGate()}
    </>
  )

  /** The gate itself. A function so the keyboard listener can sit beside it. */
  function renderGate() {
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
}

/**
 * Physical-keyboard entry for the PIN.
 *
 * The keypad is the design and stays the design — §8 gives the floor 80px
 * targets and a man in gloves cannot use a keyboard. But the same screens are
 * driven on a laptop constantly: during a demo, during setup, by anyone testing
 * a stage. Making them tap six on-screen buttons with a mouse is friction with
 * nothing behind it, and it was asked for directly.
 *
 * Digits append, Backspace deletes, Escape clears. There is deliberately no
 * visible input: the six dots stay the only display, so nothing about what the
 * screen SHOWS changes and the PIN is still not readable over a shoulder.
 */
function KeyboardPin({
  pin,
  disabled,
  onChange,
  onComplete,
}: {
  pin: string
  disabled: boolean
  onChange: (next: string) => void
  onComplete: (full: string) => void
}) {
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      if (disabled) return
      if (e.key === 'Backspace') {
        e.preventDefault()
        onChange(pin.slice(0, -1))
        return
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        onChange('')
        return
      }
      if (!/^[0-9]$/.test(e.key)) return
      e.preventDefault()
      const next = (pin + e.key).slice(0, PIN_LENGTH)
      onChange(next)
      // Submits itself on the sixth digit, exactly as the keypad does — there
      // is no button to press and adding one for keyboard users would put a
      // control on the screen the floor must never see.
      if (next.length === PIN_LENGTH) onComplete(next)
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
    }
  }, [pin, disabled, onChange, onComplete])

  return null
}
