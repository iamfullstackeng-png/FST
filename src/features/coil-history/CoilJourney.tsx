import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { fetchCoilJourney, type JourneyStage } from '@/features/coil-history/api'
import { ProcessLog } from '@/features/process-log'
import { cn } from '@/shared/lib/utils'

/**
 * Item 8 — one coil, receipt to pipe. The demo's closing screen.
 *
 * ---------------------------------------------------------------------------
 * A JOURNEY, NOT A TREE
 * ---------------------------------------------------------------------------
 *
 * The genealogy tree already draws this coil's lineage, and it is the right
 * shape for "what came out of what". It is the wrong shape for the question this
 * screen answers, which is not about structure at all:
 *
 *     2,400 kg went in. 2,050 kg came out. Where did 350 kg go?
 *
 * A tree spreads that across twelve branches and makes the reader do the
 * subtraction. A single column, in the order the steel moved, with the gap
 * printed at every hop, does not. Same data, different shape — and the shape is
 * the whole contribution.
 *
 * ---------------------------------------------------------------------------
 * ONE RENDERER FOR THE STAGE FACTS
 * ---------------------------------------------------------------------------
 *
 * Opening a stage renders <ProcessLog jobCardId=... />, the same component the
 * approval queue and the lots browser render. Nothing here re-draws a weight, a
 * tolerance verdict or a loss figure. Three components rendering the same facts
 * is three places for "no loss recorded" to become "0 kg", and this codebase has
 * already paid that bill once.
 *
 * ---------------------------------------------------------------------------
 * WHAT MUST NEVER APPEAR
 * ---------------------------------------------------------------------------
 *
 * "No heat number on this chain" is a claim about the plant's records. It is
 * only allowed to come from a query that succeeded and genuinely found none. The
 * fetch throws rather than returning [], and the failure branch below says the
 * journey did not load — a fact about the network — with the message and a
 * retry.
 *
 * Likewise a stage the steel has not reached renders as NOT YET REACHED. Never
 * as 0 kg, which would say the mill ran and produced nothing, and never as
 * complete.
 */

function kg(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  return `${Number(value).toLocaleString('en-US', {
    minimumFractionDigits: 3,
    maximumFractionDigits: 3,
  })} kg`
}

function pct(value: number | null | undefined): string {
  if (value === null || value === undefined) return ''
  return `${Number(value).toFixed(2)}%`
}

const STAGE_LABEL: Record<string, string> = {
  receipt: 'nav.stageReceipt',
  hr_cutter: 'nav.stageHrCutter',
  pickling: 'nav.stagePickling',
  rolling: 'nav.stageRolling',
  slitting: 'nav.stageSlitting',
  pipe_mill: 'nav.stagePipeMill',
}

export function CoilJourneyPage() {
  const { lotId } = useParams<{ lotId: string }>()
  return <CoilJourney coilLotId={lotId ?? ''} />
}

