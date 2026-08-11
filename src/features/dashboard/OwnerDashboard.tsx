import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { supabase } from '@/shared/lib/supabase'
import { cn } from '@/shared/lib/utils'

/**
 * The owner's dashboard. DP-01 M17.
 *
 * "Five-second read, one-handed: tonnage, yield, and only what needs his eye.
 * He never enters data — nothing here is editable."
 *
 * DARK, and that is not decoration: this is the one surface read on a phone, at
 * 6am and at 11pm, by someone who is not at the plant. `data-density="dashboard"`
 * switches the whole token family (SYSTEM_DESIGN §8, amended).
 *
 * NOTHING IS COMPUTED HERE. Every figure comes from v_dashboard_* — see the head
 * of migration 0033 for why. These are the numbers most likely to be repeated to
 * a bank or a buyer, so there is one definition of them and it sits next to the
 * balances it reads.
 */

interface Summary {
  pipe_kg_today: number | null
  yield_today_pct: number | null
  yield_week_pct: number | null
  lots_in_plant: number | null
  pending_approvals: number | null
}

interface DailyRow {
  shift_date: string
  input_kg: number | null
  output_kg: number | null
  pipe_kg: number | null
}

interface AttentionRow {
  kind: string
  ref_id: string
  detail: string | null
  magnitude: number | null
}

/** Three outcomes, never two: loaded, empty, or failed. */
type Load<T> =
  { state: 'loading' } | { state: 'failed'; message: string } | { state: 'ok'; data: T }

export function OwnerDashboard() {
  const { t } = useTranslation()
  const [summary, setSummary] = useState<Load<Summary | null>>({ state: 'loading' })
  const [daily, setDaily] = useState<Load<DailyRow[]>>({ state: 'loading' })
  const [attention, setAttention] = useState<Load<AttentionRow[]>>({ state: 'loading' })

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const [s, d, a] = await Promise.all([
        supabase.from('v_dashboard_summary').select('*').maybeSingle(),
        supabase
          .from('v_dashboard_daily')
          .select('shift_date, input_kg, output_kg, pipe_kg')
          .order('shift_date', { ascending: false })
          .limit(7),
        supabase.from('v_dashboard_attention').select('*').limit(20),
      ])
      if (cancelled) return
      // Each panel carries its OWN outcome. One failed query must not blank the
      // other two, and must not render as "nothing to report" — an owner who
      // reads an empty attention list believes the plant is running clean.
      setSummary(
        s.error !== null
          ? { state: 'failed', message: s.error.message }
          : { state: 'ok', data: s.data as Summary | null }
      )
      setDaily(
        d.error !== null
          ? { state: 'failed', message: d.error.message }
          : { state: 'ok', data: (d.data ?? []) as DailyRow[] }
      )
      setAttention(
        a.error !== null
          ? { state: 'failed', message: a.error.message }
          : { state: 'ok', data: (a.data ?? []) as AttentionRow[] }
      )
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const s = summary.state === 'ok' ? summary.data : null

  return (
    <div data-density="dashboard" className="min-h-full bg-bg px-6 py-6 text-ink">
      <header className="flex items-baseline justify-between gap-4">
        <h1 className="text-h1 font-bold">{t('dashboard.title')}</h1>
        <span data-numeric className="text-caption text-ink-3">
          {new Date().toLocaleDateString('en-GB', {
            weekday: 'short',
            day: '2-digit',
            month: 'short',
          })}
        </span>
      </header>

      {/* The one number he is looking for. */}
      <section className="mt-6">
        <div className="text-label font-bold uppercase tracking-[0.1em] text-ink-3">
          {t('dashboard.pipeToday')}
        </div>
        <div className="mt-1 flex items-baseline gap-2">
          <span data-numeric className="text-display font-bold leading-none">
            {summary.state === 'failed' || s?.pipe_kg_today == null
              ? '—'
              : (s.pipe_kg_today / 1000).toFixed(1)}
          </span>
          <span className="text-h2 text-ink-2">{t('dashboard.tonnes')}</span>
        </div>
      </section>

      <section className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat
          label={t('dashboard.yieldToday')}
          value={s?.yield_today_pct ?? null}
          suffix="%"
          failed={summary.state === 'failed'}
        />
        <Stat
          label={t('dashboard.yieldWeek')}
          value={s?.yield_week_pct ?? null}
          suffix="%"
          failed={summary.state === 'failed'}
        />
        <Stat
          label={t('dashboard.lotsInPlant')}
          value={s?.lots_in_plant ?? null}
          failed={summary.state === 'failed'}
        />
      </section>

      <SevenDays state={daily} />
      <NeedsYourEye state={attention} />

      <p className="mt-6 text-caption text-ink-3">{t('dashboard.readOnly')}</p>
    </div>
  )
}

