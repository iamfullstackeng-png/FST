import { cn } from '@/shared/lib/utils'

/**
 * The number being entered, at SYSTEM_DESIGN §8 display size.
 *
 * §8 operator layout: 40px tabular figures with a unit label beneath.
 * §8 principle 1 — "One number per screen on operator surfaces."
 *
 * Tabular figures are not decoration. A proportional font re-flows the whole
 * number as digits change, so a weight ticking up under the operator's eye
 * shifts sideways while they read it. `data-numeric` also isolates the run as
 * LTR, so a weight inside an Urdu sentence does not reorder.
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
      className={cn(
        'flex flex-col items-center justify-center rounded-[--radius-card] border border-border bg-surface px-6 py-4',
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
          'text-[length:--text-display] font-semibold leading-none',
          isUnavailable ? 'text-ink-3' : toneClass[tone],
          state === 'loading' && 'animate-pulse'
        )}
      >
        {text}
      </span>
      <span className="mt-2 text-[length:--text-body] text-ink-2">{unit}</span>
    </div>
  )
}
