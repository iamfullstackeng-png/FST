import { useTranslation } from 'react-i18next'

import { Badge } from '@/shared/ui/badge'
import { ToleranceBadge } from '@/shared/ui/tolerance-badge'

import {
  formatAge,
  formatPct,
  verdictTone,
  type Machine,
  type ProcessType,
  type QueueRow,
} from './types'
import { PROCESS_ORDER } from './types'

/**
 * The queue. EP-01 RK-11 is the design constraint, not a nicety.
 *
 * Today the supervisor types these numbers himself. If this screen reads as a
 * smaller version of data entry he will conclude the system took his job and
 * handed it to the operators, and he will resist it. So every column answers a
 * REVIEW question — what deviated, by how much, how long has it been waiting —
 * and none of them offers a field to type into.
 *
 * Tablet density: 48px rows and 48px controls (SYSTEM_DESIGN §8). Not the 36px
 * office grid, and not the 64px operator target.
 */

/** The one number a supervisor should be able to read from across the room. */
export function QueueCountBadge({ count, escalated }: { count: number; escalated: number }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex items-center gap-2">
      <span
        className={`inline-flex h-8 min-w-8 items-center justify-center rounded-control px-2 text-h2 font-semibold ${
          // Cards waiting IS a status -- §8's warn, the same colour the floor
          // used to flag them. Not the accent: nothing here is an action, and
          // orange on a count made the number compete with the buttons that are.
          count === 0 ? 'bg-surface text-ink-3' : 'bg-warn-surface text-warn'
        }`}
        data-numeric
      >
        {count}
      </span>
      <span className="text-ink-2">{t('approvals.pending')}</span>
      {escalated > 0 && (
        <span className="text-caption text-danger" data-numeric>
          {escalated} · {t('approvals.escalated')}
        </span>
      )}
    </span>
  )
}

const controlClass =
  'h-12 rounded-control border border-border bg-bg px-3 text-body text-ink outline-none focus:border-primary'

export function ApprovalQueue({
  rows,
  machines,
  machineId,
  process,
  loading,
  error,
  selectedId,
  onMachineChange,
  onProcessChange,
  onSelect,
}: {
  rows: QueueRow[]
  machines: Machine[]
  machineId: string | null
  process: ProcessType | null
  loading: boolean
  error: string | null
  selectedId: string | null
  onMachineChange: (id: string | null) => void
  onProcessChange: (p: ProcessType | null) => void
  onSelect: (id: string) => void
}) {
  const { t, i18n } = useTranslation()
  const urdu = i18n.language === 'ur'

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-border p-3">
        <select
          className={controlClass}
          value={machineId ?? 'all'}
          aria-label={t('approvals.machine')}
          onChange={(event) =>
            onMachineChange(event.target.value === 'all' ? null : event.target.value)
          }
        >
          <option value="all">{t('approvals.allMachines')}</option>
          {machines.map((machine) => (
            <option key={machine.id} value={machine.id}>
              {machine.code} — {urdu ? machine.name_ur : machine.name_en}
            </option>
          ))}
        </select>

        <select
          className={controlClass}
          value={process ?? 'all'}
          aria-label={t('approvals.process')}
          onChange={(event) =>
            onProcessChange(
              event.target.value === 'all' ? null : (event.target.value as ProcessType)
            )
          }
        >
          <option value="all">{t('approvals.allProcesses')}</option>
          {/* The enum VALUE is what goes to the database; the label is what a
              supervisor reads. Rendering the value left "hr_cutter" sitting in
              a dropdown beside a fully translated queue -- the same raw-enum
              slip fixed in the rows of this file, still here in its filter. */}
          {PROCESS_ORDER.map((value) => (
            <option key={value} value={value}>
              {t(`process.${value}`)}
            </option>
          ))}
        </select>
      </div>

      <div className="flex-1 overflow-auto">
        {error !== null && <div className="p-3 text-danger">{error}</div>}
        {error === null && loading && <div className="p-3 text-ink-3">{t('common.loading')}</div>}
        {error === null && !loading && rows.length === 0 && (
          <div className="p-6 text-center text-ink-3">{t('approvals.nonePending')}</div>
        )}

        <ul>
          {rows.map((row) => (
            <li key={row.job_card_id}>
              <button
                type="button"
                onClick={() => onSelect(row.job_card_id)}
                aria-current={row.job_card_id === selectedId}
                className={`flex min-h-12 w-full items-center gap-3 border-b border-border px-3 py-2 text-start ${
                  row.job_card_id === selectedId ? 'bg-surface' : ''
                }`}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-medium text-ink" data-numeric>
                      {row.machine_code}
                    </span>
                    <span className="text-ink-2">{t(`process.${row.process_type}`)}</span>
                    <Badge variant="outline">{row.shift_code}</Badge>
                    <span className="text-caption text-ink-3">{row.worker_name}</span>
                  </span>
                  <span className="mt-1 flex flex-wrap items-center gap-2">
                    {/*
                      The deviation that put the card here. A NULL verdict means
                      no bands are configured for this process — shown as such,
                      never as a pass, because "we did not check" and "it is
                      fine" are different facts.
                    */}
                    {row.tolerance_verdict === null ? (
                      <span className="text-caption text-ink-3">{t('approvals.noBands')}</span>
                    ) : (
                      <ToleranceBadge
                        status={verdictTone(row.tolerance_verdict)}
                        label={t(`tolerance.${verdictTone(row.tolerance_verdict)}`)}
                        detail={formatPct(row.loss_pct)}
                      />
                    )}
                  </span>
                </span>

                {/*
                  Age, prominent and at the end of the row. DP-01 M14: a card
                  pending longer than one shift is escalated — by then the steel
                  has moved on and the person who could explain the number has
                  gone home.
                */}
                <span className="flex shrink-0 flex-col items-end">
                  <span
                    className={`text-h2 font-semibold tabular-nums ${
                      row.escalated ? 'text-danger' : 'text-ink-2'
                    }`}
                    data-numeric
                  >
                    {formatAge(row.age)}
                  </span>
                  {row.escalated && (
                    <span className="text-caption text-danger">{t('approvals.escalated')}</span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
