import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { Button } from '@/shared/ui/button'

import { fetchMachines, fetchQueue, fetchReview, isSignedIn, signIn } from './api'
import { ApprovalActions } from './ApprovalActions'
import { LanguageSwitcher } from '@/app/language-switcher'

import { ApprovalQueue, QueueCountBadge } from './ApprovalQueue'
import { CardDetail } from './CardDetail'
import { ShiftSummary } from './ShiftSummary'
import type { Machine, ProcessType, QueueRow, ReviewRow } from './types'

/**
 * The supervisor's shell: queue on one side, the card under review on the other.
 *
 * Tablet density throughout — 48px rows and controls (SYSTEM_DESIGN §8). Not the
 * office grid, which is too tight for a screen used standing up, and not the
 * operator's 64px, which would fit four rows on the page and make a queue
 * useless.
 *
 * The sign-in panel is scaffolding for the branch, as in M08; M05 owns auth.
 */

/**
 * How often the queue re-reads.
 *
 * DP-01 M14 acceptance 1: an out-of-tolerance card appears "within seconds of
 * sync". Polling rather than a realtime subscription because the realtime
 * service is excluded from this stack and, more to the point, a wall tablet
 * that silently loses a websocket shows a stale empty queue and looks correct.
 * A poll that fails is visible on the next tick.
 */
const POLL_MS = 5000

interface QueueState {
  key: string
  rows: QueueRow[]
  error: string | null
}

const EMPTY_QUEUE: QueueState = { key: '', rows: [], error: null }

function SignInPanel({ onSignedIn }: { onSignedIn: () => void }) {
  const { t } = useTranslation()
  const [email, setEmail] = useState('supervisor@foreststeel.local')
  const [password, setPassword] = useState('forest123')
  const [error, setError] = useState<string | null>(null)

  return (
    <form
      className="mx-auto mt-16 w-full max-w-sm px-4"
      onSubmit={(event) => {
        event.preventDefault()
        signIn(email, password)
          .then(onSignedIn)
          .catch((cause: unknown) => {
            setError(cause instanceof Error ? cause.message : t('common.error'))
          })
      }}
    >
      <h1 className="text-h1 font-semibold text-ink">{t('approvals.title')}</h1>
      <label className="mt-6 flex flex-col gap-1">
        <span className="text-label uppercase tracking-[0.06em] text-ink-3">{t('auth.email')}</span>
        <input
          className="h-12 rounded-control border border-border bg-bg px-3 text-ink outline-none focus:border-primary"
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
          className="h-12 rounded-control border border-border bg-bg px-3 text-ink outline-none focus:border-primary"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </label>
      {error !== null && <p className="mt-3 text-caption text-danger">{error}</p>}
      <Button type="submit" className="mt-5 h-12 w-full">
        {t('auth.signIn')}
      </Button>
    </form>
  )
}

