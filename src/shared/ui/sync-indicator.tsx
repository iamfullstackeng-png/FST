import { cn } from '@/shared/lib/utils'

/**
 * Whether this device's work has reached the server.
 *
 * SYSTEM_DESIGN §7: "Sync indicator is mandatory. Supervisors must be able to
 * see any device offline beyond a threshold."
 *
 * It sits in the operator status bar (§8) and on every other surface. The
 * operator is told their entry saved the moment it hits the outbox — this is
 * the only thing that distinguishes "saved here" from "saved for everyone",
 * and a supervisor chasing a missing job card looks at it first.
 *
 * The design states the count IN THE LABEL, not as a bare number: the offline
 * pill reads "offline · 1 record on this machine", because "offline (1)" tells
 * an operator nothing about where their work physically is. Pass the whole
 * sentence as `label`; `pendingCount` is only for callers that want the figure
 * rendered separately.
 */
export interface SyncIndicatorProps {
  status: 'synced' | 'pending' | 'offline'
  /** Queued writes not yet accepted by the server. Shown when > 0. */
  pendingCount?: number
  /** Label from i18n — never hardcoded English. */
  label: string
  /**
   * `pill` is the topbar form: a filled capsule, legible against the dark
   * chrome. `inline` is bare text with a dot, for dense surfaces.
   */
  variant?: 'pill' | 'inline'
  className?: string
}

// §8: --ok means synced, --warn means pending, --danger means offline.
//
// `pending` and `offline` are deliberately NOT the same colour. Pending means
// the network is there and the queue is draining; offline means it is not.
// Collapsing them would tell an operator "something is wrong" when the honest
// answer is "nothing is wrong, wait four seconds".
const styles: Record<SyncIndicatorProps['status'], { pill: string; inline: string; dot: string }> =
  {
    synced: {
      pill: 'bg-ok-surface text-ok',
      inline: 'text-ok',
      dot: 'bg-ok-dot',
    },
    pending: {
      pill: 'bg-warn-surface text-warn',
      inline: 'text-warn-ink',
      dot: 'bg-warn-ink',
    },
    offline: {
      pill: 'bg-danger-surface text-danger',
      inline: 'text-danger-ink',
      dot: 'bg-danger-ink',
    },
  }

export function SyncIndicator({
  status,
  pendingCount,
  label,
  variant = 'inline',
  className,
}: SyncIndicatorProps) {
  const s = styles[status]

  return (
    <span
      data-slot="sync-indicator"
      data-status={status}
      role="status"
      className={cn(
        'inline-flex items-center gap-2 font-medium',
        variant === 'pill'
          ? cn('rounded-full px-4 py-1 text-body', s.pill)
          : cn('text-body', s.inline),
        className
      )}
    >
      {/* A filled dot, not an icon font: it stays legible through a scratched
          screen protector at arm's length, which §8 principle 3 requires. A
          span with a background rather than a text bullet, so it is exactly
          10px whatever the surrounding font does. */}
      <span
        aria-hidden="true"
        className={cn('inline-block size-2.5 shrink-0 rounded-full', s.dot)}
      />
      <span>{label}</span>
      {pendingCount !== undefined && pendingCount > 0 && (
        <span data-numeric className="tabular-nums">
          ({pendingCount})
        </span>
      )}
    </span>
  )
}
