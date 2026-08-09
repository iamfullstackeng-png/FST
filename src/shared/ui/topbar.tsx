import type { ReactNode } from 'react'

import { cn } from '@/shared/lib/utils'

/**
 * The dark chrome bar.
 *
 * It is the one element common to all 19 screens in the design — floor, office
 * and supervisor alike — and it is what tells an operator glancing across the
 * shed which screens are "the system". It stays #1D2024 whatever the page
 * beneath it is; `[data-slot='topbar']` in index.css flips the status colours
 * to their dark variants so anything dropped inside stays legible.
 *
 * Two forms, because the two audiences need opposite things from it:
 *
 *   FloorTopbar   states WHERE YOU ARE — machine, coil, whether the work is
 *                 saved. §8: "No back button, no menu, no navigation."
 *   OfficeTopbar  is NAVIGATION — the clerk moves between five surfaces all
 *                 day and needs to see all of them at once.
 *
 * The floor bar deliberately has no links. An operator who can navigate can get
 * lost, and a lost operator goes back to the paper register.
 */

export interface FloorTopbarProps {
  /** The machine, in the accent chip. This is the operator's whole context. */
  machine: string
  /** The lot/coil currently in hand, if one is. Rendered in the tag face. */
  lot?: string | null
  /** Operator name, when no lot is selected yet. */
  operator?: string | null
  /** The sync pill — a <SyncIndicator variant="pill" />. */
  status?: ReactNode
  /** Wall clock. The design shows it on every floor screen. */
  clock?: string
  className?: string
}

export function FloorTopbar({
  machine,
  lot,
  operator,
  status,
  clock,
  className,
}: FloorTopbarProps) {
  return (
    <header
      data-slot="topbar"
      className={cn(
        'flex h-16 shrink-0 items-center gap-4 bg-chrome px-6 text-chrome-fg',
        className
      )}
    >
      {/* The machine name is the only place the accent appears in the chrome.
          §8: the accent is for primary actions -- and on a wall tablet pinned
          to one machine, "which machine am I" is the primary fact. */}
      <span className="rounded-(--radius-control) bg-primary px-3.5 py-0.5 text-body font-semibold text-primary-fg">
        {machine}
      </span>

      {/* Lot first when there is one: once a coil is in hand it outranks the
          operator's own name, because it is what they check against the tag. */}
      {lot != null && lot !== '' ? (
        <span data-numeric className="text-h2 font-semibold">
          {lot}
        </span>
      ) : operator != null && operator !== '' ? (
        <span className="text-body">{operator}</span>
      ) : null}

      <span className="ms-auto flex items-center gap-4">
        {status}
        {clock !== undefined && (
          <span data-numeric className="text-caption text-chrome-fg-2">
            {clock}
          </span>
        )}
      </span>
    </header>
  )
}

export interface OfficeNavItem {
  to: string
  label: string
  /** False when the module behind it is not built — rendered, but marked. */
  ready?: boolean
}

export interface OfficeTopbarProps {
  /** Rendered nav items. Pass real <Link>s via `renderItem` to stay router-agnostic. */
  items: OfficeNavItem[]
  renderItem: (item: OfficeNavItem, active: boolean) => ReactNode
  /** Which `to` is current. */
  activeTo?: string
  /** Signed-in user, e.g. "Nadia Khalid · Office". */
  user?: ReactNode
  className?: string
}

export function OfficeTopbar({ items, renderItem, activeTo, user, className }: OfficeTopbarProps) {
  return (
    <header
      className={cn(
        'flex h-14 shrink-0 items-center gap-6 border-b-(length:--rule) border-border bg-surface px-6',
        className
      )}
    >
      <div className="text-h2 font-bold tracking-[0.03em] text-ink">
        FOREST STEEL <span className="text-primary">ERP</span>
      </div>
      <nav className="flex items-center gap-1">
        {items.map((item) => renderItem(item, item.to === activeTo))}
      </nav>
      {user !== undefined && <div className="ms-auto text-caption text-ink-2">{user}</div>}
    </header>
  )
}