export function CoilJourney({ coilLotId }: { coilLotId: string }) {
  const { t, i18n } = useTranslation()
  const [openStage, setOpenStage] = useState<number | null>(null)

  const query = useQuery({
    queryKey: ['coil-journey', coilLotId],
    queryFn: () => fetchCoilJourney(coilLotId),
    enabled: coilLotId !== '',
    staleTime: 15_000,
  })

  if (query.isLoading) {
    return (
      <div data-density="office" className="mx-auto w-full max-w-4xl px-6 py-6">
        <p className="text-body text-ink-2">{t('common.loading')}</p>
      </div>
    )
  }

  // A FACT ABOUT THE NETWORK, NOT ABOUT THE STEEL. Nothing on this branch may
  // suggest the coil has no history.
  if (query.isError) {
    return (
      <div data-density="office" className="mx-auto w-full max-w-4xl px-6 py-6">
        <div
          role="alert"
          className="rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface p-4"
        >
          <p className="text-body font-semibold text-danger">{t('coilHistory.loadFailed')}</p>
          <p dir="ltr" className="mt-1 text-caption text-danger">
            {query.error instanceof Error ? query.error.message : ''}
          </p>
          <button
            type="button"
            data-slot="button"
            onClick={() => void query.refetch()}
            className="mt-3 min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border bg-surface px-4 text-body"
          >
            {t('common.retry')}
          </button>
        </div>
      </div>
    )
  }

  const stages = query.data ?? []

  // The function returns six rows for any coil it can see. None at all means the
  // lot is not visible to this user or does not exist — which is a different
  // sentence from "this coil has no history".
  if (stages.length === 0) {
    return (
      <div data-density="office" className="mx-auto w-full max-w-4xl px-6 py-6">
        <p className="text-body text-ink-2">{t('coilHistory.notFound')}</p>
      </div>
    )
  }

  const receipt = stages[0]
  const lastReached = [...stages].reverse().find((s) => s.reached)
  const totalLossKg = lastReached?.cumulative_kg ?? null
  const totalLossPct = lastReached?.cumulative_pct ?? null

  return (
    <div data-density="office" className="mx-auto w-full max-w-4xl px-6 py-6">
      <header>
        <h1 data-numeric className="font-mono text-h1 font-bold text-ink">
          {receipt?.lot_code ?? t('coilHistory.title')}
        </h1>
        <p className="mt-1 text-body text-ink-2">{t('coilHistory.strapline')}</p>

        {/* Supplier, heat and date. An em dash where one was not recorded —
            never a blank, and never a guess. */}
        <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-caption text-ink-2">
          <Meta label={t('coilHistory.supplier')} value={receipt?.supplier_name ?? null} />
          <Meta label={t('coilHistory.heatNo')} value={receipt?.heat_no ?? null} mono />
          <Meta
            label={t('coilHistory.received')}
            value={
              receipt?.received_at === null || receipt?.received_at === undefined
                ? null
                : new Date(receipt.received_at).toLocaleDateString(i18n.language)
            }
          />
          <Meta
            label={t('coilHistory.rust')}
            value={
              receipt?.rust_condition === null || receipt?.rust_condition === undefined
                ? null
                : t(`rustCondition.${receipt.rust_condition}`, {
                    defaultValue: receipt.rust_condition,
                  })
            }
          />
        </dl>
      </header>

      <ol className="mt-6 flex flex-col">
        {stages.map((stage) => (
          <li key={stage.seq}>
            <StageRow
              stage={stage}
              open={openStage === stage.seq}
              onToggle={() => {
                setOpenStage(openStage === stage.seq ? null : stage.seq)
              }}
            />
          </li>
        ))}
      </ol>

      {/* THE HEADLINE. The gap between what was received and what is left, which
          is the question the owner cannot answer about his own plant. In danger
          colour because it is a loss, not a statistic. */}
      <div
        className={cn(
          'mt-6 flex flex-wrap items-baseline justify-between gap-3 rounded-(--radius-card) border-(length:--rule) p-4',
          totalLossKg === null
            ? 'border-border bg-surface'
            : 'border-danger-border bg-danger-surface'
        )}
      >
        <span className="text-body font-bold uppercase tracking-[0.06em] text-ink-2">
          {t('coilHistory.totalLoss')}
        </span>
        {totalLossKg === null ? (
          // Nothing has been processed yet. Not "0 kg lost", which would claim a
          // measurement that nobody made.
          <span className="text-body text-ink-3">{t('coilHistory.nothingProcessed')}</span>
        ) : (
          <span data-numeric className="text-h1 font-bold text-danger">
            {kg(totalLossKg)}
            <span className="ms-2 text-body font-semibold">
              ({pct(totalLossPct)} {t('coilHistory.ofReceived')})
            </span>
          </span>
        )}
      </div>
    </div>
  )
}

