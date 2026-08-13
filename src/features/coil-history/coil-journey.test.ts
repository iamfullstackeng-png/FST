/**
 * Items 7 and 8, against real Postgres.
 *
 * The arithmetic on the coil-history screen is the demo's closing claim — "you
 * received 2,400 kg and shipped 2,050, and here is where the other 350 went" —
 * and it is computed entirely in SQL so that one artefact can be checked. This
 * is that check.
 *
 * IT BUILDS ITS OWN DATABASE. Same helper as the lot-code concurrency suite, for
 * the same reason: a test that walks a coil through six stages writes a receipt,
 * eighteen lots, five job cards and two bundles, and a shared database that
 * accumulated those on every run would show a demo audience a plant full of
 * steel nobody received. The database is dropped whole at the end, so there is
 * nothing to clean up and nothing to forget to clean up.
 *
 * The numbers below are the brief's own worked example, deliberately. If this
 * file ever disagrees with the screen, one of them is wrong and it is worth
 * knowing which.
 */

import { Client } from 'pg'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createOwnedDatabase, type OwnedDatabase } from '@/test/owned-database'

const PLANT_ID = '0f5e5f52-0000-4000-8000-000000000001'

let owned: OwnedDatabase
let db: Client
let coilLotId: string
/** A coil that has been received and nothing else. */
let untouchedCoilId: string

interface JourneyRow {
  seq: number
  stage: string
  reached: boolean
  weight_kg: string | null
  delta_kg: string | null
  cumulative_kg: string | null
  cumulative_pct: string | null
  waiting_kg: string | null
  input_kg: string | null
  output_kg: string | null
  loss_kg: string | null
  scrap_kg: string | null
  cards: number | null
  unapproved_cards: number | null
  lots_out: number | null
  piece_count: number | null
  length_m: string | null
  thickness_in_mm: string | null
  thickness_out_mm: string | null
  heat_no: string | null
  supplier_name: string | null
  lot_code: string | null
}

/**
 * One coil, walked the whole way, at the brief's figures:
 *
 *   received 2,400 -> cutter 2,300 -> pickling 2,254 -> rolling 2,230
 *            -> slitting 2,180 (12 strips) -> mill 2,050 (340 pipes)
 *
 * Cards are left in `draft`. The status gate would run fn.derive_outputs and
 * recompute the very weights this file is asserting on, which would make the
 * test measure the balance engine rather than the journey — and the balance
 * engine has its own suite.
 */
