/**
 * A STAGE READS ITS OWN INPUT LOT — NOT THE RECEIPT, NOT THE PARENT.
 *
 * ---------------------------------------------------------------------------
 * WHAT WENT WRONG, AND WHAT THIS ACTUALLY GUARDS
 * ---------------------------------------------------------------------------
 *
 * Reported: a coil arrives at 2,400 kg, the HR cutter files 2,300 kg out, and
 * the next stage still shows 2,400.
 *
 * The cause was NOT the database. The chain was correct the whole time, and
 * v_lot_current has never joined coil_receipt — SD-01 §2 designed it that way
 * because width changes twice on the route. The cause was in the browser: the
 * wall-tablet screens all live at one route (`/operator/:process`), so moving
 * between stages reconciled the component instead of remounting it and the
 * previous stage's lot stayed in hand.
 *
 * That specific defect is a React state-identity bug and this file cannot
 * reach it — vitest runs in `environment: 'node'` and collects only `.ts`, so
 * there is no DOM and no component to mount. Covering it properly means adding
 * jsdom and a component test, which is a change to the test harness rather than
 * to the code under test.
 *
 * What this file does guard is the CLASS the report was really about, and the
 * class that item 4 (rolling thickness) is about to widen:
 *
 *   1. After a stage runs, the lot waiting at the next machine carries THAT
 *      STAGE'S output figures — weight, width and thickness — and not the
 *      figures the steel arrived at the gate with.
 *
 *   2. The consumed parent is no longer offered anywhere, so a second stage
 *      cannot pick up the coil the first one already used.
 *
 * Test 1 fails against any future change that resolves a stage's input from
 * coil_receipt or from the parent lot: those paths would report 2,400 where the
 * assertion demands 2,300.
 *
 * Requires a database. `pnpm db:start`, or point SUPABASE_DB_URL at another.
 */

