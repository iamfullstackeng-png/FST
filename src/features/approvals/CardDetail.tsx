import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ProcessLog } from '@/features/process-log'
import { Badge } from '@/shared/ui/badge'
import { DerivedTag } from '@/shared/ui/derived-tag'
import { ToleranceBadge } from '@/shared/ui/tolerance-badge'

import {
  fetchInputs,
  fetchLotAncestry,
  fetchOutputs,
  fetchPriorDeviations,
  fetchReview,
  fetchScrap,
} from './api'
import {
  formatKg,
  formatPct,
  verdictTone,
  type DeviationRow,
  type LotLine,
  type ReviewRow,
  type ScrapRow,
} from './types'

/**
 * One card, laid out for review rather than for entry.
 *
 * The organising idea is DP-01 M14's: "He is approving a human's number, not
 * the system's arithmetic." Everything a person typed is presented plainly;
 * everything the engine computed is marked, so the supervisor knows which
 * figures his judgement actually applies to. Blurring the two turns review into
 * rubber-stamping, which is the failure mode this screen exists to avoid.
 */

interface Ancestry {
  depth: number
  lot_code: string
  weight_kg: number
  machine_code: string | null
  heat_no: string | null
}

interface DetailState {
  key: string
  review: ReviewRow | null
  inputs: LotLine[]
  outputs: LotLine[]
  scrap: ScrapRow[]
  ancestry: Ancestry[]
  prior: DeviationRow[]
  /**
   * Non-null when the card's detail did not load.
   *
   * THE SYSTEM MUST NEVER STATE A NEGATIVE FACT IT DID NOT DETERMINE. One catch
   * here fed three separate claims -- "no photo attached", "none on record" for
   * prior deviations, and an empty lot history. The middle one is the sharpest:
   * a supervisor deciding whether a 12% loss is a bad shift or a failing machine
   * reads "none on record" as evidence of the first, when the query that would
   * have shown him the pattern simply did not answer.
   */
  failed: string | null
}

const EMPTY: DetailState = {
  key: '',
  review: null,
  inputs: [],
  outputs: [],
  scrap: [],
  ancestry: [],
  prior: [],
  failed: null,
}

/* DerivedTag now lives in shared/ui. It was invented here — a supervisor
   deciding whether to accept a weight must know whether a person put it there —
   and the process log needs the identical distinction for the identical reason.
   Two definitions of "this is how a derived number looks" is two things to
   change when the design moves, and the one that gets missed is the one on the
   screen nobody was looking at. */

function Figure({
  label,
  value,
  derived = false,
  large = false,
}: {
  label: string
  value: string
  derived?: boolean
  large?: boolean
}) {
  return (
    <div className="flex min-h-12 flex-col justify-center border-b border-border px-3 py-1">
      <span className="flex items-center gap-2 text-label uppercase tracking-[0.06em] text-ink-3">
        {label}
        {derived && <DerivedTag />}
      </span>
      <span
        className={`tabular-nums text-ink ${large ? 'text-h1 font-semibold' : 'text-body'}`}
        data-numeric
      >
        {value}
      </span>
    </div>
  )
}