async function seedWalkedCoil(): Promise<void> {
  await db.query(`
    do $$
    declare
      v_plant uuid; v_sup uuid; v_grade uuid; v_shift uuid; v_sku uuid;
      v_rec uuid; v_coil uuid; v_worker uuid; v_card uuid;
      v_prev uuid; v_out uuid; v_m uuid; v_i int;
    begin
      select id into v_plant from public.plant limit 1;

      insert into public.supplier (plant_id, name)
        values (v_plant, 'Amreli Steels') returning id into v_sup;
      insert into public.steel_grade (plant_id, code, name)
        values (v_plant, 'CR-HR', 'Commercial HR') returning id into v_grade;
      insert into public.shift (plant_id, code, name_en, name_ur, start_time, end_time)
        values (v_plant, 'A', 'Day', 'دن', '06:00'::time, '14:00'::time) returning id into v_shift;

      insert into public.machine (plant_id, code, name_en, name_ur, process_type) values
        (v_plant, 'HRC-1', 'HR cutter 1', 'کٹر',   'hr_cutter'),
        (v_plant, 'PKL-1', 'Pickling 1',  'پکلنگ', 'pickling'),
        (v_plant, 'ROL-1', 'Rolling 1',   'رولنگ', 'rolling'),
        (v_plant, 'SLT-1', 'Slitter 1',   'سلٹر',  'slitting'),
        (v_plant, 'MIL-1', 'Pipe mill 1', 'مل',    'pipe_mill');

      insert into auth.users (id) values (gen_random_uuid());
      insert into public.worker (plant_id, code, full_name, role, auth_user_id)
        values (v_plant, 'W-001', 'Fixture Clerk', 'office', (select id from auth.users limit 1))
        returning id into v_worker;

      select id into v_sku from public.pipe_sku where is_current limit 1;

      insert into public.coil_receipt
        (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
         declared_kg, actual_kg, rust_condition)
      values (v_plant, v_sup, v_grade, 'H-88214', 2.000, 1250.00, 2400.000, 2400.000, 'light')
      returning id into v_rec;

      insert into public.lot (plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm)
        values (v_plant, 'coil', v_rec, 2400.000, 1250.00, 2.000) returning id into v_coil;
      v_prev := v_coil;

      -- The four one-in one-out stages.
      for v_i in 1..4 loop
        select id into v_m from public.machine where code =
          (array['HRC-1','PKL-1','ROL-1','SLT-1'])[v_i];

        insert into public.job_card
          (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, status, loss_kg)
        values (v_plant,
          (array['hr_cutter','pickling','rolling','slitting'])[v_i]::process_type,
          v_m, v_shift, v_worker, current_date - (10 - v_i),
          'draft', (array[100.000, 46.000, 24.000, 0.000])[v_i])
        returning id into v_card;

        insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
        values (v_plant, v_card, v_prev, (array[2400.000, 2300.000, 2254.000, 2230.000])[v_i]);

        if v_i < 4 then
          insert into public.lot
            (plant_id, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
          values (v_plant, 'coil', v_prev, (array[2300.000, 2254.000, 2230.000])[v_i], 1240.00,
                  case when v_i = 3 then 1.600 else 2.000 end)
          returning id into v_out;
          insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
          values (v_plant, v_card, v_out, (array[2300.000, 2254.000, 2230.000])[v_i]);
          v_prev := v_out;
        else
          -- Slitting: twelve strips and the side trim.
          insert into public.scrap_entry (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived)
            select v_plant, v_card, sr.id, 50.000, true
            from public.scrap_reason sr where sr.code = 'SLT-TRIM';
          for v_i in 1..12 loop
            insert into public.lot
              (plant_id, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
            values (v_plant, 'strip', v_prev, 181.667, 94.00, 1.600) returning id into v_out;
            insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
            values (v_plant, v_card, v_out, 181.667);
          end loop;
        end if;
      end loop;

      -- The mill: 2,180 kg of strip becomes 340 pipes in two bundles.
      select id into v_m from public.machine where code = 'MIL-1';
      insert into public.job_card
        (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, status, loss_kg)
      values (v_plant, 'pipe_mill', v_m, v_shift, v_worker, current_date - 4, 'draft', 0.000)
      returning id into v_card;

      insert into public.scrap_entry (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived)
        select v_plant, v_card, sr.id, 130.000, true
        from public.scrap_reason sr where sr.code = 'MIL-SCRAP';

      for v_out in select id from public.lot where parent_lot_id = v_prev and lot_type = 'strip' loop
        insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
        values (v_plant, v_card, v_out, 181.667);
      end loop;

      for v_i in 1..2 loop
        insert into public.lot
          (plant_id, lot_type, parent_lot_id, weight_kg, thickness_mm, piece_count, sku_id, location)
        select v_plant, 'bundle', l.id, 1025.000, 1.600, 170, v_sku, 'Yard bay ' || v_i
        from public.lot l where l.parent_lot_id = v_prev and l.lot_type = 'strip' limit 1
        returning id into v_out;
        insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
        values (v_plant, v_card, v_out, 1025.000);
        insert into public.production_output
          (plant_id, job_card_id, sku_id, bundle_lot_id, piece_count, weight_kg)
        values (v_plant, v_card, v_sku, v_out, 170, 1025.000);
      end loop;
    end $$;
  `)
}

beforeAll(async () => {
  owned = await createOwnedDatabase('journey')
  db = new Client({ connectionString: owned.url })
  await db.connect()

  await seedWalkedCoil()

  const walked = await db.query<{ id: string }>(
    `select l.id from public.lot l
     join public.coil_receipt cr on cr.id = l.coil_receipt_id
     where cr.heat_no = 'H-88214'`
  )
  coilLotId = walked.rows[0]?.id ?? ''

  // A second coil that has been received and nothing more, for the
  // "not yet reached" rule.
  const fresh = await db.query<{ id: string }>(
    `with r as (
       insert into public.coil_receipt
         (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
          declared_kg, actual_kg, rust_condition)
       select $1, s.id, g.id, 'H-FRESH', 2.0, 1250, 3000, 3000, 'moderate'
       from public.supplier s, public.steel_grade g limit 1
       returning id
     )
     insert into public.lot (plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm)
     select $1, 'coil', r.id, 3000, 1250, 2.0 from r
     returning id`,
    [PLANT_ID]
  )
  untouchedCoilId = fresh.rows[0]?.id ?? ''
}, 120_000)

