import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'

import type { QueryState } from '@/shared/lib/query-state'

import type { LotFilters, LotPage, Machine, ProcessType } from './types'
import { PROCESS_ORDER } from './types'

/**
 * The lot browser. Office and supervisor density — 36px rows, information
 * first (SYSTEM_DESIGN §8: "those users need information density, not touch
 * targets").
 *
 * Filter by stage, status, machine and date; search by code. Every filter is
 * applied by PostgREST against the database, not in the browser, so the row
 * limit means "the newest 200 matching" rather than "the newest 200, of which
 * some match".
 *
 * Weights keep the 'en' locale in both languages on purpose. SYSTEM_DESIGN §8,
 * RTL: "Numerals stay Western Arabic (0-9) in both languages." A weight that
 * changed digits with the interface language would be unreadable against the
 * printed tag it is being checked against.
 */

const STATUSES = ['available', 'in_process', 'consumed', 'scrapped'] as const

const statusTone: Record<string, string> = {
  available: 'text-ok',
  in_process: 'text-warn',
  consumed: 'text-ink-3',
  scrapped: 'text-danger',
}

function kg(value: number): string {
  return Number(value).toLocaleString('en', { minimumFractionDigits: 3, maximumFractionDigits: 3 })
}

function FilterShell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-label uppercase tracking-[0.06em] text-ink-3">{label}</span>
      {children}
    </label>
  )
}

const controlClass =
  'h-9 rounded-control border border-border bg-bg px-2 text-body text-ink outline-none focus:border-primary'

