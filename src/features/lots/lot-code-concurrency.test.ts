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
 * Requires the local stack: `pnpm db:start`. Point SUPABASE_DB_URL elsewhere to
 * run it against a different database.
 */

import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const DB_URL =
  process.env['SUPABASE_DB_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

/** How many transactions pile onto the same insert at once. */
const WORKERS = 16

const PLANT_ID = '0f5e5f52-0000-4000-8000-000000000001'
/** Everything this file creates carries this prefix, so cleanup is one predicate. */
const HEAT_NO = 'HEAT-M08-CONCURRENCY'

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
  const client = new Client({ connectionString: DB_URL })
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
  admin = new Client({ connectionString: DB_URL })
  await admin.connect()

  // Committed up front so every worker's own transaction can see it. A fixture
  // created inside one worker's transaction would be invisible to the other
  // fifteen, and the test would be measuring nothing.
  const receipt = await admin.query<{ id: string }>(
    `insert into public.coil_receipt
       (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
        declared_kg, actual_kg, rust_condition)
     select $1,
            (select id from public.supplier    where name = 'Amreli Steels'),
            (select id from public.steel_grade where code = 'CR-HR'),
            $2, 2.00, 1250.00, 100000.000, 100000.000, 'light'
     returning id`,
    [PLANT_ID, HEAT_NO]
  )
  receiptId = receipt.rows[0]!.id

  const parent = await admin.query<{ id: string }>(
    `insert into public.lot
       (plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm)
     values ($1, 'coil', $2, 90000.000, 1250.00, 2.00)
     returning id`,
    [PLANT_ID, receiptId]
  )
  parentLotId = parent.rows[0]!.id
})

afterAll(async () => {
  // Children first: lot.parent_lot_id is ON DELETE RESTRICT, as every foreign
  // key in this schema is.
  await admin?.query(
    `delete from public.lot where coil_receipt_id = $1 or parent_lot_id in
       (select id from public.lot where coil_receipt_id = $1)`,
    [receiptId]
  )
  await admin?.query(`delete from public.lot where coil_receipt_id = $1`, [receiptId])
  await admin?.query(`delete from public.coil_receipt where id = $1`, [receiptId])
  await admin?.end()
})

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