afterAll(async () => {
  await db?.end().catch(() => undefined)
  await owned?.drop()
  // Explicit, for the reason spelled out in lot-code-concurrency.test.ts: the
  // default 10s hook timeout is not enough for a DROP DATABASE under full-suite
  // load, and a teardown that times out leaves exactly the debris the owned
  // database exists to make impossible.
}, 60_000)

async function journey(lotId: string): Promise<JourneyRow[]> {
  const result = await db.query<JourneyRow>('select * from public.coil_journey($1)', [lotId])
  return result.rows
}

describe('fn.coil_journey', () => {
  it('reproduces the receipt-to-pipe chain, weight by weight', async () => {
    const rows = await journey(coilLotId)

    expect(rows.map((r) => r.stage)).toEqual([
      'receipt',
      'hr_cutter',
      'pickling',
      'rolling',
      'slitting',
      'pipe_mill',
    ])

    const weights = rows.map((r) => (r.weight_kg === null ? null : Number(r.weight_kg)))
    expect(weights[0]).toBe(2400)
    expect(weights[1]).toBe(2300)
    expect(weights[2]).toBe(2254)
    expect(weights[3]).toBe(2230)
    // Twelve strips at 181.667 is 2,180.004 — the fixture's rounding, not a bug.
    expect(weights[4]).toBeCloseTo(2180, 1)
    expect(weights[5]).toBe(2050)
  })

  it('names the gap at every hop', async () => {
    const rows = await journey(coilLotId)
    const delta = (i: number): number => Number(rows[i]?.delta_kg)

    // The receipt row has nothing to be a gap against.
    expect(rows[0]?.delta_kg).toBeNull()
    expect(delta(1)).toBe(100)
    expect(delta(2)).toBe(46)
    expect(delta(3)).toBe(24)
    expect(delta(4)).toBeCloseTo(50, 1)
    expect(delta(5)).toBeCloseTo(130, 1)
  })

  /**
   * THE REGRESSION THIS FILE EXISTS FOR.
   *
   * The gap at a stage is what that stage CONSUMED minus what it PRODUCED. It is
   * emphatically not the previous stage's output minus this one's, which was the
   * first implementation and which reported an 88.6% loss against a real demo
   * coil that had lost 4.3% — because the coil had been cut in two and only one
   * half had gone on, leaving 2,480 kg standing in the yard exactly where it
   * belonged.
   *
   * A confident, specific, wrong number on the one screen built to prove the
   * system can be trusted. This test is what keeps it from coming back.
   */
  it('does not count steel still standing at an earlier stage as loss', async () => {
    // Cut a second coil from the HR cutter's output, and send it nowhere. It is
    // work in progress: the plant has not lost it.
    await db.query(`
      do $$
      declare v_card uuid; v_parent uuid; v_plant uuid;
      begin
        select id into v_plant from public.plant limit 1;
        select jc.id into v_card from public.job_card jc where jc.process_type = 'hr_cutter' limit 1;
        select ji.lot_id into v_parent from public.job_input ji where ji.job_card_id = v_card;
        insert into public.lot
          (plant_id, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
        values (v_plant, 'coil', v_parent, 500.000, 1240.00, 2.000);
        insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
        select v_plant, v_card, l.id, 500.000
        from public.lot l where l.parent_lot_id = v_parent and l.weight_kg = 500.000;
      end $$;
    `)

    const rows = await journey(coilLotId)
    const cutter = rows[1]
    const pickling = rows[2]

    // The cutter now turns 2,400 kg into 2,800 kg across two coils, which is a
    // fixture, not physics — the point is only what the NEXT stage says.
    expect(Number(cutter?.output_kg)).toBe(2800)

    // Pickling consumed 2,300 and returned 2,254. Its loss is 46 kg, exactly as
    // before: the 500 kg sitting at the cutter is nothing to do with it.
    expect(Number(pickling?.delta_kg)).toBe(46)

    // And the steel that has not moved on is reported, under its own name.
    expect(Number(pickling?.waiting_kg)).toBe(500)

    // Undo, so the assertions in the rest of the file stand on the fixture they
    // were written against.
    await db.query(`
      delete from public.job_output jo
      using public.lot l
      where jo.lot_id = l.id and l.weight_kg = 500.000;
      delete from public.lot where weight_kg = 500.000;
    `)
  })

  it('carries the total loss on the last stage reached', async () => {
    const rows = await journey(coilLotId)
    const mill = rows[5]

    // The headline the owner reads: 350 kg of 2,400, which is 14.6%.
    expect(Number(mill?.cumulative_kg)).toBe(350)
    expect(Number(mill?.cumulative_pct)).toBeCloseTo(14.583, 2)
  })

  it('reports the mill in pipes and metres, at the SKU frozen length', async () => {
    const rows = await journey(coilLotId)
    const mill = rows[5]

    expect(mill?.piece_count).toBe(340)
    // 340 x 6.096 m. Never a hardcoded 6.0, and never today's standard —
    // the SKU's frozen cut_length_m is what these pipes were made at.
    expect(Number(mill?.length_m)).toBeCloseTo(2072.64, 2)
  })

  it('shows the rolling reduction, and no reduction where there was none', async () => {
    const rows = await journey(coilLotId)

    expect(Number(rows[3]?.thickness_in_mm)).toBe(2)
    expect(Number(rows[3]?.thickness_out_mm)).toBe(1.6)
    // The cutter changes width, not thickness. In and out must match, or the
    // screen would draw a reduction nobody made.
    expect(Number(rows[1]?.thickness_in_mm)).toBe(Number(rows[1]?.thickness_out_mm))
  })

  it('counts the strips slitting produced', async () => {
    const rows = await journey(coilLotId)
    expect(rows[4]?.lots_out).toBe(12)
  })

  it('carries the supplier, heat number and coil code on the receipt row', async () => {
    const rows = await journey(coilLotId)

    expect(rows[0]?.heat_no).toBe('H-88214')
    expect(rows[0]?.supplier_name).toBe('Amreli Steels')
    expect(rows[0]?.lot_code).toMatch(/^COIL-\d{4}-\d+$/)
  })

  /**
   * The rule the screen is built around, and the one most likely to rot: a
   * stage the steel has not reached is NOT a stage that produced nothing.
   */
  it('reports unreached stages as null throughout, never as zero', async () => {
    const rows = await journey(untouchedCoilId)

    expect(rows).toHaveLength(6)
    expect(rows[0]?.reached).toBe(true)
    expect(Number(rows[0]?.weight_kg)).toBe(3000)

    for (const row of rows.slice(1)) {
      expect(row.reached).toBe(false)
      expect(row.weight_kg).toBeNull()
      expect(row.delta_kg).toBeNull()
      expect(row.cumulative_kg).toBeNull()
      expect(row.loss_kg).toBeNull()
      expect(row.piece_count).toBeNull()
    }
  })

  it('flags stages whose cards nobody has approved', async () => {
    const rows = await journey(coilLotId)
    // Every card in this fixture is a draft, so every reached stage is
    // provisional and has to say so.
    for (const row of rows.slice(1)) {
      expect(row.unapproved_cards).toBe(1)
    }
  })

  it('returns nothing for a lot that does not exist, rather than a blank journey', async () => {
    const rows = await journey('00000000-0000-4000-8000-000000000000')
    // Zero rows, not six rows of nulls. The screen distinguishes them: six rows
    // is a coil with no history, none is a coil this account cannot see.
    expect(rows).toHaveLength(0)
  })
})

