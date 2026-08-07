import Dexie, { type EntityTable } from 'dexie'

/**
 * IndexedDB schema. SYSTEM_DESIGN §7.
 *
 * Two stores, doing opposite jobs:
 *
 *   cachedMasterData  READ  — SKUs, machines, shifts, reason codes, tolerance
 *                            rules, open lots at this machine. Refreshed on
 *                            connect; safe to discard at any time.
 *   outbox            WRITE — job cards, scrap entries, quality checks. NOT
 *                            safe to discard: until a row syncs, this is the
 *                            only record that the work happened.
 *
 * The asymmetry is the whole design. Losing the cache costs a refetch; losing
 * the outbox loses a shift's production.
 */

export interface CachedMasterData {
  /** `${table}:${id}` — stable so a refresh overwrites rather than duplicates. */
  key: string
  table: string
  payload: unknown
  fetchedAt: number
}

export interface OutboxRow {
  id?: number
  /**
   * The idempotency key. SYSTEM_DESIGN §7: "Server upserts on client_uuid —
   * duplicate pushes are no-ops." Generated on the device at enqueue time, so
   * a retry after an ambiguous failure cannot create a second job card.
   */
  client_uuid: string
  table: string
  payload: unknown
  created_at: number
  /**
   * 0 = pending, 1 = synced. A number, not a boolean: IndexedDB cannot index
   * booleans, and the pending count is the one query that runs constantly.
   */
  synced: 0 | 1
  attempts: number
  last_error: string | null
  /** When the next attempt is allowed. Drives exponential backoff. */
  next_attempt_at: number
}

export class ForestSteelDb extends Dexie {
  cachedMasterData!: EntityTable<CachedMasterData, 'key'>
  outbox!: EntityTable<OutboxRow, 'id'>

  constructor() {
    super('forest-steel')
    this.version(1).stores({
      cachedMasterData: 'key, table, fetchedAt',
      // client_uuid is unique: enqueueing the same operation twice is a
      // programming error, and it should surface as one rather than as two
      // job cards.
      outbox: '++id, &client_uuid, synced, next_attempt_at, created_at',
    })
  }
}

export const db = new ForestSteelDb()