function StageRow({
  stage,
  open,
  onToggle,
}: {
  stage: JourneyStage
  open: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation()
  const cardIds = stage.job_card_ids ?? []

  return (
    <div
      className={cn(
        'border-(length:--rule) border-b-0 border-border first:rounded-t-(--radius-card) last:rounded-b-(--radius-card) last:border-b-(length:--rule)',
        stage.reached ? 'bg-surface' : 'bg-bg'
      )}
    >
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 px-4 py-3">
        <span
          data-numeric
          className={cn(
            'w-5 shrink-0 text-caption font-semibold',
            stage.reached ? 'text-primary' : 'text-ink-3'
          )}
        >
          {stage.seq}
        </span>

        <span
          className={cn('min-w-32 text-body font-bold', stage.reached ? 'text-ink' : 'text-ink-3')}
        >
          {t(STAGE_LABEL[stage.stage] ?? 'coilHistory.title')}
        </span>

        {stage.reached ? (
          <>
            <span data-numeric className="min-w-36 text-body font-semibold text-ink">
              {kg(stage.weight_kg)}
            </span>

            {/* THE GAP, IN DANGER COLOUR. It is the point of the screen: not
                what survived each stage, but what did not. */}
            {stage.delta_kg !== null && (
              <span data-numeric className="text-body font-bold text-danger">
                −{kg(stage.delta_kg)}
                <span className="ms-1.5 text-caption font-semibold">({pct(stage.delta_pct)})</span>
              </span>
            )}

            {/* STILL IN THE YARD — AND DELIBERATELY NOT IN DANGER COLOUR.
                Steel the previous stage produced that has not reached this one
                is work in progress, not loss. Colouring it like the gap above
                would restate the plant's inventory as its scrap; against a real
                demo coil that mistake read as an 88.6% loss on a plant that had
                lost 4.3%. */}
            {stage.waiting_kg !== null && Number(stage.waiting_kg) > 0 && (
              <span data-numeric className="text-caption font-semibold text-warn-ink">
                {kg(stage.waiting_kg)} {t('coilHistory.stillWaiting')}
              </span>
            )}

            <StageExtras stage={stage} />

            <span className="ms-auto flex items-center gap-2">
              {/* Provisional, and said so. The figures include cards a
                  supervisor has not accepted yet. */}
              {stage.unapproved_cards !== null && stage.unapproved_cards > 0 && (
                <span className="rounded-full bg-warn-surface px-2 py-0.5 text-caption font-semibold text-warn-ink">
                  {t('coilHistory.unapproved', { count: stage.unapproved_cards })}
                </span>
              )}
              {/* This stage's cards also ate steel from another coil, so the
                  scrap and loss on this row are the card's, not this coil's
                  alone. Named rather than quietly folded in. */}
              {stage.has_mixed_cards === true && (
                <span className="rounded-full border border-dashed border-border px-2 py-0.5 text-caption text-ink-3">
                  {t('coilHistory.mixedCards')}
                </span>
              )}
              {cardIds.length > 0 && (
                <button
                  type="button"
                  data-slot="button"
                  aria-expanded={open}
                  onClick={onToggle}
                  className="min-h-(--size-touch-office) rounded-(--radius-control) border-(length:--rule) border-border px-3 text-body"
                >
                  {open ? t('coilHistory.hideDetail') : t('coilHistory.showDetail')}
                </button>
              )}
            </span>
          </>
        ) : (
          // NOT YET REACHED. Not zero, and not complete. The steel has not got
          // here, and a row of zeros would say the machine ran and made nothing.
          <span className="text-body italic text-ink-3">{t('coilHistory.notReached')}</span>
        )}
      </div>

      {open && cardIds.length > 0 && (
        <div className="border-t-(length:--rule) border-border-soft px-4 py-3">
          {/* THE ONE RENDERER. Same component as the approval queue and the lots
              browser; this screen adds no second opinion about what a stage
              recorded. */}
          {cardIds.map((id) => (
            <ProcessLog key={id} jobCardId={id} className="mb-3 last:mb-0" />
          ))}
        </div>
      )}
    </div>
  )
}

/** The facts that make a stage recognisable: what it changed. */
function StageExtras({ stage }: { stage: JourneyStage }) {
  const { t } = useTranslation()
  const bits: string[] = []

  // Rolling is the stage that changes thickness (item 4). Shown only where the
  // two genuinely differ, so every other row does not carry a noisy "1.6 → 1.6".
  if (
    stage.thickness_in_mm !== null &&
    stage.thickness_out_mm !== null &&
    Number(stage.thickness_in_mm) !== Number(stage.thickness_out_mm)
  ) {
    bits.push(
      `${Number(stage.thickness_in_mm).toFixed(3)} → ${Number(stage.thickness_out_mm).toFixed(3)} mm`
    )
  }

  // Slitting: how many strips came off (item 5).
  if (stage.stage === 'slitting' && stage.lots_out !== null) {
    bits.push(t('coilHistory.strips', { count: stage.lots_out }))
  }

  // The mill: pieces and metres (item 6).
  if (stage.piece_count !== null) {
    bits.push(t('coilHistory.pipes', { count: stage.piece_count }))
  }
  if (stage.length_m !== null) {
    bits.push(`${Number(stage.length_m).toLocaleString('en-US', { maximumFractionDigits: 3 })} m`)
  }

  if (bits.length === 0) return null

  return (
    <span data-numeric className="text-caption text-ink-2">
      {bits.join(' · ')}
    </span>
  )
}

function Meta({
  label,
  value,
  mono = false,
}: {
  label: string
  value: string | null
  mono?: boolean
}) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-ink-3">{label}</dt>
      <dd
        {...(mono ? { 'data-numeric': true, dir: 'ltr' } : {})}
        className={cn('font-medium text-ink', mono && 'font-mono')}
      >
        {/* An em dash, never a blank. A blank reads as a broken render. */}
        {value === null || value === '' ? '—' : value}
      </dd>
    </div>
  )
}