function Stat({
  label,
  value,
  suffix = '',
  failed,
}: {
  label: string
  value: number | null
  suffix?: string
  failed: boolean
}) {
  return (
    <div className="rounded-(--radius-card) border-(length:--rule) border-border bg-surface px-3 py-2.5">
      <div className="text-caption text-ink-3">{label}</div>
      {/* An em dash for "not known", never a zero. A yield of 0% and a yield
          nobody could compute are different facts about the plant. */}
      <div data-numeric className="mt-0.5 text-h1 font-bold">
        {failed || value === null ? '—' : `${String(value)}${suffix}`}
      </div>
    </div>
  )
}

/**
 * Seven days of tonnage, as bars.
 *
 * Deliberately not a chart library: this is one number per day on a phone, and
 * a charting dependency would be more code than the thing it draws. Bar width is
 * real mass relative to the best day, which is the design's own rule for the
 * traceability tree — the eye reads proportion before it reads figures.
 */
function SevenDays({ state }: { state: Load<DailyRow[]> }) {
  const { t } = useTranslation()

  return (
    <section className="mt-6">
      <h2 className="text-label font-bold uppercase tracking-[0.1em] text-ink-3">
        {t('dashboard.sevenDays')}
      </h2>

      {state.state === 'failed' ? (
        <Failed message={state.message} />
      ) : state.state === 'loading' ? (
        <p className="mt-2 text-body text-ink-3">{t('common.loading')}</p>
      ) : state.data.length === 0 ? (
        // A real empty: no approved cards in the window. Says so in words rather
        // than drawing an axis with nothing on it.
        <p className="mt-2 text-body text-ink-2">{t('dashboard.noDays')}</p>
      ) : (
        <ol className="mt-3 flex flex-col gap-2">
          {(() => {
            const rows = [...state.data].reverse()
            const peak = Math.max(...rows.map((r) => Number(r.output_kg ?? 0)), 1)
            return rows.map((r) => {
              const kg = Number(r.output_kg ?? 0)
              return (
                <li key={r.shift_date} className="flex items-center gap-3">
                  <span data-numeric className="w-14 shrink-0 text-caption text-ink-3">
                    {new Date(r.shift_date).toLocaleDateString('en-GB', {
                      day: '2-digit',
                      month: 'short',
                    })}
                  </span>
                  <span className="h-5 min-w-0 flex-1 rounded-(--radius-control) bg-surface">
                    <span
                      className="block h-5 rounded-(--radius-control) bg-primary"
                      style={{ width: `${String(Math.max((kg / peak) * 100, 2))}%` }}
                    />
                  </span>
                  <span data-numeric className="w-16 shrink-0 text-end text-caption">
                    {(kg / 1000).toFixed(1)} t
                  </span>
                </li>
              )
            })
          })()}
        </ol>
      )}
    </section>
  )
}

/** The whole point of the screen: the problems come to him. */
function NeedsYourEye({ state }: { state: Load<AttentionRow[]> }) {
  const { t } = useTranslation()

  return (
    <section className="mt-6">
      <h2 className="text-label font-bold uppercase tracking-[0.1em] text-ink-3">
        {t('dashboard.needsEye')}
      </h2>

      {state.state === 'failed' ? (
        <Failed message={state.message} />
      ) : state.state === 'loading' ? (
        <p className="mt-2 text-body text-ink-3">{t('common.loading')}</p>
      ) : state.data.length === 0 ? (
        // Nothing needs him. This is a RESULT, and it is why the failed branch
        // above exists: an owner who reads a failed query as "all clear" stops
        // checking, which is worse than showing him nothing at all.
        <p className="mt-2 rounded-(--radius-card) border-(length:--rule) border-ok-border bg-ok-surface px-3 py-2.5 text-body font-semibold text-ok">
          {t('dashboard.allClear')}
        </p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {state.data.map((row) => (
            <li
              key={`${row.kind}-${row.ref_id}`}
              className={cn(
                'flex items-center justify-between gap-3 rounded-(--radius-card) px-3 py-2.5',
                'border-(length:--rule) border-warn-border bg-warn-surface text-warn'
              )}
            >
              <span className="text-body font-semibold">
                {t(`dashboard.kind.${row.kind}`, { detail: row.detail ?? '' })}
              </span>
              {row.magnitude !== null && (
                <span data-numeric className="text-body">
                  {row.kind === 'approval_waiting'
                    ? t('dashboard.hoursWaiting', { hours: row.magnitude })
                    : `${String(row.magnitude)}%`}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Failed({ message }: { message: string }) {
  const { t } = useTranslation()
  return (
    <div
      role="alert"
      className="mt-2 rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface px-3 py-2.5"
    >
      <p className="text-body font-semibold text-danger">{t('dashboard.failed')}</p>
      <p dir="ltr" className="mt-1 text-caption text-danger">
        {message}
      </p>
    </div>
  )
}
