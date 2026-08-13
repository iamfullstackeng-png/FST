/**
 * DP-01 M08 acceptance 5: "Lot codes are unique under concurrent insert — test
 * with parallel transactions, not sequential ones."
 *
 * This cannot be written in pgTAP. Every pgTAP file runs inside one transaction
 * that is rolled back at the end, so two statements in it are never concurrent
 * with each other — a sequential test would pass against a minting scheme with
 * a race in it and tell us nothing.
 *
 * So: real client connections, real overlapping transactions, real COMMITs.
 *
 * The two paths mint differently and race differently, and both are exercised:
 *
 *   roots     COIL-2026-0847 — a per-year, per-type sequence. nextval() never
 *             returns the same number twice and never blocks, so these should
 *             overlap freely.
 *
 *   children  STRIP-0847-03 — an index among siblings, which is a read of the
 *             sibling count followed by a write. That is a textbook race, and
 *             lot_code.mint() closes it with a transaction-scoped advisory lock
 *             on the parent. This test is what proves the lock is actually
 *             there and actually held.
 *
 * ---------------------------------------------------------------------------
 * THIS FILE OWNS ITS DATABASE. THE GAP IS CLOSED.
 * ---------------------------------------------------------------------------
 *
 * WORKERS is 16 and each takes its own connection, on purpose — the race only
 * exists when the transactions genuinely overlap. Supabase's session-mode pooler
 * caps a project at 15 clients, so against the hosted demo both tests died with
 *
 *     EMAXCONNSESSION: max clients reached in session mode
 *
 * and that was written up here as an environment limit to live with. It was not
 * something to live with. The file died on the sixteenth connection, BEFORE
 * `afterAll` could run, so the lots it had already minted stayed behind: one
 * receipt and seventeen phantom lots in the demo database, showing in the lots
 * browser and counted in stock alongside about two dozen real ones.
 *
 * Lowering WORKERS to fit under the cap was never the fix. It would leave a
 * green test that no longer exercises the contention it exists to prove — and a
 * green test is one nobody looks at again.
 *
 * So the file no longer borrows a database. `createOwnedDatabase` builds one:
 * direct connection, no pooler, every migration applied, dropped whole at the
 * end. Residue is impossible rather than tidied up — teardown drops the
 * database, and a crash that skips teardown leaves debris only inside a scratch
 * database that the next run deletes.
 *
 * It also means the advisory lock in lot_code.mint() is now genuinely under
 * test wherever the suite runs, which is what the gap notice used to say it was
 * not.
 *
 * Needs a direct Postgres: `pnpm db:start`, or FST_TEST_DIRECT_DB_URL. It will
 * refuse a pooled URL rather than half-run against one.
 */

import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createOwnedDatabase, type OwnedDatabase } from '@/test/owned-database'

/** How many transactions pile onto the same insert at once. */
const WORKERS = 16

/** Seeded by 0008 into every migrated database, so it needs no fixture. */
const PLANT_ID = '0f5e5f52-0000-4000-8000-000000000001'

let owned: OwnedDatabase
let admin: Client
let parentLotId: string
let receiptId: string

/**
 * Runs one insert in its own transaction, from its own connection.
 *
 * Each worker commits as soon as its insert returns rather than waiting for the
 * others. That is deliberate: the sibling path serialises on an advisory lock
 * held to end-of-transaction, so holding all sixteen transactions open and
 * committing them together would simply deadlock the test against its own
 * orchestration. Begin/insert/commit per worker still overlaps them — which is
 * the thing being tested — while letting the lock do its job.
 */
async function insertInOwnTransaction(sql: string, params: unknown[]): Promise<string> {
  const client = new Client({ connectionString: owned.url })
  await client.connect()
  try {
    await client.query('begin')
    const result = await client.query<{ lot_code: string }>(sql, params)
    await client.query('commit')
    const row = result.rows[0]
    if (row === undefined) throw new Error('insert returned no row')
    return row.lot_code
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    throw error
  } finally {
    await client.end()
  }
}

