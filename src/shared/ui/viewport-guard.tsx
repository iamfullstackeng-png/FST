import { type ReactNode } from 'react'

import { MIN_OPERATOR_VIEWPORT_PX, useViewportFits } from '@/shared/ui/use-viewport-fits'

/**
 * Refuses to render an operator surface that will not fit, and says so.
 *
 * SYSTEM_DESIGN §8 principle 1: "If an operator scrolls or zooms, the design
 * failed and they will go back to the paper register." The layout therefore
 * cannot scroll — but `overflow: hidden` alone fails SILENTLY, and silent is
 * the worse failure. SAVE disappears below the fold and the operator sees a
 * form with no way to submit it. They conclude the system is broken, not that
 * the tablet is too short, and the next entry goes on paper.
 *
 * Same principle as the em-dash rule in WeightDisplay: never let a missing
 * thing look like a present thing. A clipped SAVE button looks like an
 * application bug; a message naming the required height is a device problem
 * someone can act on.
 */

export interface ViewportGuardProps {
  children: ReactNode
  labels: {
    title: string
    body: string
  }
}

export function ViewportGuard({ children, labels }: ViewportGuardProps) {
  const fits = useViewportFits()

  if (fits) return <>{children}</>

  return (
    <div
      role="alert"
      data-slot="viewport-guard"
      className="flex h-dvh flex-col items-center justify-center gap-4 bg-bg px-8 text-center"
    >
      <p className="text-(length:--text-h1) font-semibold text-danger">{labels.title}</p>
      <p className="max-w-md text-(length:--text-body) text-ink-2">{labels.body}</p>
      {/* The two numbers a technician needs, in the one script both languages
          read. Deliberately outside the translated copy so the message is
          actionable even if the wrong locale is loaded. */}
      <p data-numeric dir="ltr" className="text-(length:--text-body) font-medium text-ink">
        {MIN_OPERATOR_VIEWPORT_PX} px minimum ·{' '}
        {typeof window === 'undefined' ? '—' : window.innerHeight} px available
      </p>
    </div>
  )
}
