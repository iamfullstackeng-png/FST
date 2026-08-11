import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { supabase } from '@/shared/lib/supabase'
import { cn } from '@/shared/lib/utils'

/**
 * The four reports. DP-01 M16.
 *
 * "Exactly four", and the number is the point: a reporting module that grows a
 * fifth grows a fifteenth, and then nobody can say which figure the plant runs
 * on. Each answers one question the business actually asks.
 *
 * Nothing is computed here — every figure comes from v_report_* (0035). Same
 * rule as the dashboard: these get quoted at suppliers and banks, so there is
 * one definition and it sits next to the balances it reads.
 */

type ReportKey = 'yield' | 'loss' | 'stock' | 'movement'

// `as const` so these stay literal view names. Typed as `string` the call
// compiles against any table in the database, and a typo here would become a
// runtime 404 instead of a build error.
const VIEWS = {
  yield: 'v_report_yield',
  loss: 'v_report_loss_by_reason',
  stock: 'v_report_stock',
  movement: 'v_report_movement',
} as const

/** Column order per report. Keys match the view's columns exactly. */
const COLUMNS: Record<ReportKey, { key: string; numeric?: boolean }[]> = {
  yield: [
    { key: 'shift_date' },
    { key: 'machine_code' },
    { key: 'shift_code' },
    { key: 'cards', numeric: true },
    { key: 'input_kg', numeric: true },
    { key: 'output_kg', numeric: true },
    { key: 'scrap_kg', numeric: true },
    { key: 'yield_pct', numeric: true },
  ],
  loss: [
    { key: 'shift_date' },
    { key: 'process_type' },
    { key: 'reason_code' },
    { key: 'label_en' },
    { key: 'is_derived' },
    { key: 'weight_kg', numeric: true },
  ],
  stock: [
    { key: 'lot_type' },
    { key: 'location' },
    { key: 'stage' },
    { key: 'lots', numeric: true },
    { key: 'weight_kg', numeric: true },
    { key: 'pieces', numeric: true },
  ],
  movement: [
    { key: 'shift_date' },
    { key: 'cards', numeric: true },
    { key: 'entered_process_kg', numeric: true },
    { key: 'finished_kg', numeric: true },
    { key: 'scrap_kg', numeric: true },
    { key: 'loss_kg', numeric: true },
  ],
}

type Row = Record<string, unknown>

/**
 * The result, KEYED by the tab that produced it.
 *
 * "Loading" is then a DERIVED fact — the key on screen does not match the tab
 * being asked for — rather than a flag set at the top of an effect. Writing
 * state from an effect is what react-hooks/set-state-in-effect refuses, and the
 * same pattern is already used by the lot browser for the same reason.
 */
type Result =
  | { key: ReportKey; state: 'failed'; message: string }
  | { key: ReportKey; state: 'ok'; rows: Row[] }

export function ReportsPage() {
  const { t } = useTranslation()
  const [tab, setTab] = useState<ReportKey>('yield')
  const [result, setResult] = useState<Result | null>(null)

  useEffect(() => {
    let cancelled = false
    void supabase
      .from(VIEWS[tab])
      .select('*')
      .limit(200)
      .then(({ data, error }) => {
        if (cancelled) return
        // Three outcomes, never two. A failed report rendering as an empty table
        // is a report claiming the plant produced nothing.
        setResult(
          error !== null
            ? { key: tab, state: 'failed', message: error.message }
            : { key: tab, state: 'ok', rows: data ?? [] }
        )
      })
    return () => {
      cancelled = true
    }
  }, [tab])

  const load: Result | { state: 'loading' } =
    result !== null && result.key === tab ? result : { state: 'loading' }
  const columns = COLUMNS[tab]

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex flex-wrap items-center gap-3 border-b-(length:--rule) border-border px-4 py-3">
        <h1 className="text-h2 font-bold text-ink">{t('reports.title')}</h1>
        <nav className="flex flex-wrap gap-1">
          {(Object.keys(VIEWS) as ReportKey[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => {
                setTab(key)
              }}
              className={cn(
                'rounded-(--radius-control) px-3 py-1.5 text-body',
                tab === key
                  ? 'bg-chrome font-semibold text-chrome-fg'
                  : 'border-(length:--rule) border-border text-ink-2 hover:text-ink'
              )}
            >
              {t(`reports.tab.${key}`)}
            </button>
          ))}
        </nav>
        {load.state === 'ok' && (
          <span data-numeric className="ms-auto text-caption text-ink-3">
            {t('reports.rows', { count: load.rows.length })}
          </span>
        )}
      </header>

      <p className="border-b-(length:--rule) border-border px-4 py-2 text-caption text-ink-2">
        {t(`reports.note.${tab}`)}
      </p>

      <div className="min-h-0 flex-1 overflow-auto">
        {load.state === 'loading' && (
          <p className="p-4 text-body text-ink-3">{t('common.loading')}</p>
        )}

        {load.state === 'failed' && (
          <div
            role="alert"
            className="m-4 rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface p-4"
          >
            <p className="text-body font-semibold text-danger">{t('reports.failed')}</p>
            <p dir="ltr" className="mt-1 text-caption text-danger">
              {load.message}
            </p>
          </div>
        )}

        {load.state === 'ok' && load.rows.length === 0 && (
          // A real empty: the query worked and the plant has nothing to report
          // for this one. Said in words, so it cannot be confused with the
          // failure branch above.
          <p className="p-4 text-body text-ink-2">{t('reports.empty')}</p>
        )}

        {load.state === 'ok' && load.rows.length > 0 && (
          <table className="w-full text-body">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-label uppercase tracking-[0.06em] text-ink-2">
                {columns.map((c) => (
                  <th
                    key={c.key}
                    className={cn(
                      'h-9 whitespace-nowrap px-3 font-bold',
                      c.numeric ? 'text-end' : 'text-start'
                    )}
                  >
                    {t(`reports.col.${c.key}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {load.rows.map((row, i) => (
                <tr key={i} className="border-t-(length:--rule) border-border-soft">
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      {...(c.numeric ? { 'data-numeric': '' } : {})}
                      className={cn(
                        'h-9 whitespace-nowrap px-3',
                        c.numeric ? 'text-end' : 'text-start text-ink-2'
                      )}
                    >
                      {format(row[c.key])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}

/**
 * A cell.
 *
 * `null` becomes an em dash, never a zero — the binding rule from M05. A yield
 * of NULL means the machine ran no input; printing 0% beside it would read as a
 * catastrophe on a report someone quotes.
 */
function format(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'boolean') return value ? '✓' : '—'
  if (typeof value === 'number') return value.toLocaleString('en-US')
  if (typeof value === 'string') {
    // numeric(14,3) arrives from PostgREST as a STRING, so grouping separators
    // have to be applied here or every weight in every report renders raw.
    const asNumber = Number(value)
    return value !== '' && !Number.isNaN(asNumber) ? asNumber.toLocaleString('en-US') : value
  }
  // Anything else is a shape this table was not built for. JSON rather than
  // String(): "[object Object]" in a report column tells a reader nothing about
  // what went wrong.
  return JSON.stringify(value)
}