beforeAll(async () => {
  owned = await createOwnedDatabase('lotcode')
  admin = new Client({ connectionString: owned.url })
  await admin.connect()

  // THE FIXTURES ARE THIS FILE'S OWN.
  //
  // They used to be looked up by name — `where name = 'Amreli Steels'` — which
  // quietly made the test depend on whatever the shared database happened to
  // have been seeded with. A migrated database has a plant and no suppliers, so
  // the file creates what it needs and nothing is ambient.
  const supplier = await admin.query<{ id: string }>(
    `insert into public.supplier (plant_id, name)
     values ($1, 'Concurrency Fixture Steels') returning id`,
    [PLANT_ID]
  )
  const grade = await admin.query<{ id: string }>(
    `insert into public.steel_grade (plant_id, code, name)
     values ($1, 'FIXTURE-CR', 'Concurrency fixture grade') returning id`,
    [PLANT_ID]
  )

  // Committed up front so every worker's own transaction can see it. A fixture
  // created inside one worker's transaction would be invisible to the other
  // fifteen, and the test would be measuring nothing.
  const receipt = await admin.query<{ id: string }>(
    `insert into public.coil_receipt
       (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
        declared_kg, actual_kg, rust_condition)
     values ($1, $2, $3, 'HEAT-M08-CONCURRENCY', 2.00, 1250.00,
             100000.000, 100000.000, 'light')
     returning id`,
    [PLANT_ID, supplier.rows[0]?.id, grade.rows[0]?.id]
  )
  receiptId = receipt.rows[0]?.id ?? ''

  const parent = await admin.query<{ id: string }>(
    `insert into public.lot
       (plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm)
     values ($1, 'coil', $2, 90000.000, 1250.00, 2.00)
     returning id`,
    [PLANT_ID, receiptId]
  )
  parentLotId = parent.rows[0]?.id ?? ''
}, 120_000)

afterAll(async () => {
  // NO ROW-LEVEL CLEANUP. There used to be three DELETEs here, ordered around
  // ON DELETE RESTRICT, and they are exactly what did not run when the pooler
  // killed the file mid-test. Dropping the database cannot half-succeed.
  await admin?.end().catch(() => undefined)
  await owned?.drop()
  // An explicit budget, because vitest's default hook timeout is 10s and this
  // hook is the one that must not be allowed to fail: DROP DATABASE ... WITH
  // (FORCE) has sixteen just-closed connections to reap, and under a full-suite
  // run that has taken longer than ten seconds. A teardown that times out is
  // precisely how the residue this file was rewritten to prevent comes back.
}, 60_000)

describe('lot codes under concurrent insert', () => {
  it('mints distinct codes for root coils inserted in parallel transactions', async () => {
    const codes = await Promise.all(
      Array.from({ length: WORKERS }, () =>
        insertInOwnTransaction(
          `insert into public.lot
             (plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm)
           values ($1, 'coil', $2, 1.000, 100.00, 1.00)
           returning lot_code`,
          [PLANT_ID, receiptId]
        )
      )
    )

    expect(codes).toHaveLength(WORKERS)
    expect(new Set(codes).size).toBe(WORKERS)
    for (const code of codes) {
      expect(code).toMatch(/^COIL-\d{4}-\d{4,}$/)
    }
  })

  it('mints distinct sibling indices for children of one parent in parallel', async () => {
    const codes = await Promise.all(
      Array.from({ length: WORKERS }, () =>
        insertInOwnTransaction(
          `insert into public.lot
             (plant_id, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
           values ($1, 'strip', $2, 1.000, 100.00, 1.00)
           returning lot_code`,
          [PLANT_ID, parentLotId]
        )
      )
    )

    expect(new Set(codes).size).toBe(WORKERS)

    // The sibling index is what races. Sixteen concurrent inserts against one
    // parent must produce 01..16 — no repeats, and no gaps either, because
    // nothing here rolls back.
    const indices = codes.map((code) => Number(code.split('-').pop())).sort((a, b) => a - b)
    expect(indices).toEqual(Array.from({ length: WORKERS }, (_, i) => i + 1))
  })

  it('leaves no duplicate lot_code anywhere in the table', async () => {
    // The unique index is the backstop that turns a minting race into a failed
    // insert rather than two bundles wearing the same tag. If the two tests
    // above ever pass while this one fails, the index is gone.
    const duplicates = await admin.query<{ lot_code: string; n: string }>(
      `select lot_code, count(*)::text as n
       from public.lot group by lot_code having count(*) > 1`
    )
    expect(duplicates.rows).toEqual([])
  })
})
