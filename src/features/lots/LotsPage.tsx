import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { LanguageSwitcher } from '@/app/language-switcher'

import { isSignedIn } from '@/shared/lib/session'

import { fetchLots, fetchMachines, signIn } from './api'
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
 * The sign-in panel is scaffolding: M05 owns auth and the app shell. It exists
 * so this module can be run and demonstrated on its own branch, and it comes
 * out when the two merge.
 */

type Tab = 'detail' | 'tree'

function SignInPanel({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('supervisor@foreststeel.local')
  const [password, setPassword] = useState('forest123')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    signIn(email, password)
      .then(onSignedIn)
      .catch((cause: unknown) => {
        setError(cause instanceof Error ? cause.message : 'sign-in failed')
      })
      .finally(() => {
        setBusy(false)
      })
  }

  return (
    <form onSubmit={submit} className="mx-auto mt-16 w-full max-w-sm px-4">
      <h1 className="text-h1 font-semibold text-ink">{t('lots.title')}</h1>
      <p className="mt-1 text-caption text-ink-2">{t('lots.signInBody')}</p>
      <label className="mt-6 flex flex-col gap-1">
        <span className="text-label uppercase tracking-[0.06em] text-ink-3">{t('auth.email')}</span>
        <input
          className="h-9 rounded-control border border-border bg-bg px-2 text-ink outline-none focus:border-primary"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
      <label className="mt-3 flex flex-col gap-1">
        <span className="text-label uppercase tracking-[0.06em] text-ink-3">
          {t('auth.password')}
        </span>
        <input
          type="password"
          autoComplete="current-password"
          className="h-9 rounded-control border border-border bg-bg px-2 text-ink outline-none focus:border-primary"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      {error !== null && <p className="mt-3 text-caption text-danger">{error}</p>}
      <button
        type="submit"
        disabled={busy}
        className="mt-5 h-9 w-full rounded-control bg-primary px-3 text-primary-fg disabled:opacity-60"
      >
        {busy ? t('common.loading') : t('auth.signIn')}
      </button>
    </form>
  )
}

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

export function LotsPage() {
  const { t } = useTranslation()
  // Seeded from the stored session, so arriving here with one already open
  // does not ask again. See shared/lib/session.
  const [authed, setAuthed] = useState(isSignedIn)
  const [machines, setMachines] = useState<Machine[]>([])
  const [machinesError, setMachinesError] = useState<string | null>(null)
  const [list, setList] = useState<ListState>(EMPTY_LIST)
  const [filters, setFilters] = useState<LotFilters>(EMPTY_FILTERS)
  const [selectedLotId, setSelectedLotId] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('tree')

  useEffect(() => {
    if (!authed) return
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
  }, [authed])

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
    if (!authed) return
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
  }, [authed, listKey, filters, machineIdsForStage])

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

  if (!authed) {
    return (
      <SignInPanel
        onSignedIn={() => {
          setAuthed(true)
        }}
      />
    )
  }

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 items-center justify-between border-b border-border px-3">
        <span className="font-semibold text-ink">{t('lots.title')}</span>
        <span className="flex items-center gap-3">
          <span className="text-caption text-ink-3">{t('lots.strapline')}</span>
          <LanguageSwitcher />
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <section className="min-h-0 flex-1 border-b border-border lg:border-b-0 lg:border-e">
          <LotBrowser
            state={listState}
            machines={machines}
            filters={filters}
            selectedLotId={selectedLotId}
            onFiltersChange={setFilters}
            onSelect={select}
          />
        </section>

        <section className="flex min-h-0 w-full flex-col lg:w-140">
          <div className="flex h-12 shrink-0 items-center gap-1 border-b border-border px-2">
            {(['tree', 'detail'] as const).map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setTab(value)}
                className={`h-9 rounded-control px-3 ${
                  tab === value ? 'bg-primary text-primary-fg' : 'text-ink-2'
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
