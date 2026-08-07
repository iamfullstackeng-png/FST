import type { QueryState } from '@/shared/lib/query-state'

import type { LotFilters, LotRow, Machine, ProcessType } from './types'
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
 */

const STATUSES = ['available', 'in_process', 'consumed', 'scrapped'] as const

const statusTone: Record<string, string> = {
  available: 'text-ok',
  in_process: 'text-warn',
  consumed: 'text-ink-3',
  scrapped: 'text-danger',
}

function kg(value: string): string {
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
   */
  state: QueryState<LotRow[]>
  machines: Machine[]
  filters: LotFilters
  selectedLotId: string | null
  onFiltersChange: (next: LotFilters) => void
  onSelect: (lotId: string) => void
}) {
  const lots = state.kind === 'ready' ? state.data : []
  const set = <K extends keyof LotFilters>(key: K, value: LotFilters[K]) => {
    onFiltersChange({ ...filters, [key]: value })
  }

  return (
    <div className="flex h-full flex-col">
      <div className="grid grid-cols-2 gap-3 border-b border-border p-3 lg:grid-cols-6">
        <FilterShell label="Search code">
          <input
            className={controlClass}
            value={filters.search}
            placeholder="COIL-2026-…"
            onChange={(event) => set('search', event.target.value)}
            data-numeric
          />
        </FilterShell>

        <FilterShell label="Stage">
          <select
            className={controlClass}
            value={filters.stage}
            onChange={(event) => set('stage', event.target.value as ProcessType | 'all')}
          >
            <option value="all">All stages</option>
            {PROCESS_ORDER.map((stage) => (
              <option key={stage} value={stage}>
                {stage}
              </option>
            ))}
          </select>
        </FilterShell>

        <FilterShell label="Status">
          <select
            className={controlClass}
            value={filters.status}
            onChange={(event) => set('status', event.target.value as LotFilters['status'])}
          >
            <option value="all">All statuses</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </FilterShell>

        <FilterShell label="Machine">
          <select
            className={controlClass}
            value={filters.machineId}
            onChange={(event) => set('machineId', event.target.value)}
          >
            <option value="all">All machines</option>
            {machines.map((machine) => (
              <option key={machine.id} value={machine.id}>
                {machine.code} — {machine.name_en}
              </option>
            ))}
          </select>
        </FilterShell>

        <FilterShell label="From">
          <input
            type="date"
            className={controlClass}
            value={filters.from}
            onChange={(event) => set('from', event.target.value)}
          />
        </FilterShell>

        <FilterShell label="To">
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
            Could not load lots — {state.message}
          </div>
        )}
        {state.kind === 'loading' && <div className="p-3 text-ink-3">Loading…</div>}
        {state.kind === 'empty' && (
          <div className="p-3 text-ink-3">No lots match these filters.</div>
        )}

        {lots.length > 0 && (
          <table className="w-full border-collapse text-body">
            <thead className="sticky top-0 bg-surface">
              <tr className="text-start text-label uppercase tracking-[0.06em] text-ink-3">
                <th className="h-9 px-3 text-start font-medium">Code</th>
                <th className="h-9 px-3 text-start font-medium">Type</th>
                <th className="h-9 px-3 text-end font-medium">Weight</th>
                {/* The LOT's width. There is no receipt width on this screen. */}
                <th className="h-9 px-3 text-end font-medium">Width</th>
                <th className="h-9 px-3 text-start font-medium">Status</th>
                <th className="h-9 px-3 text-start font-medium">At</th>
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
                    <td className="px-3 font-medium text-ink" data-numeric>
                      {lot.lot_code}
                    </td>
                    <td className="px-3 text-ink-2">{lot.lot_type}</td>
                    <td className="px-3 text-end tabular-nums text-ink" data-numeric>
                      {kg(lot.weight_kg)}
                    </td>
                    <td className="px-3 text-end tabular-nums text-ink-2" data-numeric>
                      {lot.width_mm === null ? '—' : Number(lot.width_mm).toFixed(2)}
                    </td>
                    <td className={`px-3 ${statusTone[lot.status] ?? 'text-ink-2'}`}>
                      {lot.status}
                    </td>
                    <td className="px-3 text-ink-2">
                      {machine === undefined ? (
                        <span className="text-ink-3">yard</span>
                      ) : (
                        <>
                          {machine.code}
                          <span className="text-ink-3"> · {machine.process_type}</span>
                        </>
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
        {lots.length} lot{lots.length === 1 ? '' : 's'}
        {lots.length === 200 ? ' (limit reached — narrow the filters)' : ''}
      </div>
    </div>
  )
}