import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const DB_URL =
  process.env['SUPABASE_DB_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

const PLANT_ID = '0f5e5f52-0000-4000-8000-000000000001'
/** Everything this file creates carries this, so cleanup is one predicate. */
const HEAT_NO = 'HEAT-STAGE-CHAIN'

/** The gate figures. Deliberately distinct so a wrong read is unambiguous. */
const ARRIVED_KG = 2400
const ARRIVED_WIDTH_MM = 1250
const ARRIVED_THICKNESS_MM = 4

/** What the cutter produces. Narrower and lighter than what arrived. */
const CUT_KG = 2300
const CUT_WIDTH_MM = 1000

let admin: Client
let receiptId: string
let rootLotId: string
let cardId = ''

/**
 * Removes everything this file created, in foreign-key order.
 *
 * Reached through the RECEIPT rather than through `cardId`, so a run that died
 * halfway still cleans up on the next one — a leftover root lot would make the
 * balance assertions fail against data nobody meant to leave behind.
 *
 * Note the child lots are found by `parent_lot_id`, not by `coil_receipt_id`:
 * fn.split_lot does not copy the receipt onto a child, which is the whole point
 * of the width rule this file is testing. Deleting only by receipt left the
 * children, and their job_output rows held the parent.
 */
async function cleanup(): Promise<void> {
  const lots = `select id from public.lot where coil_receipt_id in (
                  select id from public.coil_receipt where heat_no = $1)`
  const allLots = `${lots} union select id from public.lot where parent_lot_id in (${lots})`

  // Collected BEFORE job_input is deleted — job_input is the only thing tying a
  // card to this file's lots, and deleting it first would strand the cards.
  const found = await admin.query<{ job_card_id: string }>(
    `select distinct job_card_id from public.job_input where lot_id in (${allLots})`,
    [HEAT_NO]
  )
  const cardIds = found.rows.map((r) => r.job_card_id)
  if (cardId !== '' && !cardIds.includes(cardId)) cardIds.push(cardId)

  await admin.query(`delete from public.job_output where lot_id in (${allLots})`, [HEAT_NO])
  await admin.query(`delete from public.job_input where lot_id in (${allLots})`, [HEAT_NO])
  if (cardIds.length > 0) {
    await admin.query(`delete from public.job_output where job_card_id = any($1::uuid[])`, [cardIds])
    await admin.query(`delete from public.job_input where job_card_id = any($1::uuid[])`, [cardIds])
    await admin.query(`delete from public.scrap_entry where job_card_id = any($1::uuid[])`, [cardIds])
    await admin.query(`delete from public.job_card where id = any($1::uuid[])`, [cardIds])
  }
  await admin.query(`delete from public.lot where parent_lot_id in (${lots})`, [HEAT_NO])
  await admin.query(
    `delete from public.lot where coil_receipt_id in (
       select id from public.coil_receipt where heat_no = $1)`,
    [HEAT_NO]
  )
  await admin.query(`delete from public.coil_receipt where heat_no = $1`, [HEAT_NO])
  cardId = ''
}

beforeAll(async () => {
  admin = new Client({ connectionString: DB_URL })
  await admin.connect()
  await cleanup()

  const receipt = await admin.query<{ id: string }>(
    `insert into public.coil_receipt
       (plant_id, supplier_id, grade_id, heat_no, declared_kg, actual_kg,
        thickness_mm, width_mm, rust_condition)
     values ($1,
       (select id from public.supplier limit 1),
       (select id from public.steel_grade limit 1),
       $2, $3, $3, $4, $5, 'light')
     returning id`,
    [PLANT_ID, HEAT_NO, ARRIVED_KG, ARRIVED_THICKNESS_MM, ARRIVED_WIDTH_MM]
  )
  receiptId = receipt.rows[0]?.id ?? ''

  const root = await admin.query<{ id: string }>(
    `insert into public.lot
       (plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm,
        status, current_machine_id)
     values ($1, 'coil', $2, $3, $4, $5, 'available',
       (select id from public.machine where process_type = 'hr_cutter' and is_active limit 1))
     returning id`,
    [PLANT_ID, receiptId, ARRIVED_KG, ARRIVED_WIDTH_MM, ARRIVED_THICKNESS_MM]
  )
  rootLotId = root.rows[0]?.id ?? ''
}, 60_000)

afterAll(async () => {
  if (admin !== undefined) {
    await cleanup()
    await admin.end()
  }
})

describe('a stage reads its own input lot', () => {
  it('hands the next machine the previous stage output, not the gate figures', async () => {
    // The card the split is attributed to. fn.split_lot refuses a NULL one, and
    // rightly — a child lot that no card produced is steel that appeared from
    // nowhere. Inserted directly rather than through submit_job_card because
    // that function is SECURITY INVOKER and resolves the worker from auth.uid(),
    // which a raw admin connection does not have.
    const card = await admin.query<{ id: string }>(
      `insert into public.job_card
         (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, status)
       values ($1, 'hr_cutter',
         (select id from public.machine where process_type = 'hr_cutter' and is_active limit 1),
         (select id from public.shift where code = 'A' limit 1),
         (select id from public.worker where is_active limit 1),
         current_date, 'draft')
       returning id`,
      [PLANT_ID]
    )
    cardId = card.rows[0]?.id ?? ''
    expect(cardId).not.toBe('')

    // The side trim, recorded BEFORE the split. fn.split_lot asserts the parent
    // balances against its children plus scrap, so 2,400 in and 2,300 out with
    // nothing else on the card is refused outright — which is the mass balance
    // rule working, and the reason this cannot be faked. Same ordering, and the
    // same derived-only reason code, that submit_job_card uses.
    await admin.query(
      `insert into public.scrap_entry
         (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived, note)
       values ($1, $2,
         (select id from public.scrap_reason where code = 'HRC-TRIM'),
         $3, true, 'Residual at hr_cutter, derived from the weighings')`,
      [PLANT_ID, cardId, ARRIVED_KG - CUT_KG]
    )

    // The cutter runs: narrower and lighter, the trim falling out as the
    // residual. Written through fn.split_lot — the sanctioned mint — so this
    // exercises the same path submit_job_card takes.
    const children = await admin.query<{ id: string }>(
      `select unnest(fn.split_lot($1, $2::jsonb, $3)) as id`,
      [
        rootLotId,
        JSON.stringify([
          { weight_kg: CUT_KG, width_mm: CUT_WIDTH_MM, thickness_mm: ARRIVED_THICKNESS_MM },
        ]),
        cardId,
      ]
    )
    const childId = children.rows[0]?.id
    expect(childId).toBeDefined()

    const next = await admin.query<{
      weight_kg: string
      width_mm: string
      thickness_mm: string
    }>(`select weight_kg, width_mm, thickness_mm from public.lot where id = $1`, [childId])
    const lot = next.rows[0]
    expect(lot).toBeDefined()

    // THE ASSERTION THE REPORT WAS ABOUT. 2,300 — never 2,400.
    expect(Number(lot?.weight_kg)).toBe(CUT_KG)
    expect(Number(lot?.weight_kg)).not.toBe(ARRIVED_KG)

    // The width chain SD-01 §2 calls critical. Reading the receipt would give
    // 1250 here and every downstream strip count would be silently wrong.
    expect(Number(lot?.width_mm)).toBe(CUT_WIDTH_MM)
    expect(Number(lot?.width_mm)).not.toBe(ARRIVED_WIDTH_MM)

    // Thickness travels the same way. Item 4 makes rolling change it; this
    // assertion is what will catch a rolling output that keeps the old value.
    expect(Number(lot?.thickness_mm)).toBe(ARRIVED_THICKNESS_MM)
  }, 60_000)

  it('stops offering the coil the previous stage consumed', async () => {
    const parent = await admin.query<{ status: string }>(
      `select status from public.lot where id = $1`,
      [rootLotId]
    )
    // Consumed by the split above. A lot that is still 'available' would be
    // pickable at a second machine, and the same steel would be counted twice.
    expect(parent.rows[0]?.status).toBe('consumed')

    const offered = await admin.query<{ n: string }>(
      `select count(*)::text as n from public.v_lot_current where lot_id = $1`,
      [rootLotId]
    )
    expect(Number(offered.rows[0]?.n)).toBe(0)
  }, 60_000)
})
