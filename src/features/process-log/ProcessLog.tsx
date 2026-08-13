import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'

import {
  fetchLogForCard,
  fetchLogForLot,
  type ProcessLogEntry,
} from '@/features/process-log/api'
import { cn } from '@/shared/lib/utils'
import { isDerived } from '@/shared/lib/derived-figures'
import { DerivedTag } from '@/shared/ui/derived-tag'

/**
 * The history of a record: every stage it went through, and what each recorded.
 *
 * ---------------------------------------------------------------------------
 * ONE COMPONENT, THREE ENTRY POINTS
 * ---------------------------------------------------------------------------
 *
 *   lots browser     <ProcessLog lotId={...} />       what happened to this lot
 *   approval queue   <ProcessLog jobCardId={...} />   what this card records
 *   coil history     <ProcessLog lotId={...} />       item 8, same call
 *
 * The two props are the only difference, and they change the QUERY, not the
 * rendering. Three screens rendering the same facts three ways is three places
 * for "no loss recorded" to quietly become "0 kg".
 *
 * OFFICE AND SUPERVISOR DENSITY. This is a reading screen for someone at a
 * desk — a supervisor deciding whether to accept a card, a clerk answering
 * where a coil went. It is not an operator surface and deliberately does not
 * borrow the wall-tablet scale.
 */

export interface ProcessLogProps {
  /** Every stage that touched this lot. */
  lotId?: string
  /** Just this card's stage. Exactly one of the two must be given. */
  jobCardId?: string
  className?: string
}

export function ProcessLog({ lotId, jobCardId, className }: ProcessLogProps) {
  const { t } = useTranslation()

  const query = useQuery({
    queryKey: ['process-log', lotId ?? null, jobCardId ?? null],
    queryFn: async (): Promise<ProcessLogEntry[]> => {
      if (lotId !== undefined) return fetchLogForLot(lotId)
      if (jobCardId !== undefined) return fetchLogForCard(jobCardId)
      // Neither given is a programming error, not an empty history. Saying so
      // beats rendering "no stages recorded" over a record that was never asked
      // about.
      throw new Error('ProcessLog needs either lotId or jobCardId')
    },
    enabled: lotId !== undefined || jobCardId !== undefined,
    staleTime: 15_000,
  })

  if (query.isLoading) {
    return <p className={cn('text-body text-ink-2', className)}>{t('common.loading')}</p>
  }

  // NEVER "no stages". A failed read is a fact about the network; an empty
  // history is a fact about the plant, and a supervisor acts on the second by
  // going to ask an operator why they did not file a card they did file.
  if (query.isError) {
    return (
      <div
        role="alert"
        className={cn(
          'rounded-(--radius-card) border-(length:--rule) border-danger-border bg-danger-surface p-4',
          className
        )}
      >
        <p className="text-body font-semibold text-danger">{t('processLog.loadFailed')}</p>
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
    )
  }

  const entries = query.data ?? []
  if (entries.length === 0) {
    return <p className={cn('text-body text-ink-2', className)}>{t('processLog.empty')}</p>
  }

  return (
    <ol className={cn('flex flex-col gap-3', className)}>
      {entries.map((entry) => (
        <li key={entry.job_card_id}>
          <Entry entry={entry} />
        </li>
      ))}
    </ol>
  )
}

/** Stage-value keys this build knows how to label. Items 4-6 add to it. */
const STAGE_VALUE_LABELS: Record<string, string> = {
  output_lot_count: 'processLog.outputLotCount',
  piece_count: 'processLog.pieceCount',
  width_in_mm: 'processLog.widthIn',
  width_out_mm: 'processLog.widthOut',
  thickness_in_mm: 'processLog.thicknessIn',
  thickness_out_mm: 'processLog.thicknessOut',
  strip_widths_mm: 'processLog.stripWidths',
  // Items 5 and 6. Labelled here rather than left to render as raw keys — the
  // engine tolerates an unknown key so a new value is never invisible, but
  // shipping one unlabelled would be using that safety net as a design.
  total_width_used_mm: 'processLog.totalWidthUsed',
  side_trim_mm: 'processLog.sideTrim',
  total_length_m: 'processLog.totalLength',
  pipe_sku: 'processLog.pipeSku',
}