export function ApprovalsPage() {
  const { t } = useTranslation()
  const [authed, setAuthed] = useState(isSignedIn())
  const [machines, setMachines] = useState<Machine[]>([])
  const [machineId, setMachineId] = useState<string | null>(null)
  const [process, setProcess] = useState<ProcessType | null>(null)
  const [queue, setQueue] = useState<QueueState>(EMPTY_QUEUE)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedCard, setSelectedCard] = useState<ReviewRow | null>(null)
  // Derived rather than cleared in an effect: a card belonging to a previous
  // selection must not linger under the new one for a frame.
  const card =
    selectedCard !== null && selectedCard.job_card_id === selectedId ? selectedCard : null
  const [tab, setTab] = useState<'queue' | 'shift'>('queue')
  const [flash, setFlash] = useState<string | null>(null)
  const [tick, setTick] = useState(0)

  useEffect(() => {
    if (!authed) return
    let cancelled = false
    fetchMachines()
      .then((rows) => {
        if (!cancelled) setMachines(rows)
      })
      .catch((error: unknown) => {
        console.error(error)
      })
    return () => {
      cancelled = true
    }
  }, [authed])

  const queueKey = useMemo(
    () => JSON.stringify([machineId, process, tick]),
    [machineId, process, tick]
  )

  useEffect(() => {
    if (!authed) return
    let cancelled = false
    fetchQueue(machineId, process)
      .then((rows) => {
        if (!cancelled) setQueue({ key: queueKey, rows, error: null })
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setQueue({
            key: queueKey,
            rows: [],
            error: cause instanceof Error ? cause.message : t('common.error'),
          })
        }
      })
    return () => {
      cancelled = true
    }
  }, [authed, queueKey, machineId, process, t])

  // The poll. Bumping `tick` re-runs the effect above rather than duplicating
  // the fetch, so there is one code path that loads the queue.
  useEffect(() => {
    if (!authed) return
    const handle = setInterval(() => {
      setTick((value) => value + 1)
    }, POLL_MS)
    return () => {
      clearInterval(handle)
    }
  }, [authed])

  // The detail panel needs the card's own row even after an action moves it out
  // of the queue -- an approved card is no longer pending, and the supervisor
  // should still see what he just approved rather than an empty panel.
  useEffect(() => {
    if (selectedId === null) return
    let cancelled = false
    fetchReview(selectedId)
      .then((rows) => {
        if (!cancelled) setSelectedCard(rows[0] ?? null)
      })
      .catch((error: unknown) => {
        console.error(error)
      })
    return () => {
      cancelled = true
    }
  }, [selectedId, tick])

  // The rows may be one poll behind, but the ERROR is never dropped for being
  // stale. Carrying `rows` through a key mismatch while resetting `error` to
  // null -- which is what the first version of this did -- meant a queue that
  // was failing every five seconds rendered as "nothing is waiting for you".
  // An empty queue and a broken queue must not look the same on a wall tablet.
  const rows = queue.rows
  const error = queue.error
  const loading = authed && queue.key !== queueKey && rows.length === 0 && error === null
  const escalatedCount = rows.filter((row) => row.escalated).length

  const onDone = useCallback((message: string) => {
    setFlash(message)
    setTick((value) => value + 1)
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
      <header className="flex min-h-12 flex-wrap items-center gap-4 border-b border-border px-3 py-2">
        <span className="text-h2 font-semibold text-ink">{t('approvals.title')}</span>
        <QueueCountBadge count={rows.length} escalated={escalatedCount} />
        <LanguageSwitcher className="ms-auto" />
        <div className="flex gap-1">
          {(['queue', 'shift'] as const).map((value) => (
            <Button
              key={value}
              type="button"
              variant={tab === value ? 'default' : 'outline'}
              className="h-12 px-4"
              onClick={() => setTab(value)}
            >
              {value === 'queue' ? t('approvals.queue') : t('approvals.shiftSummary')}
            </Button>
          ))}
        </div>
      </header>

      {flash !== null && (
        <div
          role="status"
          className="flex min-h-12 items-center justify-between gap-3 border-b border-border bg-surface px-3"
        >
          <span className="text-ok">{flash}</span>
          <button type="button" className="text-ink-3" onClick={() => setFlash(null)}>
            ✕
          </button>
        </div>
      )}

      {tab === 'shift' ? (
        <div className="min-h-0 flex-1 overflow-auto">
          <ShiftSummary />
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
          <section className="min-h-0 flex-1 border-b border-border lg:border-b-0 lg:border-e">
            <ApprovalQueue
              rows={rows}
              machines={machines}
              machineId={machineId}
              process={process}
              loading={loading}
              error={error}
              selectedId={selectedId}
              onMachineChange={setMachineId}
              onProcessChange={setProcess}
              onSelect={setSelectedId}
            />
          </section>

          <section className="flex min-h-0 w-full flex-col lg:w-160">
            <div className="min-h-0 flex-1 overflow-auto">
              <CardDetail jobCardId={selectedId} />
            </div>
            {card !== null && <ApprovalActions card={card} onDone={onDone} />}
          </section>
        </div>
      )}
    </div>
  )
}
