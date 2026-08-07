/**
 * M06 acceptance item 5 — "Live preview matches Postgres exactly after save."
 *
 * The preview is the calc.* TypeScript mirror; what gets stored is recomputed
 * by Postgres inside fn.version_pipe_sku. If those disagree, the screen where a
 * data-entry error is supposed to become visible would itself be showing the
 * wrong number — the operator sees 0.68 kg/m, the database saves 1.16, and
 * nothing reports it.
 *
 * Integration test against local Postgres by design, same as parity.test.ts.
 * Requires `pnpm db:start`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { calc } from '@/shared/calc'
import { connectCalcClient, type PgCalcClient } from '@/shared/calc/pg-client'

let pg: PgCalcClient

beforeAll(async () => {
  pg = await connectCalcClient()
})
afterAll(async () => {
  await pg?.end()
})

interface StoredSku {
  code: string
  shape: 'round' | 'square' | 'rectangular'
  od_mm: string | null
  side_a_mm: string | null
  side_b_mm: string | null
  wall_mm: string
  cut_length_m: string
  strip_width_mm: string
  kg_per_m: string
}

const n = (v: string | null): number | null => (v === null ? null : Number(v))

describe('M06 item 5 — live preview vs stored Postgres values', () => {
  it('every one of the 136 seeded SKUs matches what the preview would show', async () => {
    const raw = await pg.scalar(
      `select coalesce(json_agg(row_to_json(t))::text, '[]') from (
         select code, shape::text, od_mm, side_a_mm, side_b_mm, wall_mm,
                cut_length_m, strip_width_mm, kg_per_m
         from public.pipe_sku where is_current order by code
       ) t`
    )
    const skus = JSON.parse(raw ?? '[]') as StoredSku[]

    // Guard: an assertion over an empty set reports success for having nothing
    // to check. This is the exact trap the M06 placeholder purge exposed.
    expect(skus.length, 'there are SKUs to compare').toBeGreaterThan(0)
    expect(skus).toHaveLength(136)

    for (const s of skus) {
      const stripTs = calc.stripWidth(
        s.shape,
        n(s.od_mm),
        n(s.side_a_mm),
        n(s.side_b_mm),
        Number(s.wall_mm)
      )
      const kgmTs = calc.kgPerM(
        s.shape,
        n(s.od_mm),
        n(s.side_a_mm),
        n(s.side_b_mm),
        Number(s.wall_mm)
      )

      // Narrowed by a guard rather than `!`: a null here means a formula
      // silently stopped computing, and the SKU code says which one.
      if (stripTs === null || kgmTs === null) {
        throw new Error(`${s.code}: calc.* returned null for a fully specified SKU`)
      }

      // The stored columns are numeric(10,2) and numeric(12,4), so the preview
      // is compared at the precision the database actually keeps -- not to
      // full float, which would fail on rounding rather than on drift.
      expect(Number(stripTs.toFixed(2)), `${s.code} strip width`).toBe(Number(s.strip_width_mm))
      expect(Number(kgmTs.toFixed(4)), `${s.code} kg/m`).toBe(Number(s.kg_per_m))
    }
  })

  it('per-piece weight uses 6.096 m, not 6.0', async () => {
    const wrong = await pg.scalar(
      `select count(*)::text from public.pipe_sku where is_current and cut_length_m <> 6.096`
    )
    expect(Number(wrong)).toBe(0)

    const row = await pg.scalar(
      `select kg_per_m::text from public.pipe_sku where code = 'SQ-25x25-20G' and is_current`
    )
    const kgm = Number(row)
    // What the preview's third figure shows.
    expect(Number((kgm * 6.096).toFixed(3))).toBeCloseTo(4.145, 3)
  })
})
