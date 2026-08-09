import { cn } from '@/shared/lib/utils'

/**
 * The number being entered, at SYSTEM_DESIGN §8 display size.
 *
 * §8 principle 1 — "One number per screen on operator surfaces."
 *
 * The unit sits inline after the figure rather than beneath it, and the whole
 * thing is boxed in a 3px ink rule: on the design's weight-entry screen this is
 * the only element outlined in ink rather than paper-grey, which is what marks
 * it as the field being typed into. Everything else on that screen is derived.
 *
 * Monospace figures are not decoration. A proportional font re-flows the whole
 * number as digits change, so a weight ticking up under the operator's eye
 * shifts sideways while they read it. `data-numeric` also isolates the run as
 * LTR, so a weight inside an Urdu sentence does not reorder, and pins the face
 * to IBM Plex Mono — the same face as the printed coil tag.
 *
 * ---------------------------------------------------------------------------
 * BINDING RULE — a missing weight renders as an em dash, NEVER as 0.
 * ---------------------------------------------------------------------------
 *
 * `null` means "no reading yet". `0` means "weighed, and it was nothing".
 * Those are different facts and an operator must never have to guess which one
 * a screen is showing.
 *
 * This extends to M10: every derived field awaiting computation shows the dash
 * too — output weight before derivation, loss before both weights are in, a
 * strip weight before the width split runs. On a system whose entire purpose is
 * that weights balance (SYSTEM_DESIGN §1), a null rendering as `0` would let an
 * operator approve a card believing a weight was captured when nothing was.
 *
 * Do not add a `defaultValue` prop, and do not coalesce upstream. If a caller
 * has a real zero it passes `0`, which renders as `0`.
 */
export interface WeightDisplayProps {
  /** The value to show. `null` renders the placeholder, not a zero. */
  value: number | null
  /** Unit label beneath the figure. Defaults to kg — §4 stores every weight in kg. */
  unit?: string
  /** Decimal places. Weights are numeric(12,3) in the database. */
  precision?: number
  /** Dims the figure and shows it as unavailable rather than as a value. */
  state?: 'default' | 'loading' | 'empty' | 'disabled'
  /** Tints the figure. Status only — §8 principle 2. */
  tone?: 'neutral' | 'ok' | 'warn' | 'danger'
  className?: string
}

const toneClass: Record<NonNullable<WeightDisplayProps['tone']>, string> = {
  neutral: 'text-ink',
  ok: 'text-ok',
  warn: 'text-warn',
  danger: 'text-danger',
}

export function WeightDisplay({
  value,
  unit = 'kg',
  precision = 0,
  state = 'default',
  tone = 'neutral',
  className,
}: WeightDisplayProps) {
  const isUnavailable = state === 'loading' || state === 'empty' || value === null

  // An em dash, never "0". A zero is a reading; a missing value is not, and an
  // operator must never mistake "not weighed yet" for "weighed nothing".
  const text = isUnavailable
    ? '—'
    : value.toLocaleString('en-US', {
        minimumFractionDigits: precision,
        maximumFractionDigits: precision,
      })

  return (
    <div
      // dir=ltr on the box, not just the figure: the unit trails the number in
      // both languages, the way a weighbridge slip prints it.
      dir="ltr"
      className={cn(
        'flex items-baseline justify-end gap-2',
        'rounded-(--radius-control) bg-surface px-5 py-2.5',
        // A 3px ink rule, not the paper-grey --border every other card uses.
        // This is the one field on the screen the operator types into, and §8
        // principle 1 gives it the only heavy outline.
        'border-[3px] border-ink',
        state === 'disabled' && 'opacity-50',
        className
      )}
      data-slot="weight-display"
      data-state={state}
    >
      <span
        data-numeric
        aria-live="polite"
        className={cn(
          'text-display font-semibold leading-none',
          isUnavailable ? 'text-ink-3' : toneClass[tone],
          state === 'loading' && 'animate-pulse'
        )}
      >
        {text}
      </span>
      <span className="text-h2 text-ink-3">{unit}</span>
    </div>
  )
}
