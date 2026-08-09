import { cn } from '@/shared/lib/utils'

/**
 * The operator's only input device.
 *
 * SYSTEM_DESIGN §8 operator layout: 64px cells, digits 0-9, decimal point and
 * backspace. Controlled — the parent owns the value, so the live derived
 * readout above it updates on every keystroke, which §8 calls "the single most
 * valuable interaction in the system".
 *
 * Deliberately not an `<input type="number">` with the OS keyboard. A wall
 * tablet in a mill has gloves on the screen and no reliable soft keyboard; the
 * OS keypad also covers the derived readout at the moment the operator most
 * needs to see it.
 */
export interface NumericKeypadProps {
  /** Current value as a string — not a number, so a trailing "4." survives. */
  value: string
  onChange: (next: string) => void
  /** Decimal places allowed. Weights are numeric(12,3) in Postgres. */
  maxDecimals?: number
  disabled?: boolean
  /** Accessible labels, from i18n. */
  labels?: { decimal: string; backspace: string }
  className?: string
}

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const

export function NumericKeypad({
  value,
  onChange,
  maxDecimals = 3,
  disabled = false,
  labels = { decimal: 'Decimal point', backspace: 'Backspace' },
  className,
}: NumericKeypadProps) {
  function press(key: string): void {
    if (disabled) return

    if (key === '⌫') {
      onChange(value.slice(0, -1))
      return
    }

    if (key === '·') {
      // One decimal point only, and never as the first character — ".5" is a
      // reading an operator did not mean to type.
      if (value.includes('.')) return
      onChange(value === '' ? '0.' : `${value}.`)
      return
    }

    // Refuse digits past the stored scale rather than accepting and rounding
    // later: the operator must see exactly what will be saved.
    const [, fraction] = value.split('.')
    if (fraction !== undefined && fraction.length >= maxDecimals) return

    // No leading zeros: "007" is not a weight.
    const next = value === '0' ? key : value + key
    onChange(next)
  }

  const keys: string[] = [...DIGITS, '·', '0', '⌫']

  return (
    <div
      data-slot="numeric-keypad"
      // ALWAYS LTR, even under dir="rtl". §8: "Numerals stay Western Arabic
      // (0-9) in both languages -- factory floors read them that way." Left to
      // the inherited direction the grid flowed right-to-left and the top row
      // read 3 2 1: an operator reaching for 1 hits 3, on a wall tablet, with
      // oily hands. Measured in the browser -- no test caught it, because every
      // selector finds the right button whichever column it sits in.
      dir="ltr"
      className={cn('grid grid-cols-3 gap-2', disabled && 'opacity-50', className)}
    >
      {keys.map((key) => {
        const isDecimal = key === '·'
        const isBackspace = key === '⌫'
        return (
          <button
            key={key}
            type="button"
            disabled={disabled}
            onClick={() => {
              press(key)
            }}
            aria-label={isDecimal ? labels.decimal : isBackspace ? labels.backspace : key}
            // §8: 64px cells. Set here rather than inherited from the density
            // rule because the keypad is 64px wherever it appears -- it is an
            // operator control by definition.
            className={cn(
              'flex items-center justify-center',
              // 64px, §8's operator cell. Written as min-h-16 rather than an
              // arbitrary CSS-variable value: Tailwind 4 changed that syntax,
              // so `min-h-(--size-touch-operator)` silently emitted nothing and
              // the keys rendered at their 36px content height -- barely half
              // the required target, and passing every test.
              'min-h-16 min-w-16',
              'rounded-(--radius-control) border border-border bg-surface',
              'text-(length:--text-h1) font-semibold text-ink',
              'active:bg-primary active:text-primary-fg',
              'disabled:cursor-not-allowed'
            )}
            // Western Arabic numerals in both languages -- §8 RTL.
            data-numeric={!isDecimal && !isBackspace ? '' : undefined}
          >
            {key}
          </button>
        )
      })}
    </div>
  )
}