describe('the stock views', () => {
  it('lists every bundle on hand with the coil it came from', async () => {
    const result = await db.query<{
      lot_code: string
      piece_count: number
      total_length_m: string
      heat_no: string | null
      coil_lot_code: string | null
    }>('select * from public.v_stock_on_hand order by lot_code')

    expect(result.rows).toHaveLength(2)
    for (const row of result.rows) {
      expect(row.piece_count).toBe(170)
      expect(Number(row.total_length_m)).toBeCloseTo(1036.32, 2)
      // THE LINK THAT IS THE WHOLE POINT.
      expect(row.heat_no).toBe('H-88214')
      expect(row.coil_lot_code).toMatch(/^COIL-/)
    }
  })

  it('totals stock by SKU without disagreeing with the bundles behind it', async () => {
    const bySku = await db.query<{
      bundles: string
      pieces: string
      weight_kg: string
      total_length_m: string
      source_coils: string
    }>('select * from public.v_stock_by_sku')

    expect(bySku.rows).toHaveLength(1)
    const row = bySku.rows[0]
    expect(Number(row?.bundles)).toBe(2)
    expect(Number(row?.pieces)).toBe(340)
    expect(Number(row?.weight_kg)).toBe(2050)
    expect(Number(row?.total_length_m)).toBeCloseTo(2072.64, 2)
    expect(Number(row?.source_coils)).toBe(1)
  })

  it('reports what the mill finished as stock in', async () => {
    const movement = await db.query<{ in_pieces: string; in_weight_kg: string }>(
      'select * from public.v_stock_movement'
    )

    expect(movement.rows).toHaveLength(1)
    expect(Number(movement.rows[0]?.in_pieces)).toBe(340)
    expect(Number(movement.rows[0]?.in_weight_kg)).toBe(2050)
  })

  /**
   * A bundle that leaves stock leaves the on-hand view and appears on the out
   * side. Both halves are asserted: a movement report that counts a departure
   * while still holding it in stock is worse than one that does neither.
   */
  it('moves a departed bundle from on-hand to the out column', async () => {
    await db.query(
      `update public.lot set status = 'consumed'
       where lot_type = 'bundle' and status = 'available'
         and id = (select id from public.lot where lot_type = 'bundle' limit 1)`
    )

    const onHand = await db.query('select * from public.v_stock_on_hand')
    expect(onHand.rows).toHaveLength(1)

    const out = await db.query<{ out_pieces: string }>(
      `select sum(out_pieces)::text as out_pieces from public.v_stock_movement`
    )
    expect(Number(out.rows[0]?.out_pieces)).toBe(170)
  })
})

