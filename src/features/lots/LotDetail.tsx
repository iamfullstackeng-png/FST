import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { ProcessLog } from '@/features/process-log'

import { fetchConsumedBy, fetchProducedBy, fetchScrapForCards } from './api'
import type { LotJobCardLink, LotRow, Machine, ScrapRow } from './types'

/**
 * Everything known about one lot: what made it, what consumed it, what was
 * scrapped alongside, and where it is standing now.
 *
 * Office/supervisor density — 36px rows, information first. SYSTEM_DESIGN §8:
 * "The interface has two audiences with opposite needs. Do not compromise
 * between them." Operator spacing does not belong here.
 *
 * Weights keep the 'en' locale in both languages: SYSTEM_DESIGN §8 RTL,
 * "Numerals stay Western Arabic (0-9) in both languages."
 */

function kg(value: number | null): string {
  if (value === null) return '—'
  return Number(value).toLocaleString('en', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex h-9 items-center justify-between gap-4 border-b border-border px-3">
      <span className="text-label uppercase tracking-[0.06em] text-ink-3">{label}</span>
      <span className="truncate text-ink" data-numeric>
        {children}
      </span>
    </div>
  )
}

/**
 * One slot of a lot's history, and the only place the word "none" is allowed to
 * appear on this screen.
 *
 * THE SYSTEM MUST NEVER STATE A NEGATIVE FACT IT DID NOT DETERMINE. "none"
 * under Produced by is a claim that no job card ever produced this lot. It
 * requires a query that succeeded and returned zero rows -- not a request that
 * failed. Exported so the distinction is directly testable; see
 * negative-claims.test.ts.
 */
export function HistorySlot({
  title,
  failed,
  isEmpty,
  children,
}: {
  title: string
  failed: string | null
  isEmpty: boolean
  children?: React.ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div>
      <div className="px-3 py-2 text-label uppercase tracking-[0.06em] text-ink-3">{title}</div>
      {failed !== null ? (
        <div role="alert" className="px-3 pb-2 text-caption text-danger">
          {t('lots.detailFailed')} — {failed}
        </div>
      ) : isEmpty ? (
        <div className="px-3 pb-2 text-caption text-ink-3">{t('common.empty')}</div>
      ) : (
        children
      )}
    </div>
  )
}

function CardList({
  title,
  links,
  machines,
  failed,
}: {
  title: string
  links: LotJobCardLink[]
  machines: Machine[]
  failed: string | null
}) {
  const { t } = useTranslation()
  return (
    <HistorySlot title={title} failed={failed} isEmpty={links.length === 0}>
      {links.map((link, index) => {
        const machine = machines.find((m) => m.id === link.job_card?.machine_id)
        return (
          <div
            key={`${link.job_card?.id ?? 'unknown'}-${index}`}
            className="flex h-9 items-center justify-between gap-3 border-b border-border px-3"
          >
            <span className="truncate text-ink">
              {link.job_card ? t(`process.${link.job_card.process_type}`) : '—'}
              {machine !== undefined && <span className="text-ink-3"> @{machine.code}</span>}
            </span>
            <span className="flex items-center gap-3">
              <span className="text-caption text-ink-3" data-numeric>
                {link.job_card?.shift_date ?? '—'}
              </span>
              <span className="text-ink tabular-nums" data-numeric>
                {kg(link.weight_kg)} kg
              </span>
            </span>
          </div>
        )
      })}
    </HistorySlot>
  )
}

/**
 * State is keyed by the lot it describes, and a key that does not match the
 * current lot reads as empty. That is what stops a stale panel showing the
 * previous lot's job cards for a frame -- and it does it without a synchronous
 * setState at the top of the effect, which would cascade a render on every
 * selection.
 */
interface DetailState {
  key: string
  consumedBy: LotJobCardLink[]
  producedBy: LotJobCardLink[]
  scrap: ScrapRow[]
  /**
   * Non-null when the history did not load.
   *
   * Without it, a dropped request rendered "none" under Produced by, Consumed
   * by and Scrap attributed — three claims that this lot has no history, made
   * on the strength of a network error.
   */
  failed: string | null
}

const EMPTY_DETAIL: DetailState = {
  key: '',
  consumedBy: [],
  producedBy: [],
  scrap: [],
  failed: null,
}