function Entry({ entry }: { entry: ProcessLogEntry }) {
  const { t, i18n } = useTranslation()

  const when = entry.started_at ?? entry.submitted_at ?? entry.received_at
  const derived = entry.derived_figures

  return (
    <article className="rounded-(--radius-card) border-(length:--rule) border-border bg-surface">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b-(length:--rule) border-border-soft px-4 py-3">
        <h3 className="text-body font-bold text-ink">
          {t(`nav.stage${STAGE_KEY[entry.process_type] ?? 'Receipt'}`)}
        </h3>
        <span data-numeric className="text-caption text-ink-2">
          {when === null ? '—' : new Date(when).toLocaleString(i18n.language)}
        </span>
        <StatusBadge entry={entry} />
      </header>

      {/* WHO and WHERE. A weight nobody can attribute is worth nothing (§6), so
          these sit above the figures rather than in a footnote. */}
      <dl className="flex flex-wrap gap-x-6 gap-y-1 px-4 py-2 text-caption text-ink-2">
        <Meta label={t('processLog.machine')} value={entry.machine_code} />
        <Meta label={t('processLog.operator')} value={entry.worker_name} />
        <Meta
          label={t('processLog.shift')}
          value={
            entry.shift_code === null
              ? null
              : `${entry.shift_code}${entry.shift_date === null ? '' : ` · ${entry.shift_date}`}`
          }
        />
      </dl>

      <div className="grid gap-px bg-border-soft sm:grid-cols-2 lg:grid-cols-4">
        <Figure label={t('processLog.weightIn')} kg={entry.input_kg} />
        <Figure
          label={t('processLog.weightOut')}
          kg={entry.output_kg}
          derived={isDerived(derived, 'job_output.weight_kg')}
        />
        <Figure
          label={t('processLog.scrap')}
          kg={entry.scrap_kg}
          derived={isDerived(derived, 'scrap_entry.weight_kg')}
        />
        {/* ---------------------------------------------------------------
            NULL LOSS IS NOT ZERO LOSS.
            ---------------------------------------------------------------
            `loss_kg` is nullable and the null is meaningful: the stage
            recorded no loss figure at all. Rendering that as "0 kg" tells a
            reader a measurement was taken and came out at nothing, which is a
            different claim and one nobody made. */}
        <LossFigure kg={entry.loss_kg} pct={entry.loss_pct} />
      </div>

      {/* Stage-specific values. Rendered from whatever keys the view emitted,
          so rolling's thickness and the mill's piece count appear here as items
          4-6 land without this component changing. An unlabelled key renders
          under its raw name rather than being dropped — a value nobody can see
          is worse than one that looks untranslated. */}
      {entry.stage_values !== null && Object.keys(entry.stage_values).length > 0 && (
        <dl className="flex flex-wrap gap-x-6 gap-y-1 border-t-(length:--rule) border-border-soft px-4 py-2 text-caption">
          {Object.entries(entry.stage_values).map(([key, value]) => (
            <div key={key} className="flex items-baseline gap-1.5">
              <dt className="text-ink-3">
                {STAGE_VALUE_LABELS[key] === undefined ? key : t(STAGE_VALUE_LABELS[key])}
              </dt>
              <dd data-numeric className="font-medium text-ink">
                {formatStageValue(value)}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {/* What the operator said when the reading was out of band. */}
      {entry.reason_codes !== null && entry.reason_codes.length > 0 && (
        <div className="border-t-(length:--rule) border-border-soft px-4 py-2">
          {entry.reason_codes.map((r) => (
            <p key={r.code} className="text-caption text-ink-2">
              <span data-numeric className="font-semibold text-ink">
                {r.code}
              </span>{' '}
              {i18n.language === 'ur' ? r.label_ur : r.label_en}
              {r.note !== null && r.note !== '' && ` — ${r.note}`}
            </p>
          ))}
        </div>
      )}

      <footer className="flex flex-wrap gap-x-6 gap-y-1 border-t-(length:--rule) border-border-soft px-4 py-2 text-caption text-ink-2">
        {entry.approved_at !== null && (
          <span>
            {t('processLog.approvedBy', { name: entry.approved_by_name ?? '—' })} ·{' '}
            <span data-numeric>{new Date(entry.approved_at).toLocaleString(i18n.language)}</span>
          </span>
        )}
        {entry.rejection_note !== null && entry.rejection_note !== '' && (
          <span className="text-danger">
            {t('processLog.rejected')}: {entry.rejection_note}
          </span>
        )}
        {/* WHEN THE SERVER GOT IT — not when the tablet captured it. The outbox
            enqueue time is never transmitted, so the offline lag is not
            recoverable, and an entry still sitting on a tablet does not appear
            on this screen at all because it has never existed server-side.
            Labelled "received" rather than "synced" so it does not read as a
            claim about the tablet. */}
        {/* ITEMS 4-6 BATCH. The tablet's own timestamp and the gap to arrival.
            A card entered at 06:00 in a dead spot and received at 14:00 is
            normal operation (§7), and until captured_at travelled it was
            indistinguishable from one entered a minute before it arrived.
            An unknown lag renders as nothing at all rather than as "0" — not
            knowing how long it waited is not the same as it not having waited. */}
        {entry.captured_at !== null && (
          <span>
            {t('processLog.captured')}:{' '}
            <span data-numeric>{new Date(entry.captured_at).toLocaleString(i18n.language)}</span>
          </span>
        )}
        {entry.sync_lag !== null && (
          <span className="font-medium text-warn-ink">
            {t('processLog.syncLag', { lag: formatLag(entry.sync_lag) })}
          </span>
        )}
        {entry.received_at !== null && (
          <span title={t('processLog.receivedHint')}>
            {t('processLog.received')}:{' '}
            <span data-numeric>{new Date(entry.received_at).toLocaleString(i18n.language)}</span>
          </span>
        )}
      </footer>
    </article>
  )
}

const STAGE_KEY: Record<string, string> = {
  receipt: 'Receipt',
  hr_cutter: 'HrCutter',
  pickling: 'Pickling',
  rolling: 'Rolling',
  slitting: 'Slitting',
  pipe_mill: 'PipeMill',
}

/**
 * A Postgres interval as prose.
 *
 * PostgREST sends one as "08:00:01.668043". Rendering that verbatim would be
 * accurate and unreadable — what is being communicated is "this reading is eight
 * hours old", not a duration to the microsecond.
 */
function formatLag(raw: string): string {
  const match = /^(\d+):(\d{2}):(\d{2})/.exec(raw)
  if (match === null) return raw
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours === 0 && minutes === 0) return '< 1 min'
  if (hours === 0) return `${String(minutes)} min`
  return minutes === 0 ? `${String(hours)} h` : `${String(hours)} h ${String(minutes)} min`
}

function formatStageValue(value: unknown): string {
  if (value === null || value === undefined) return '—'
  if (Array.isArray(value)) return value.map((v) => String(v)).join(', ')
  if (typeof value === 'number') return value.toLocaleString('en-US')
  if (typeof value === 'string' || typeof value === 'boolean') return String(value)
  return '—'
}

function Meta({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex items-baseline gap-1.5">
      <dt className="text-ink-3">{label}</dt>
      {/* An em dash, never a blank. A blank reads as a broken render. */}
      <dd className="font-medium text-ink">{value === null || value === '' ? '—' : value}</dd>
    </div>
  )
}

function Figure({
  label,
  kg,
  derived = false,
}: {
  label: string
  kg: number | null
  derived?: boolean
}) {
  return (
    <div className="bg-surface px-4 py-2.5">
      {/* Wraps rather than collides. At four columns the label and the tag
          do not fit on one line, and without this the tag overlapped the text —
          which made the one mark that says "a machine produced this" the least
          legible thing in the cell. */}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label uppercase tracking-[0.06em] text-ink-3">
        {label}
        {derived && <DerivedTag />}
      </div>
      <div data-numeric className="text-body font-semibold text-ink">
        {kg === null ? '—' : `${Number(kg).toLocaleString('en-US')} kg`}
      </div>
    </div>
  )
}

/**
 * The loss, or a sentence saying none was recorded.
 *
 * The three states are genuinely different and the screen must not merge them:
 *
 *   null   no loss figure was recorded by this stage
 *   0      a loss was determined, and it was nothing
 *   n      a loss of n
 *
 * Rendering the first as "0 kg" is the failure this codebase keeps hunting:
 * a reader would take it as a measurement that was made.
 */
function LossFigure({ kg, pct }: { kg: number | null; pct: number | null }) {
  const { t } = useTranslation()

  return (
    <div className="bg-surface px-4 py-2.5">
      <div className="text-label uppercase tracking-[0.06em] text-ink-3">
        {t('processLog.loss')}
      </div>
      {kg === null ? (
        <div className="text-body font-medium text-ink-3">{t('processLog.noLossRecorded')}</div>
      ) : (
        <div data-numeric className="text-body font-semibold text-ink">
          {Number(kg).toLocaleString('en-US')} kg
          {pct !== null && (
            <span className="ms-1.5 text-caption font-medium text-ink-2">
              · {Number(pct).toFixed(2)}%
            </span>
          )}
        </div>
      )}
    </div>
  )
}

function StatusBadge({ entry }: { entry: ProcessLogEntry }) {
  const { t } = useTranslation()

  // No bands configured is NOT a pass. The card has not been judged, and
  // rendering it green would say it was.
  const unjudged = entry.has_bands === false || entry.tolerance_verdict === null

  const tone =
    entry.status === 'approved'
      ? 'bg-ok-surface text-ok'
      : entry.status === 'rejected'
        ? 'bg-danger-surface text-danger'
        : 'bg-warn-surface text-warn-ink'

  return (
    <span className="ms-auto flex items-center gap-2">
      {unjudged && (
        <span className="rounded-full border border-dashed border-border px-2 py-0.5 text-caption text-ink-3">
          {t('processLog.notJudged')}
        </span>
      )}
      <span className={cn('rounded-full px-2 py-0.5 text-caption font-semibold', tone)}>
        {t(`processLog.status.${entry.status}`)}
      </span>
    </span>
  )
}
