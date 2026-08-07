import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { fetchShiftScrap, fetchShiftSummary } from './api'
import { formatKg, type ShiftScrapRow, type ShiftSummaryRow } from './types'

/**
 * What a supervisor reads at handover: what went through his shift, what was
 * approved, and where the scrap went.
 *
 * Scrap is broken out by category rather than shown as one number — DP-01 M12,
 * "each has a different cause and a different person accountable" — and derived
 * scrap is marked, because a rising side-trim figure is a machine problem and a
 * rising manual-scrap figure is a different conversation entirely.
 */

interface SummaryState {
  rows: ShiftSummaryRow[]
  scrap: ShiftScrapRow[]
  loaded: boolean
  /**
   * Non-null when the summary did not load, and separately when the scrap
   * breakdown did not.
   *
   * THE SYSTEM MUST NEVER STATE A NEGATIVE FACT IT DID NOT DETERMINE. A shift
   * with an empty scrap list is a claim that nothing was scrapped that shift --
   * on a handover screen, that is the difference between "the line ran clean"
   * and "we do not know what the line did".
   */
  failed: string | null
  scrapFailed: string | null
}

function Stat({ label, value, tone = 'ink' }: { label: string; value: string; tone?: string }) {
  return (
    <div className="flex min-h-12 flex-col justify-center border border-border px-3 py-1">
      <span className="text-label uppercase tracking-[0.06em] text-ink-3">{label}</span>
      <span className={`text-h2 font-semibold tabular-nums text-${tone}`} data-numeric>
        {value}
      </span>
    </div>
  )
}

export function ShiftSummary() {
  const { t, i18n } = useTranslation()
  const urdu = i18n.language === 'ur'
  const [state, setState] = useState<SummaryState>({
    rows: [],
    scrap: [],
    loaded: false,
    failed: null,
    scrapFailed: null,
  })
  const [selected, setSelected] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchShiftSummary()
      .then((rows) => {
        if (!cancelled) {
          setState({ rows, scrap: [], loaded: true, failed: null, scrapFailed: null })
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setState({
            rows: [],
            scrap: [],
            loaded: true,
            failed: error instanceof Error ? error.message : 'the shift summary did not load',
            scrapFailed: null,
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  const openShift = (row: ShiftSummaryRow) => {
    const key = `${row.shift_date}|${row.shift_id}`
    setSelected(key)
    void fetchShiftScrap(row.shift_date, row.shift_id)
      .then((scrap) => {
        setState((previous) => ({ ...previous, scrap, scrapFailed: null }))
      })
      .catch((error: unknown) => {
        setState((previous) => ({
          ...previous,
          scrap: [],
          scrapFailed: error instanceof Error ? error.message : 'the scrap breakdown did not load',
        }))
      })
  }

  if (state.failed !== null) {
    return (
      <div role="alert" className="p-3 text-danger">
        {t('approvals.summaryFailed')} — {state.failed}
      </div>
    )
  }
  if (!state.loaded) return <div className="p-3 text-ink-3">{t('common.loading')}</div>
  if (state.rows.length === 0) return <div className="p-3 text-ink-3">{t('common.empty')}</div>

  return (
    <div className="p-3">
      {state.rows.map((row) => {
        const key = `${row.shift_date}|${row.shift_id}`
        const isOpen = key === selected
        return (
          <div key={key} className="mb-4">
            <button
              type="button"
              onClick={() => openShift(row)}
              className="flex min-h-12 w-full items-center gap-3 rounded-control border border-border px-3 text-start"
            >
              <span className="font-medium text-ink" data-numeric>
                {row.shift_date}
              </span>
              <span className="text-ink-2">{urdu ? row.shift_name_ur : row.shift_name_en}</span>
              <span className="ms-auto flex items-center gap-3 text-caption">
                <span className="text-warn" data-numeric>
                  {row.cards_pending} {t('approvals.cardsPending')}
                </span>
                <span className="text-ok" data-numeric>
                  {row.cards_approved} {t('approvals.cardsApproved')}
                </span>
              </span>
            </button>

            {isOpen && (
              <>
                <div className="mt-2 grid grid-cols-2 gap-0 lg:grid-cols-4">
                  <Stat label={t('approvals.cardsSubmitted')} value={String(row.cards_total)} />
                  <Stat
                    label={t('approvals.cardsApproved')}
                    value={String(row.cards_approved)}
                    tone="ok"
                  />
                  <Stat
                    label={t('approvals.cardsRejected')}
                    value={String(row.cards_rejected)}
                    tone="danger"
                  />
                  <Stat
                    label={t('approvals.cardsPending')}
                    value={String(row.cards_pending)}
                    tone="warn"
                  />
                  <Stat
                    label={t('approvals.tonnageIn')}
                    value={`${formatKg(row.input_kg, 0)} ${t('common.kg')}`}
                  />
                  <Stat
                    label={t('approvals.tonnageOut')}
                    value={`${formatKg(row.output_kg, 0)} ${t('common.kg')}`}
                  />
                  <Stat
                    label={t('approvals.scrap')}
                    value={`${formatKg(row.scrap_kg, 0)} ${t('common.kg')}`}
                  />
                  <Stat
                    label={t('approvals.loss')}
                    value={`${formatKg(row.loss_kg, 0)} ${t('common.kg')}`}
                  />
                </div>

                <div className="mt-3">
                  <div className="text-label uppercase tracking-[0.06em] text-ink-3">
                    {t('approvals.scrapByCategory')}
                  </div>
                  {state.scrapFailed !== null ? (
                    <p role="alert" className="text-caption text-danger">
                      {t('approvals.scrapFailed')} — {state.scrapFailed}
                    </p>
                  ) : state.scrap.length === 0 ? (
                    <p className="text-caption text-ink-3">{t('common.empty')}</p>
                  ) : (
                    state.scrap.map((scrapRow, index) => (
                      <div
                        key={`${scrapRow.reason_code}-${index}`}
                        className="flex min-h-12 items-center justify-between gap-3 border-b border-border"
                      >
                        <span className="flex items-center gap-2">
                          <span className="text-ink">
                            {urdu ? scrapRow.reason_label_ur : scrapRow.reason_label_en}
                          </span>
                          {scrapRow.is_derived && (
                            <span className="rounded-control border border-dashed border-border px-1.5 py-0.5 text-caption text-ink-3">
                              {t('approvals.derived')}
                            </span>
                          )}
                        </span>
                        <span className="shrink-0 tabular-nums text-ink" data-numeric>
                          {formatKg(scrapRow.weight_kg)} {t('common.kg')}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}