export function LotDetail({ lot, machines }: { lot: LotRow | null; machines: Machine[] }) {
  const { t, i18n } = useTranslation()
  const [loaded, setLoaded] = useState<DetailState>(EMPTY_DETAIL)
  const lotId = lot?.id ?? ''

  useEffect(() => {
    if (lotId === '') return
    let cancelled = false
    void Promise.all([fetchConsumedBy(lotId), fetchProducedBy(lotId)])
      .then(async ([consumedBy, producedBy]) => {
        // Scrap is attributed to the card that consumed the lot -- that is the
        // operation the material was lost during.
        const cardIds = consumedBy
          .map((link) => link.job_card?.id)
          .filter((id): id is string => id !== undefined)
        const scrap = await fetchScrapForCards(cardIds)
        if (!cancelled) setLoaded({ key: lotId, consumedBy, producedBy, scrap, failed: null })
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setLoaded({
            ...EMPTY_DETAIL,
            key: lotId,
            failed: error instanceof Error ? error.message : 'the history did not load',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [lotId])

  const { consumedBy, producedBy, scrap, failed } = loaded.key === lotId ? loaded : EMPTY_DETAIL

  if (lot === null) {
    return (
      <div className="flex h-40 items-center justify-center text-ink-3">
        {t('lots.noLotSelected')}
      </div>
    )
  }

  const machine = machines.find((m) => m.id === lot.current_machine_id)

  return (
    <div>
      <div className="border-b border-border bg-surface px-3 py-3">
        <div className="text-h1 font-semibold text-ink" data-numeric>
          {lot.lot_code}
        </div>
        <div className="mt-1 text-caption text-ink-2">
          {t(`lotType.${lot.lot_type}`)} · {t(`lotStatus.${lot.status}`)}
        </div>
      </div>

      <Field label={t('lots.weight')}>{kg(lot.weight_kg)} kg</Field>
      {/*
        Width is the LOT's own. Not the width on the coil_receipt this lot
        descends from — those two numbers disagree from the HR cutter onward
        (SYSTEM_DESIGN §2), and the receipt width is not fetched anywhere in
        this feature so it cannot be shown by accident.
      */}
      <Field label={t('lots.widthThisLot')}>
        {lot.width_mm === null ? '—' : `${lot.width_mm.toFixed(2)} mm`}
      </Field>
      <Field label={t('lots.thickness')}>
        {lot.thickness_mm === null ? '—' : `${lot.thickness_mm.toFixed(2)} mm`}
      </Field>
      <Field label={t('lots.pieces')}>{lot.piece_count ?? '—'}</Field>
      <Field label={t('lots.standingAt')}>
        {machine === undefined ? (
          <span className="text-ink-3">{t('lots.yard')}</span>
        ) : (
          `${machine.code} · ${i18n.language === 'ur' ? machine.name_ur : machine.name_en}`
        )}
      </Field>
      <Field label={t('lots.position')}>{lot.location ?? '—'}</Field>

      <CardList
        title={t('lots.producedBy')}
        links={producedBy}
        machines={machines}
        failed={failed}
      />
      <CardList
        title={t('lots.consumedBy')}
        links={consumedBy}
        machines={machines}
        failed={failed}
      />

      <HistorySlot title={t('lots.scrapAttributed')} failed={failed} isEmpty={scrap.length === 0}>
        {scrap.map((row, index) => (
          <div
            key={`${row.scrap_reason?.code ?? 'x'}-${index}`}
            className="flex h-9 items-center justify-between gap-3 border-b border-border px-3"
          >
            <span className="flex items-center gap-2 truncate">
              <span className="text-ink">
                {(i18n.language === 'ur'
                  ? row.scrap_reason?.label_ur
                  : row.scrap_reason?.label_en) ?? t('lots.unknownReason')}
              </span>
              {/* DP-01 M12: derived scrap is computed, not typed. Reports must
                  be able to tell them apart, so the screen does too. */}
              {row.is_derived && (
                <span className="rounded-control bg-surface px-1.5 py-0.5 text-caption text-ink-3">
                  {t('lots.derived')}
                </span>
              )}
            </span>
            <span className="shrink-0 tabular-nums text-ink" data-numeric>
              {kg(row.weight_kg)} kg
            </span>
          </div>
        ))}
      </HistorySlot>

      {/* The full history. The two card lists above answer "which cards touched
          this lot"; this answers "and what did each of them record" — the
          weights, who was at the machine, the tolerance verdict and the
          approval. Same component the approval queue and item 8's coil history
          render, so the three cannot drift. */}
      <div className="border-t border-border px-3 py-3">
        <div className="pb-2 text-label uppercase tracking-[0.06em] text-ink-3">
          {t('processLog.title')}
        </div>
        <ProcessLog lotId={lotId} />
      </div>
    </div>
  )
}