describe('the standards', () => {
  it('drives the pipe length every calculation reads, rather than a constant', async () => {
    const before = await db.query<{ v: string }>('select fn.standard_pipe_length_m()::text as v')
    expect(Number(before.rows[0]?.v)).toBe(6.096)

    await db.query('update public.production_standard set pipe_length_m = 5.500')
    const after = await db.query<{ v: string }>('select fn.standard_pipe_length_m()::text as v')
    expect(Number(after.rows[0]?.v)).toBe(5.5)

    // A NEW SKU takes the standard and freezes it. An existing one does not
    // move: SD-01 §4 exists so that correcting a setting cannot restate what a
    // card was produced against.
    const created = await db.query<{ cut_length_m: string }>(
      `insert into public.pipe_sku
         (plant_id, code, shape, side_a_mm, side_b_mm, wall_mm, gauge_code, strip_width_mm, kg_per_m)
       select id, 'STANDARD-PROBE', 'square', 30, 30, 1.5, '16', 120, 1.2 from public.plant
       returning cut_length_m::text`
    )
    expect(Number(created.rows[0]?.cut_length_m)).toBe(5.5)

    const untouched = await db.query<{ n: string }>(
      `select count(*)::text as n from public.pipe_sku
       where is_placeholder and cut_length_m <> 6.096`
    )
    expect(Number(untouched.rows[0]?.n)).toBe(0)

    await db.query('update public.production_standard set pipe_length_m = 6.096')
  })

  it('lets the density move without moving the §5 constant calc.* depends on', async () => {
    await db.query('update public.production_standard set steel_density = 8.000')

    const both = await db.query<{ standards: string; constant: string }>(
      `select fn.coil_length_m(1000, 2.0, 1250)::text as standards,
              calc.coil_length(1000, 2.0, 1250)::text as constant`
    )
    // The standards-aware length follows the edit; the calc.* one does not,
    // because every function in that schema must stay IMMUTABLE for use in
    // generated columns and CHECK constraints. 0003_calc asserts it.
    expect(Number(both.rows[0]?.standards)).toBeCloseTo(50, 3)
    expect(Number(both.rows[0]?.constant)).toBeCloseTo(50.955, 3)

    await db.query('update public.production_standard set steel_density = 7.850')
  })

  it('derives shift hours across midnight without going negative', async () => {
    await db.query(
      `insert into public.shift (plant_id, code, name_en, name_ur, start_time, end_time)
       values ($1, 'C', 'Night', 'رات', '22:00'::time, '06:00'::time)`,
      [PLANT_ID]
    )

    const rows = await db.query<{ code: string; hours: string; crosses_midnight: boolean }>(
      'select code, hours::text, crosses_midnight from public.v_shift_hours order by code'
    )

    const night = rows.rows.find((r) => r.code === 'C')
    expect(night?.crosses_midnight).toBe(true)
    // Not -16.00, which is what `end_time + interval '24 hours'` produces:
    // adding a day to a `time` wraps it modulo 24 hours instead of overflowing.
    expect(Number(night?.hours)).toBe(8)
    expect(Number(rows.rows.find((r) => r.code === 'A')?.hours)).toBe(8)
  })
})
