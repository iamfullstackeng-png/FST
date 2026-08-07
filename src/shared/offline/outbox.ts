import { db, type OutboxRow } from './db'

/**
 * The write outbox. SYSTEM_DESIGN §7.
 *
 *   1. Write to Dexie with client_uuid and synced = false
 *   2. Show the operator a success confirmation IMMEDIATELY
 *   3. Background worker attempts push on any connectivity event
 *   4. Server upserts on client_uuid — duplicate pushes are no-ops
 *   5. Mark synced; on permanent failure surface to the supervisor
 *
 * Step 2 is the one that matters on the floor. The operator is told the entry
 * is saved the moment it is durable ON THE DEVICE, never after a round trip —
 * a mill has dead spots, and an operator waiting on a spinner goes back to the
 * paper register. The SyncIndicator is what distinguishes "saved here" from
 * "saved for everyone".
 */

/** Max backoff. An hour, not forever — a shift ends and the tablet is docked. */
const MAX_BACKOFF_MS = 60 * 60 * 1000
const BASE_BACKOFF_MS = 2000

/**
 * Attempts after which a row stops retrying and is surfaced to a supervisor
 * (SYSTEM_DESIGN §7 step 5).
 *
 * ---------------------------------------------------------------------------
 * AN EXHAUSTED ROW IS NEVER DISCARDED. DO NOT ADD A CLEANUP SWEEP.
 * ---------------------------------------------------------------------------
 *
 * Until a row syncs, this device is the ONLY place the work exists. There is
 * no server copy to fall back on — that is the entire premise of the outbox.
 * Dropping a row that has run out of retries therefore deletes a coil's
 * production data outright, and it does so with no trace: no audit_log entry,
 * because audit_log lives in Postgres and this row never reached it.
 *
 * The failure is silent in the worst way. The mass balance would still close
 * for every card that DID sync, so nothing downstream looks wrong. The steel
 * simply stops being accounted for somewhere between the HR cutter and the
 * mill, and surfaces weeks later as an unexplained yield gap in the M16
 * reconciliation — the report whose whole job is to tell the client whether
 * steel is leaving the gate.
 *
 * A row that cannot sync is a problem for a human to look at, not for a
 * timer to tidy away. `discard()` exists and is deliberately never called by
 * the sync worker.
 */
export const MAX_ATTEMPTS = 8

export function backoffMs(attempts: number): number {
  return Math.min(BASE_BACKOFF_MS * 2 ** attempts, MAX_BACKOFF_MS)
}

export interface EnqueueInput {
  table: string
  payload: unknown
  /** Supplied by the caller so the SAME uuid can be reused across a retry. */
  clientUuid: string
}

/**
 * Durably queue one write. Resolves once IndexedDB has it — that is the
 * moment the operator may be told it saved.
 */
export async function enqueue(input: EnqueueInput): Promise<number> {
  // Dexie types the auto-increment key as optional on the entity, so the add()
  // result is widened. It is always a number for an ++id store.
  const row: OutboxRow = {
    client_uuid: input.clientUuid,
    table: input.table,
    payload: input.payload,
    created_at: Date.now(),
    synced: 0,
    attempts: 0,
    last_error: null,
    next_attempt_at: 0,
  }
  const id = await db.outbox.add(row)
  return Number(id)
}

export async function pendingCount(): Promise<number> {
  return db.outbox.where('synced').equals(0).count()
}

/** Rows that have given up and need a human. SYSTEM_DESIGN §7 step 5. */
export async function failedRows(): Promise<OutboxRow[]> {
  return db.outbox
    .where('synced')
    .equals(0)
    .filter((r) => r.attempts >= MAX_ATTEMPTS)
    .toArray()
}

/** Rows eligible to push right now. */
export async function dueRows(now = Date.now()): Promise<OutboxRow[]> {
  return db.outbox
    .where('synced')
    .equals(0)
    .filter((r) => r.attempts < MAX_ATTEMPTS && r.next_attempt_at <= now)
    .sortBy('created_at')
}

export async function markSynced(id: number): Promise<void> {
  await db.outbox.update(id, { synced: 1, last_error: null })
}

export async function markFailed(id: number, error: string): Promise<void> {
  const row = await db.outbox.get(id)
  if (row === undefined) return
  const attempts = row.attempts + 1
  await db.outbox.update(id, {
    attempts,
    last_error: error,
    next_attempt_at: Date.now() + backoffMs(attempts),
  })
}

/**
 * Clears a row a supervisor has resolved. Deliberately explicit and not called
 * by the sync worker: nothing removes production history automatically.
 */
export async function discard(id: number): Promise<void> {
  await db.outbox.delete(id)
}
