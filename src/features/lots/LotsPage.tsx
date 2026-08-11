import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { SignInGate } from '@/shared/ui/sign-in-gate'

import { fetchLots, fetchMachines } from './api'
import { cn } from '@/shared/lib/utils'

import { GenealogyTree } from './GenealogyTree'
import { LotBrowser } from './LotBrowser'
import { LotDetail } from './LotDetail'
import { isEmptyArray, resolveQuery } from '@/shared/lib/query-state'

import { EMPTY_FILTERS, EMPTY_PAGE, type LotFilters, type LotPage, type Machine } from './types'

/**
 * The lots module: browser on the left, detail and genealogy on the right.
 *
 * Office and supervisor surface. There is no operator entry point here by
 * design — an operator's lot picker is v_lot_current, scoped to their own
 * machine (SYSTEM_DESIGN §6, "One job card at their machine. Nothing else."),
 * and it belongs to the job-card module.
 *
 * Sign-in is the shared SignInGate, not a panel of this feature's own. This
 * module used to carry one, /approvals carried a second and shared/ui carried a
 * third; three ways to be signed in is the same defect as two token stores, one
 * level up. One session now covers all four screens.
 */

type Tab = 'detail' | 'tree'

/**
 * The result set is KEYED by the filters that produced it.
 *
 * "Loading" is then a derived fact — the key on screen does not match the key
 * being asked for — rather than a flag set synchronously at the top of an
 * effect, which cascades a render on every keystroke in the search box.
 */
interface ListState {
  key: string
  page: LotPage
  error: string | null
}

const EMPTY_LIST: ListState = { key: '', page: EMPTY_PAGE, error: null }

function LotsScreen() {
  const { t } = useTranslation()
  const [machines, setMachines] = useState<Machine[]>([])
  const [machinesError, setMachinesError] = useState<string | null>(null)
  const [list, setList] = useState<ListState>(EMPTY_LIST)
  const [filters, setFilters] = useState<LotFilters>(EMPTY_FILTERS)
  const [selectedLotId, setSelectedLotId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('tree')

  useEffect(() => {
    let cancelled = false
    fetchMachines()
      .then((rows) => {
        if (!cancelled) setMachines(rows)
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setMachinesError(cause instanceof Error ? cause.message : 'could not load machines')
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  // Stage is a property of the machine a lot is standing at, so the stage
  // filter resolves to a machine-id set here and goes to the database as one.
  const machineIdsForStage = useMemo(() => {
    if (filters.stage === 'all') return null
    return machines.filter((machine) => machine.process_type === filters.stage).map((m) => m.id)
  }, [filters.stage, machines])

  const listKey = useMemo(
    () => JSON.stringify([filters, machineIdsForStage]),
    [filters, machineIdsForStage]
  )

  useEffect(() => {
    let cancelled = false
    fetchLots(filters, machineIdsForStage)
      .then((page) => {
        if (!cancelled) setList({ key: listKey, page, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setList({
            key: listKey,
            page: EMPTY_PAGE,
            error: cause instanceof Error ? cause.message : 'could not load lots',
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [listKey, filters, machineIdsForStage])

  // The error is read from `list` directly, NOT from a key-matched copy. Passing
  // it through EMPTY_LIST on a stale key reset it to null, so a browser failing
  // on every filter change rendered "No lots match these filters" -- a claim
  // about the yard, produced by a failed request.
  const listState = resolveQuery({
    error: list.error ?? machinesError,
    settled: list.key === listKey,
    data: list.page,
    isEmpty: (page: LotPage) => isEmptyArray(page.rows),
  })

  const selectedLot = useMemo(
    () => list.page.rows.find((lot) => lot.id === selectedLotId) ?? null,
    [list.page, selectedLotId]
  )

  const select = useCallback((lotId: string) => {
    setSelectedLotId(lotId)
  }, [])

  return (
    // h-full, not h-dvh: this screen renders INSIDE the shell, under a
    // 56px topbar. Sizing to the viewport pushed its own footer that far
    // below the fold on every laptop.
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 items-center justify-between border-b border-border px-3">
        <span className="font-semibold text-ink">{t('lots.title')}</span>
        <span className="flex items-center gap-3">
          <span className="text-caption text-ink-3">{t('lots.strapline')}</span>
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section className="min-h-0 flex-1 overflow-x-auto border-b border-border lg:border-b-0 lg:border-e">
          <LotBrowser
            state={listState}
            machines={machines}
            filters={filters}
            selectedLotId={selectedLotId}
            onFiltersChange={setFilters}
            onSelect={select}
          />
        </section>

        {/* The panel appears when there is something to put in it.
            Held open with "Select a lot" it cost 480px of a screen whose whole
            job is the table beside it — the machine column was clipped to keep
            an empty box on screen. A lot is selected within one click of
            arriving, so the cost of showing it late is nothing. */}
        <section
          className={cn(
            'flex min-h-0 w-full flex-col lg:w-120',
            selectedLotId === null && 'hidden'
          )}
        >
          <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
            {(['tree', 'detail'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                className={`h-9 rounded-control px-3 ${
                  tab === value ? 'bg-chrome font-semibold text-chrome-fg' : 'text-ink-2'
                }`}
              >
                {value === 'tree' ? t('lots.tabTree') : t('lots.tabDetail')}
              </button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-auto">
            {tab === 'tree' ? (
              <GenealogyTree
                rootLotId={selectedLotId}
                selectedLotId={selectedLotId}
                onSelect={select}
              />
            ) : (
              <LotDetail lot={selectedLot} machines={machines} />
            )}
          </div>
        </section>
      </div>
    </div>
  )
}

/**
 * The gate mounts the screen, rather than the screen asking whether it should
 * render. An inner component that only exists when there IS a session cannot
 * fire a query with the anon key and read the 401 as an empty yard.
 */
export function LotsPage() {
  return (
    <SignInGate suggestedEmail="supervisor@foreststeel.local">
      <LotsScreen />
    </SignInGate>
  )
}
