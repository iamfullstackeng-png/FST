import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { ProcessType } from '@/features/job-cards/engine/types'
import { supabase } from '@/shared/lib/supabase'

/**
 * A production stage that IS built, seen from the office.
 *
 * The office and the shop floor want different things from the same stage. An
 * operator wants one number and a keypad; a clerk wants to know the stage is
 * running and what it has produced. So the sidebar does not drop a clerk into
 * the wall tablet — §8 gives that screen no back button and no menu, and landing
 * an office user in it strands them.
 *
 * Instead: what the stage does, how many cards it has filed, and a way to open
 * the tablet deliberately. That is also how the real thing has to work, because
 * the tablet is a different physical device bolted to a machine.
 */
export function StageLive({
  process,
  slug,
  titleKey,
  purposeKey,
}: {
  process: ProcessType
  slug: string
  titleKey: string
  purposeKey: string
}) {
  const { t } = useTranslation()
  const [cards, setCards] = useState<number | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let cancelled = false
    void supabase
      .from('job_card')
      .select('id', { count: 'exact', head: true })
      .eq('process_type', process)
      .then(({ count, error }) => {
        if (cancelled) return
        // An unreadable count renders as a dash, never as zero. "0 cards filed"
        // over a plant that has filed hundreds is the failure mode this project
        // keeps finding.
        if (error !== null) setFailed(true)
        else setCards(count ?? null)
      })
    return () => {
      cancelled = true
    }
  }, [process])

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-10">
      <div className="flex flex-col gap-2">
        <span className="text-label font-bold uppercase tracking-[0.06em] text-ok">
          {t('stage.live')}
        </span>
        <h1 className="text-h1 font-bold text-ink">{t(titleKey)}</h1>
        <p className="text-body text-ink-2">{t(purposeKey)}</p>
      </div>

      <div className="flex flex-wrap gap-3">
        <div className="min-w-40 rounded-(--radius-card) border-(length:--rule) border-border bg-surface px-4 py-3">
          <div className="text-label font-bold uppercase tracking-[0.06em] text-ink-3">
            {t('stage.cardsFiled')}
          </div>
          <div data-numeric className="mt-1 text-display font-bold text-ink">
            {failed || cards === null ? '—' : cards.toLocaleString('en-US')}
          </div>
        </div>
      </div>

      <div className="rounded-(--radius-card) border-(length:--rule) border-border bg-surface p-5">
        <h2 className="text-h2 font-semibold text-ink">{t('stage.tabletTitle')}</h2>
        <p className="mt-1 text-body text-ink-2">{t('stage.tabletBody')}</p>
        <Link
          to={`/operator/${slug}`}
          data-slot="button"
          className="mt-4 inline-flex min-h-(--size-touch-supervisor) items-center rounded-(--radius-control) bg-primary px-5 text-body font-bold text-primary-fg"
        >
          {t('stage.tabletOpen')}
        </Link>
      </div>
    </div>
  )
}