export function LotBrowser({
  state,
  machines,
  filters,
  selectedLotId,
  onFiltersChange,
  onSelect,
}: {
  /**
   * One value, so "failed" and "empty" cannot both be plausible at once. Two
   * independent booleans is how a failing list came to render as an empty one.
   *
   * The truncation flag rides INSIDE the ready data for the same reason: a
   * screen whose query has just failed has no rows and therefore nothing to
   * say about whether more of them exist.
   */
  state: QueryState<LotPage>
  machines: Machine[]
  filters: LotFilters
  selectedLotId: string | null
  onFiltersChange: (next: LotFilters) => void
  onSelect: (lotId: string) => void
}) {
  const { t } = useTranslation()
  const page = state.kind === 'ready' ? state.data : null
  const lots = page?.rows ?? []
  const set = <K extends keyof LotFilters>(key: K, value: LotFilters[K]) => {
    onFiltersChange({ ...filters, [key]: value })
  }

  return (
    <div className="flex h-full flex-col">
      <div className="grid grid-cols-2 gap-3 border-b border-border p-3 lg:grid-cols-6">
        <FilterShell label={t('lots.searchCode')}>
          <input
            className={controlClass}
            value={filters.search}
            placeholder="COIL-2026-…"
            onChange={(event) => set('search', event.target.value)}
            data-numeric
          />
        </FilterShell>

        <FilterShell label={t('lots.stage')}>
          <select
            className={controlClass}
            value={filters.stage}
            onChange={(event) => set('stage', event.target.value as ProcessType | 'all')}
          >
            <option value="all">{t('lots.allStages')}</option>
            {PROCESS_ORDER.map((stage) => (
              <option key={stage} value={stage}>
                {t(`process.${stage}`)}
              </option>
            ))}
          </select>
        </FilterShell>

        <FilterShell label={t('lots.colStatus')}>
          <select
            className={controlClass}
            value={filters.status}
            onChange={(event) => set('status', event.target.value as LotFilters['status'])}
          >
            <option value="all">{t('lots.allStatuses')}</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {t(`lotStatus.${status}`)}
              </option>
            ))}
          </select>
        </FilterShell>

        <FilterShell label={t('lots.machine')}>
          <select
            className={controlClass}
            value={filters.machineId}
            onChange={(event) => set('machineId', event.target.value)}
          >
            <option value="all">{t('lots.allMachines')}</option>
            {machines.map((machine) => (
              <option key={machine.id} value={machine.id}>
                {machine.code} — {machine.name_en}
              </option>
            ))}
          </select>
        </FilterShell>

        <FilterShell label={t('lots.from')}>
          <input
            type="date"
            className={controlClass}
            value={filters.from}
            onChange={(event) => set('from', event.target.value)}
          />
        </FilterShell>

        <FilterShell label={t('lots.to')}>
          <input
            type="date"
            className={controlClass}
            value={filters.to}
            onChange={(event) => set('to', event.target.value)}
          />
        </FilterShell>
      </div>

      <div className="flex-1 overflow-auto">
        {state.kind === 'failed' && (
          <div role="alert" className="p-3 text-danger">
            {/* NOT "no lots match". The query did not answer, so nothing has
                been established about what is standing in the yard. */}
            {t('lots.loadFailed')} — {state.message}
          </div>
        )}
        {state.kind === 'loading' && <div className="p-3 text-ink-3">{t('common.loading')}</div>}
        {state.kind === 'empty' && <div className="p-3 text-ink-3">{t('lots.noMatch')}</div>}

        {lots.length > 0 && (
          <table className="w-full border-collapse text-body">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-start text-label uppercase tracking-[0.06em] text-ink-3">
                <th className="h-9 whitespace-nowrap px-3 text-start font-medium">
                  {t('lots.colCode')}
                </th>
                <th className="h-9 px-3 text-start font-medium">{t('lots.colType')}</th>
                <th className="h-9 px-3 text-end font-medium">{t('lots.colWeight')}</th>
                {/* The LOT's width. There is no receipt width on this screen. */}
                <th className="h-9 px-3 text-end font-medium">{t('lots.colWidth')}</th>
                <th className="h-9 px-3 text-start font-medium">{t('lots.colStatus')}</th>
                <th className="h-9 px-3 text-start font-medium">{t('lots.colAt')}</th>
                {/* Item 8's entry point. Deliberately a column of its own rather
                    than something to be found inside the detail panel: "one
                    click from any coil" is the requirement, and a link that
                    needs a selection first is two. */}
                <th className="h-9 px-3 text-end font-medium" />
              </tr>
            </thead>
            <tbody>
              {lots.map((lot) => {
                const machine = machines.find((m) => m.id === lot.current_machine_id)
                return (
                  <tr
                    key={lot.id}
                    onClick={() => onSelect(lot.id)}
                    className={`h-9 cursor-pointer border-b border-border ${
                      lot.id === selectedLotId ? 'bg-surface' : ''
                    }`}
                  >
                    <td className="whitespace-nowrap px-3 font-medium text-ink" data-numeric>
                      {lot.lot_code}
                    </td>
                    <td className="px-3 text-ink-2">{t(`lotType.${lot.lot_type}`)}</td>
                    <td className="px-3 text-end tabular-nums text-ink" data-numeric>
                      {kg(lot.weight_kg)}
                    </td>
                    <td className="px-3 text-end tabular-nums text-ink-2" data-numeric>
                      {lot.width_mm === null ? '—' : lot.width_mm.toFixed(2)}
                    </td>
                    <td className={`px-3 ${statusTone[lot.status] ?? 'text-ink-2'}`}>
                      {t(`lotStatus.${lot.status}`)}
                    </td>
                    <td className="whitespace-nowrap px-3 text-ink-2">
                      {machine === undefined ? (
                        <span className="text-ink-3">{t('lots.yard')}</span>
                      ) : (
                        <>
                          {machine.code}
                          <span className="text-ink-3">
                            {' '}
                            · {t(`process.${machine.process_type}`)}
                          </span>
                        </>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 text-end">
                      {/* COILS ONLY. The journey starts at a receipt, and a
                          strip or a bundle has none of its own — offering the
                          link there would open a screen whose first row could
                          only say "not reached". From a bundle the way in is
                          the coil named on the finished-stock row. */}
                      {lot.coil_receipt_id === null ? null : (
                        <Link
                          to={`/traceability/coil/${lot.id}`}
                          onClick={(event) => {
                            // The row selects a lot; this cell navigates. Without
                            // this the click does both.
                            event.stopPropagation()
                          }}
                          className="text-primary underline underline-offset-2"
                        >
                          {t('coilHistory.openJourney')}
                        </Link>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      <div className="border-t border-border px-3 py-2 text-caption text-ink-3">
        {t('lots.count', { count: lots.length })}
        {/* `page.more` and not `lots.length === PAGE_SIZE`: a full page is not
            evidence of a further one, and 200 exactly is the yard's real total
            as often as it is a truncation. */}
        {page?.more === true ? ` (${t('lots.limitReached')})` : ''}
      </div>
    </div>
  )
}
