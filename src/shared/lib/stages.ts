/**
 * The six stages of the line, as data.
 *
 * Separate from `shared/ui/stage-nav.tsx` because that file exports components
 * and this exports constants — mixing the two breaks React Fast Refresh, which
 * can only hot-swap a module whose every export is a component.
 *
 * The order is the order steel moves, which is also the sidebar's order and the
 * numbers painted on the machines. SYSTEM_DESIGN §2. Keeping one list means
 * "stage 3" cannot mean pickling in the nav and rolling in the stepper.
 */

export interface Stage {
  /** kebab-case, matching both /production/:slug and /operator/:slug. */
  slug: string
  /** The number painted on the machine. */
  number: number
  labelKey: string
}

export const STAGES: Stage[] = [
  { slug: 'goods-in', number: 1, labelKey: 'nav.stageReceipt' },
  { slug: 'hr-cutter', number: 2, labelKey: 'nav.stageHrCutter' },
  { slug: 'pickling', number: 3, labelKey: 'nav.stagePickling' },
  { slug: 'rolling', number: 4, labelKey: 'nav.stageRolling' },
  { slug: 'slitting', number: 5, labelKey: 'nav.stageSlitting' },
  { slug: 'pipe-mill', number: 6, labelKey: 'nav.stagePipeMill' },
]

/** -1 when the slug is not a stage — Stock and Approvals are not on the line. */
export function stageIndex(slug: string | undefined): number {
  if (slug === undefined) return -1
  return STAGES.findIndex((s) => s.slug === slug)
}
