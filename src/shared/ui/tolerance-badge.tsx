import { cn } from '@/shared/lib/utils'

/**
 * The tolerance verdict, inline.
 *
 * SYSTEM_DESIGN §8: "The tolerance verdict (✓ Normal / ⚠ Check / ✕ Approval
 * needed) appears inline, in --ok / --warn / --danger. NEVER A MODAL."
 *
 * The modal rule is not a style preference. §8: "A number outside tolerance
 * does not block saving. It requires a reason code, then routes to approval.
 * Never prevent an operator from recording reality." A modal is a block — it
 * stops the operator mid-entry and teaches them that unusual readings are
 * punished, which is how a paper register wins.
 *
 * The three states map to `tolerance_action` in Postgres, which is what
 * `fn.evaluate_tolerance` returns:
 *   ok               -> ok      (in band)
 *   reason_required  -> warn    (needs a reason code)
 *   approval_required-> danger  (routes to a supervisor)
 */
export interface ToleranceBadgeProps {
  status: 'ok' | 'warn' | 'danger'
  /** Verdict text. Comes from i18n at the call site — never hardcoded English. */
  label: string
  /** Optional detail, e.g. "Loss 98 kg · 1.97%". */
  detail?: string
  className?: string
}

const styles: Record<ToleranceBadgeProps['status'], { box: string; mark: string }> = {
  ok: { box: 'border-ok text-ok', mark: '✓' },
  warn: { box: 'border-warn text-warn', mark: '⚠' },
  danger: { box: 'border-danger text-danger', mark: '✕' },
}

export function ToleranceBadge({ status, label, detail, className }: ToleranceBadgeProps) {
  const s = styles[status]
  return (
    <span
      data-slot="tolerance-badge"
      data-status={status}
      // role=status not alert: an alert interrupts a screen reader mid-entry,
      // which is the audible equivalent of the modal §8 forbids.
      role="status"
      className={cn(
        'inline-flex items-center gap-2 rounded-(--radius-control) border bg-bg px-3 py-1.5',
        'text-(length:--text-body) font-medium',
        s.box,
        className
      )}
    >
      <span aria-hidden="true">{s.mark}</span>
      <span>{label}</span>
      {detail !== undefined && (
        <span data-numeric className="text-ink-2">
          {detail}
        </span>
      )}
    </span>
  )
}
