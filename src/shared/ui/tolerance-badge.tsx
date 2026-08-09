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
  /**
   * `card` is the floor form — full width, tinted surface, 2px rule, the mark
   * at display size. `inline` is the office/supervisor form, where the verdict
   * sits in a dense row and must not shout.
   *
   * Same component either way, because the verdict must be recognisable as the
   * same fact on a wall tablet and in a clerk's table.
   */
  variant?: 'inline' | 'card'
  /**
   * Card form only: the consequence, in the operator's words. The design's
   * out-of-range screen states the limit, the excess in kg, AND what happens
   * next — "the record will not be held; give a reason and the supervisor will
   * look at it." Never leave a warning without its consequence.
   */
  consequence?: string
  className?: string
}

const styles: Record<
  ToleranceBadgeProps['status'],
  { inline: string; card: string; mark: string }
> = {
  ok: {
    inline: 'border-ok-border text-ok',
    card: 'border-ok-border bg-ok-surface text-ok',
    mark: '✓',
  },
  warn: {
    inline: 'border-warn-border text-warn-ink',
    card: 'border-warn-border bg-warn-surface text-warn',
    mark: '⚠',
  },
  danger: {
    inline: 'border-danger-border text-danger-ink',
    card: 'border-danger-border bg-danger-surface text-danger',
    mark: '✕',
  },
}

export function ToleranceBadge({
  status,
  label,
  detail,
  variant = 'inline',
  consequence,
  className,
}: ToleranceBadgeProps) {
  const s = styles[status]

  // role=status not alert, in both forms: an alert interrupts a screen reader
  // mid-entry, which is the audible equivalent of the modal §8 forbids.
  if (variant === 'card') {
    return (
      <div
        data-slot="tolerance-badge"
        data-status={status}
        data-variant="card"
        role="status"
        className={cn(
          'flex flex-col gap-2 rounded-(--radius-card) border-2 px-6 py-4',
          s.card,
          className
        )}
      >
        <div className="flex items-center gap-3">
          <span aria-hidden="true" className="text-h1 leading-none">
            {s.mark}
          </span>
          <span className="text-h2 font-bold">{label}</span>
        </div>
        {/* NO data-numeric here, unlike the inline form.
            The inline detail is a bare figure ("98 kg · 1.97%") and wants the
            tag face. The card detail is a SENTENCE with figures inside it —
            "this machine's limit is 2.5%, this record is 3.2%, 17 kg over" —
            and data-numeric sets `direction: ltr` plus the mono face on the
            whole run. On the Urdu floor screen that reversed the sentence and
            spaced every letter, because Plex Mono has no Arabic and the browser
            fell back glyph by glyph.

            Left alone, Unicode's own bidi handles it: digits are weak-LTR and
            render correctly inside an RTL run without being told to. */}
        {detail !== undefined && <span className="text-body">{detail}</span>}
        {/* §8: "A number outside tolerance does not block saving." The
            consequence line is what makes that true to the operator rather than
            merely true in the database. */}
        {consequence !== undefined && <span className="text-body">{consequence}</span>}
      </div>
    )
  }

  return (
    <span
      data-slot="tolerance-badge"
      data-status={status}
      data-variant="inline"
      role="status"
      className={cn(
        'inline-flex items-center gap-2 rounded-(--radius-control) border-(length:--rule) bg-surface px-3 py-1.5',
        'text-body font-semibold',
        s.inline,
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
