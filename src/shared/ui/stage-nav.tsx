import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { ArrowLeft, ArrowRight, ChevronLeft } from 'lucide-react'

import { cn } from '@/shared/lib/utils'
import { STAGES, stageIndex } from '@/shared/lib/stages'

/**
 * Moving between stages.
 *
 * ---------------------------------------------------------------------------
 * THIS DELIBERATELY CONTRADICTS SYSTEM_DESIGN §8
 * ---------------------------------------------------------------------------
 *
 * §8 says of the wall tablet: "No back button, no menu, no navigation." The
 * reasoning is sound and worth restating rather than deleting -- an operator who
 * can wander off mid-card leaves a half-entered weight behind, and a lost
 * operator goes back to the paper register.
 *
 * The plant owner asked for both a back button and forward stage buttons, on
 * every screen. That is an informed override, not an oversight: the tablets are
 * currently being demonstrated on a laptop rather than bolted to a machine, and
 * a screen with no way out is unusable for showing anyone the route.
 *
 * Two mitigations keep the original concern honest:
 *
 *   - `guard` lets a screen refuse the move while an entry is part-typed, so
 *     leaving is always a decision rather than an accident.
 *   - The strip shows the route in the order steel moves, so "forward" means
 *     the next machine, not an arbitrary menu. An operator reading it learns
 *     the plant; §8's own argument for the sidebar ordering.
 *
 * If these tablets are ever bolted to machines for real, render the operator
 * variant with `compact` and drop the forward links -- back alone is enough.
 */

/**
 * Back, one screen.
 *
 * `history.back()` rather than a fixed destination: the clerk who reached
 * Traceability from Stock and the one who typed the URL want different things,
 * and only the history knows which happened. `fallback` covers the case where
 * there is no history to go back to -- a tablet opened cold on its own URL,
 * which would otherwise leave the button doing nothing at all.
 */
export function BackButton({
  fallback = '/stock',
  guard,
  className,
  tone = 'office',
}: {
  fallback?: string
  /** Return false to refuse the move. Used to protect a part-typed card. */
  guard?: () => boolean
  className?: string
  tone?: 'office' | 'floor'
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()

  return (
    <button
      type="button"
      data-slot="button"
      aria-label={t('nav.back')}
      onClick={() => {
        if (guard !== undefined && !guard()) return
        if (window.history.length > 1) navigate(-1)
        else void navigate(fallback, { replace: true })
      }}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-(--radius-control) border-(length:--rule) px-3',
        tone === 'floor'
          ? 'min-h-12 border-chrome-fg-2/30 bg-chrome text-body text-chrome-fg'
          : 'min-h-(--size-touch-office) border-border bg-surface text-body text-ink-2',
        className
      )}
    >
      {/* The chevron is mirrored under RTL by `rtl:rotate-180`: "back" is a
          direction on screen, not a glyph, and an Urdu reader moving right-to-left
          expects it pointing the other way. */}
      <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden />
      {t('nav.back')}
    </button>
  )
}

/**
 * The route, as a strip of links.
 *
 * `variant` decides where the links point, because the same six stages exist as
 * two different surfaces: the office review screens under /production, and the
 * wall tablets under /operator. Nothing else differs.
 */
export function StageStrip({
  currentSlug,
  variant,
  guard,
  className,
}: {
  currentSlug?: string
  variant: 'office' | 'operator'
  guard?: () => boolean
  className?: string
}) {
  const { t } = useTranslation()
  const base = variant === 'office' ? '/production' : '/operator'
  const here = stageIndex(currentSlug)

  return (
    <nav
      aria-label={t('nav.groupProduction')}
      className={cn('flex items-center gap-1 overflow-x-auto', className)}
    >
      {STAGES.map((stage, i) => {
        const active = i === here
        // Goods In has no wall tablet -- it is a form, not a job card, because
        // there is no input lot to balance against. Linking to /operator/goods-in
        // would land on the "no config for this stage" screen.
        const missing = variant === 'operator' && stage.slug === 'goods-in'
        const label = (
          <>
            <span data-numeric className={cn('text-caption font-semibold', 'text-primary')}>
              {stage.number}
            </span>
            <span className="truncate">{t(stage.labelKey)}</span>
          </>
        )

        if (missing) {
          return (
            <span
              key={stage.slug}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-(--radius-control) px-2.5 py-1 text-caption text-ink-3 opacity-50"
            >
              {label}
            </span>
          )
        }

        return (
          <Link
            key={stage.slug}
            to={`${base}/${stage.slug}`}
            aria-current={active ? 'page' : undefined}
            onClick={(e) => {
              if (guard !== undefined && !guard()) e.preventDefault()
            }}
            className={cn(
              'inline-flex shrink-0 items-center gap-1.5 rounded-(--radius-control) px-2.5 py-1 text-caption',
              active
                ? 'bg-surface font-semibold text-ink'
                : 'text-ink-2 hover:bg-surface/60 hover:text-ink'
            )}
          >
            {label}
          </Link>
        )
      })}
    </nav>
  )
}

/**
 * Previous and next machine, for a screen too narrow for the whole strip.
 *
 * The wall tablet gets this rather than `StageStrip`: six links at operator type
 * scale do not fit beside the machine chip and the sync pill, and §8's "one
 * number per screen" is about not making the operator hunt.
 */
export function StageStepper({
  currentSlug,
  variant,
  guard,
  className,
}: {
  currentSlug?: string
  variant: 'office' | 'operator'
  guard?: () => boolean
  className?: string
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const base = variant === 'office' ? '/production' : '/operator'
  const here = stageIndex(currentSlug)

  // Goods In is skipped in the operator direction for the reason above.
  const first = variant === 'operator' ? 1 : 0
  const previous = here > first ? STAGES[here - 1] : undefined
  const next = here >= 0 && here < STAGES.length - 1 ? STAGES[here + 1] : undefined

  const go = (slug: string) => () => {
    if (guard !== undefined && !guard()) return
    void navigate(`${base}/${slug}`)
  }

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <button
        type="button"
        data-slot="button"
        disabled={previous === undefined}
        onClick={previous === undefined ? undefined : go(previous.slug)}
        className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-(--radius-control) border-(length:--rule) border-chrome-fg-2/30 px-3 text-body text-chrome-fg disabled:opacity-30"
      >
        <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
        {previous === undefined ? t('nav.prevStage') : t(previous.labelKey)}
      </button>
      <button
        type="button"
        data-slot="button"
        disabled={next === undefined}
        onClick={next === undefined ? undefined : go(next.slug)}
        className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-(--radius-control) border-(length:--rule) border-chrome-fg-2/30 px-3 text-body text-chrome-fg disabled:opacity-30"
      >
        {next === undefined ? t('nav.nextStage') : t(next.labelKey)}
        <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
      </button>
    </div>
  )
}