export function CardDetail({ jobCardId }: { jobCardId: string | null }) {
  const { t, i18n } = useTranslation()
  const urdu = i18n.language === 'ur'
  const [loaded, setLoaded] = useState<DetailState>(EMPTY)
  const key = jobCardId ?? ''

  useEffect(() => {
    if (key === '') return
    let cancelled = false
    void (async () => {
      try {
        const [reviewRows, inputs, outputs, scrap] = await Promise.all([
          fetchReview(key),
          fetchInputs(key),
          fetchOutputs(key),
          fetchScrap(key),
        ])
        const review = reviewRows[0] ?? null
        // Where this steel came from — M08's walk, not a second implementation.
        const firstLotId = inputs[0]?.lot?.id ?? null
        const [ancestry, prior] = await Promise.all([
          firstLotId === null ? Promise.resolve([]) : fetchLotAncestry(firstLotId),
          review === null
            ? Promise.resolve([])
            : fetchPriorDeviations(review.machine_id, review.worker_id, key),
        ])
        if (!cancelled) {
          setLoaded({ key, review, inputs, outputs, scrap, ancestry, prior, failed: null })
        }
      } catch (error) {
        if (!cancelled) {
          setLoaded({
            ...EMPTY,
            key,
            failed: error instanceof Error ? error.message : 'the card detail did not load',
          })
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [key])

  const state = loaded.key === key ? loaded : EMPTY
  const review = state.review
  const failed = state.failed

  if (jobCardId === null) {
    return (
      <div className="flex h-40 items-center justify-center text-ink-3">
        {t('approvals.selectCard')}
      </div>
    )
  }
  if (review === null) {
    return <div className="p-3 text-ink-3">{t('common.loading')}</div>
  }

  const derived = new Set(review.derived_figures)
  const outputDerived = derived.has('job_output.weight_kg')
  const photos = state.scrap.filter((row) => row.photo_path !== null)

  return (
    <div>
      <div className="border-b border-border bg-surface px-3 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-h1 font-semibold text-ink" data-numeric>
            {review.machine_code}
          </span>
          <span className="text-ink-2">{review.process_type}</span>
          <Badge variant="outline">{review.shift_code}</Badge>
          <span className="text-caption text-ink-3" data-numeric>
            {review.shift_date}
          </span>
        </div>
        <div className="mt-1 text-caption text-ink-2">
          {t('approvals.operator')}: {review.worker_name} ({review.worker_code})
        </div>
        <div className="mt-2">
          {review.tolerance_verdict === null ? (
            <span className="text-caption text-ink-3">{t('approvals.noBands')}</span>
          ) : (
            <ToleranceBadge
              status={verdictTone(review.tolerance_verdict)}
              label={t(`tolerance.${verdictTone(review.tolerance_verdict)}`)}
              detail={formatPct(review.loss_pct)}
            />
          )}
        </div>
        {/*
          Said plainly, because the screen must not look like it is offering a
          weight field. The column-scope trigger refuses one anyway; a
          supervisor should not have to discover that by being refused.
        */}
        <p className="mt-2 text-caption text-ink-3">{t('approvals.weightsReadOnly')}</p>
      </div>

      <div className="grid grid-cols-2">
        <Figure
          label={t('approvals.in')}
          value={`${formatKg(review.input_kg)} ${t('common.kg')}`}
          large
        />
        <Figure
          label={t('approvals.out')}
          value={`${formatKg(review.output_kg)} ${t('common.kg')}`}
          derived={outputDerived}
          large
        />
        <Figure
          label={t('approvals.scrap')}
          value={`${formatKg(review.scrap_kg)} ${t('common.kg')}`}
        />
        {/* loss_kg is nullable and NULL means "not recorded" — the em dash. */}
        <Figure
          label={t('approvals.loss')}
          value={`${formatKg(review.loss_kg)} ${t('common.kg')}`}
        />
      </div>

      <Section title={t('approvals.inputs')}>
        {state.inputs.map((line, index) => (
          <LotRow key={`${line.lot?.id ?? index}`} line={line} />
        ))}
      </Section>

      <Section title={t('approvals.outputs')}>
        {state.outputs.map((line, index) => (
          <LotRow key={`${line.lot?.id ?? index}`} line={line} derived={outputDerived} />
        ))}
      </Section>

      <Section title={t('approvals.scrap')}>
        {state.scrap.map((row, index) => (
          <div
            key={`${row.scrap_reason?.code ?? 'x'}-${index}`}
            className="flex min-h-12 items-center justify-between gap-3 border-b border-border px-3"
          >
            <span className="flex items-center gap-2 truncate">
              <span className="text-ink">
                {urdu ? row.scrap_reason?.label_ur : row.scrap_reason?.label_en}
              </span>
              {row.is_derived && <DerivedTag />}
            </span>
            <span className="shrink-0 tabular-nums text-ink" data-numeric>
              {formatKg(row.weight_kg)} {t('common.kg')}
            </span>
          </div>
        ))}
      </Section>

      {/*
        The scale photo, large enough to read the display. DP-01 M14 asks for
        it on the card; the schema carries photo_path on scrap_entry and
        coil_receipt only, so what exists is shown and the gap is recorded
        rather than faked with a placeholder.
      */}
      <ClaimSection
        title={t('approvals.photo')}
        failed={failed}
        isEmpty={photos.length === 0}
        emptyLabel={t('approvals.noPhoto')}
        failedLabel={t('approvals.detailFailed')}
      >
        {photos.map((row, index) => (
          <img
            key={index}
            src={row.photo_path ?? ''}
            alt={t('approvals.photo')}
            className="mb-2 w-full max-w-xl rounded-card border border-border"
          />
        ))}
      </ClaimSection>

      <ClaimSection
        title={t('approvals.lotHistory')}
        failed={failed}
        isEmpty={state.ancestry.length === 0}
        emptyLabel={t('common.empty')}
        failedLabel={t('approvals.detailFailed')}
      >
        {
          <ol className="px-3 pb-2">
            {[...state.ancestry]
              .sort((a, b) => b.depth - a.depth)
              .map((row) => (
                <li key={row.lot_code} className="flex items-center gap-2 py-1 text-caption">
                  <span className="text-ink" data-numeric>
                    {row.lot_code}
                  </span>
                  <span className="tabular-nums text-ink-3" data-numeric>
                    {formatKg(row.weight_kg)} {t('common.kg')}
                  </span>
                  {row.machine_code !== null && (
                    <span className="text-ink-3">@{row.machine_code}</span>
                  )}
                  {row.heat_no !== null && (
                    <span className="font-medium text-ink-2" data-numeric>
                      {row.heat_no}
                    </span>
                  )}
                </li>
              ))}
          </ol>
        }
      </ClaimSection>

      {/*
        DP-01 M14: "Pattern is what turns an anomaly into a finding." One card
        at 8% is a bad shift. The same machine at 8% all week is a leaking seal,
        and nothing on the card in front of him would say so.
      */}
      <ClaimSection
        title={t('approvals.priorDeviations')}
        failed={failed}
        isEmpty={state.prior.length === 0}
        emptyLabel={t('approvals.noPrior')}
        failedLabel={t('approvals.detailFailed')}
      >
        {state.prior.map((row) => (
          <div
            key={row.job_card_id}
            className="flex min-h-12 items-center justify-between gap-3 border-b border-border px-3"
          >
            <span className="flex items-center gap-2 text-caption">
              <span className="text-ink-2" data-numeric>
                {row.shift_date}
              </span>
              <span className="text-ink-3" data-numeric>
                {row.machine_code}
              </span>
              <span className="text-ink-3">{row.status}</span>
            </span>
            <span
              className={`shrink-0 tabular-nums ${
                row.tolerance_verdict === 'approval_required'
                  ? 'text-danger'
                  : row.tolerance_verdict === 'reason_required'
                    ? 'text-warn'
                    : 'text-ink-3'
              }`}
              data-numeric
            >
              {formatPct(row.loss_pct)}
            </span>
          </div>
        ))}
      </ClaimSection>

      {review.rejection_note !== null && (
        <div className="border-t border-border p-3">
          <div className="text-label uppercase tracking-[0.06em] text-ink-3">
            {t('approvals.rejectNote')}
          </div>
          {/* lang/dir on the note itself: it was written in Urdu and must render
              in Naskh whatever the surrounding interface language is. */}
          <p lang="ur" dir="rtl" className="mt-1 font-urdu text-body text-ink">
            {review.rejection_note}
          </p>
        </div>
      )}

      {/* The same history the lots browser and item 8's coil screen render.
          Here it repeats figures the panel above already shows, and that is the
          point: a supervisor comparing this card against the stage record is
          reading ONE rendering of those facts, not a second one that could
          disagree with it. */}
      <Section title={t('processLog.title')}>
        <div className="px-3 pb-3">
          <ProcessLog jobCardId={jobCardId} />
        </div>
      </Section>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="px-3 pb-1 pt-3 text-label uppercase tracking-[0.06em] text-ink-3">
        {title}
      </div>
      {children}
    </div>
  )
}

/**
 * A section whose empty state is a CLAIM, and the only place those claims may
 * be made on this screen.
 *
 * "No photo attached." "None on record." Each needs a query that succeeded and
 * returned nothing. One catch block used to feed all three of them here, so a
 * single dropped request told the supervisor that this machine had no prior
 * deviations -- which is exactly the evidence he is looking at the screen to
 * find. Exported so the distinction is directly testable.
 */
export function ClaimSection({
  title,
  failed,
  isEmpty,
  emptyLabel,
  failedLabel,
  children,
}: {
  title: string
  failed: string | null
  isEmpty: boolean
  emptyLabel: string
  failedLabel: string
  children?: React.ReactNode
}) {
  return (
    <Section title={title}>
      {failed !== null ? (
        <p role="alert" className="px-3 pb-2 text-caption text-danger">
          {failedLabel} — {failed}
        </p>
      ) : isEmpty ? (
        <p className="px-3 pb-2 text-caption text-ink-3">{emptyLabel}</p>
      ) : (
        children
      )}
    </Section>
  )
}

function LotRow({ line, derived = false }: { line: LotLine; derived?: boolean }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-border px-3">
      <span className="flex min-w-0 items-center gap-2">
        <span className="truncate text-ink" data-numeric>
          {line.lot?.lot_code ?? '—'}
        </span>
        {line.lot?.width_mm != null && (
          <span className="text-caption text-ink-3" data-numeric>
            {Number(line.lot.width_mm).toFixed(2)} {t('common.mm')}
          </span>
        )}
        {derived && <DerivedTag />}
      </span>
      <span className="shrink-0 tabular-nums text-ink" data-numeric>
        {formatKg(line.weight_kg)} {t('common.kg')}
      </span>
    </div>
  )
}
