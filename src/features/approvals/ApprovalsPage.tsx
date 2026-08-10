import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import { cn } from '@/shared/lib/utils'
import { Button } from '@/shared/ui/button'
import { SignInGate } from '@/shared/ui/sign-in-gate'

import { fetchMachines, fetchQueue, fetchReview } from './api'
import { ApprovalActions } from './ApprovalActions'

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

function ApprovalsScreen() {
  const { t } = useTranslation()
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
  }, [])

  const queueKey = useMemo(
    () => JSON.stringify([machineId, process, tick]),
    [machineId, process, tick]
  )

  useEffect(() => {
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
  }, [queueKey, machineId, process, t])

  // The poll. Bumping `tick` re-runs the effect above rather than duplicating
  // the fetch, so there is one code path that loads the queue.
  useEffect(() => {
    const handle = setInterval(() => {
      setTick((value) => value + 1)
    }, POLL_MS)
    return () => {
      clearInterval(handle)
    }
  }, [])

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
  const loading = queue.key !== queueKey && rows.length === 0 && error === null
  const escalatedCount = rows.filter((row) => row.escalated).length

  const onDone = useCallback((message: string) => {
    setFlash(message)
    setTick((value) => value + 1)
  }, [])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex min-h-12 flex-wrap items-center gap-4 border-b border-border px-3 py-2">
        <span className="text-h2 font-semibold text-ink">{t('approvals.title')}</span>
        <QueueCountBadge count={rows.length} escalated={escalatedCount} />
        <div className="flex gap-1">
          {(['queue', 'shift'] as const).map((value) => (
            <Button
              key={value}
              type="button"
              // `outline` in both states, tinted dark when selected. The
              // `default` variant is --primary, and §8 reserves the accent for
              // primary ACTIONS: which of two tabs you are reading is a state.
              // Orange here put the loudest colour on the screen next to
              // Approve and Return, which are the two controls that earn it.
              variant="outline"
              aria-pressed={tab === value}
              className={cn(
                'h-12 px-4',
                tab === value && 'border-chrome bg-chrome font-semibold text-chrome-fg'
              )}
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

/**
 * One sign-in for the whole app, not one per feature. This screen carried its
 * own panel, /lots carried a second and shared/ui carried a third; a supervisor
 * walking from the queue to the genealogy tree was asked to sign in again in
 * front of whoever was watching.
 */
export function ApprovalsPage() {
  return (
    <SignInGate suggestedEmail="supervisor@foreststeel.local">
      <ApprovalsScreen />
    </SignInGate>
  )
}
