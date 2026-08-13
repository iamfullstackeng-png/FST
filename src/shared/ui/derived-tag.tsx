import { useTranslation } from 'react-i18next'

import { cn } from '@/shared/lib/utils'

/**
 * Marks a figure as COMPUTED rather than TYPED.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS SHARED RATHER THAN COPIED
 * ---------------------------------------------------------------------------
 *
 * It began inside the approval card, which is the right place for it to have
 * been invented: a supervisor deciding whether to accept a weight must know
 * whether a person put it there. The process log needs exactly the same
 * distinction for exactly the same reason, and a second definition of "this is
 * how a derived number looks" is a second thing to change when the design
 * moves — and the one that gets missed is the one on the screen nobody was
 * looking at when the change was made.
 *
 * Dashed border, muted ink, never a colour. Colour means STATUS in this system
 * (§8), and whether a number was computed is not a status — an ok reading and
 * an out-of-tolerance one can both be derived.
 */
export function DerivedTag({ className }: { className?: string }) {
  const { t } = useTranslation()
  return (
    <span
      title={t('approvals.derivedHint')}
      className={cn(
        'rounded-(--radius-control) border border-dashed border-border px-1.5 py-0.5 text-caption text-ink-3',
        className
      )}
    >
      {t('approvals.derived')}
    </span>
  )
}
