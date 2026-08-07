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
 */
export interface SyncIndicatorProps {
  status: 'synced' | 'pending' | 'offline'
  /** Queued writes not yet accepted by the server. Shown when > 0. */
  pendingCount?: number
  /** Label from i18n — never hardcoded English. */
  label: string
  className?: string
}

const styles: Record<SyncIndicatorProps['status'], string> = {
  // §8: --ok means synced, --warn means pending, --danger means offline.
  synced: 'text-ok',
  pending: 'text-warn',
  offline: 'text-danger',
}

export function SyncIndicator({ status, pendingCount, label, className }: SyncIndicatorProps) {
  return (
    <span
      data-slot="sync-indicator"
      data-status={status}
      role="status"
      className={cn(
        'inline-flex items-center gap-2 text-[length:--text-body] font-medium',
        styles[status],
        className
      )}
    >
      {/* A filled dot, not an icon font: it stays legible through a scratched
          screen protector at arm's length, which §8 principle 3 requires. */}
      <span aria-hidden="true" className="text-[0.7em] leading-none">
        ●
      </span>
      <span>{label}</span>
      {pendingCount !== undefined && pendingCount > 0 && (
        <span data-numeric className="tabular-nums">
          ({pendingCount})
        </span>
      )}
    </span>
  )
}
