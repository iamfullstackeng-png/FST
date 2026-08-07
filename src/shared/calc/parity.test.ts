/**
 * The drift suite.
 *
 * SYSTEM_DESIGN §3 puts the formulas in Postgres and allows the client to
 * duplicate them for UX. The failure mode that creates is silent: someone fixes
 * a coefficient in one place, both keep returning plausible numbers, and the
 * operator's live readout stops agreeing with what the database stores.
 *
 * Every assertion here runs BOTH implementations and compares them. It is an
 * integration test against local Postgres by design — DP-01 M02: "mocking the
 * database here would defeat the entire purpose."
 *
 * Requires the local stack: `pnpm db:start`.
 */

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { calc, CalcInputError } from './index'
import { connectCalcClient, type PgCalcClient } from './pg-client'
import type { PipeShape } from './types'

/**
 * "Exact to 6 decimal places." Compared as an absolute difference rather than
 * by rounding both sides, because rounding is brittle on a knife edge — two
 * values 1e-15 apart can round to different 6dp results.
 */
const TOLERANCE = 1e-6

let pg: PgCalcClient

beforeAll(async () => {
  pg = await connectCalcClient()
})

afterAll(async () => {
  await pg?.end()
})

/** Parses Postgres's text result, preserving full precision up to a double. */
function num(text: string | null): number | null {
  return text === null ? null : Number(text)
}

/**
 * Narrows a formula result to a number, failing loudly if it is null.
 *
 * Used instead of `!` so an unexpected null reports which formula produced it
 * rather than surfacing later as a confusing NaN.
 */
function unwrap(value: number | null, label: string): number {
  if (value === null) {
    throw new Error(`${label} returned null where a number was expected`)
  }
  return value
}

async function pgScalar(sql: string, params: readonly unknown[]): Promise<number | null> {
  return num(await pg.scalar(sql, params))
}

function expectParity(label: string, ts: number | null, pgValue: number | null): void {
  if (ts === null || pgValue === null) {
    expect(ts, `${label}: null-ness must match`).toBe(pgValue)
    return
  }
  const delta = Math.abs(ts - pgValue)
  expect(
    delta,
    `${label}: TS ${ts} vs PG ${pgValue} — differ by ${delta}, which exceeds ${TOLERANCE}`
  ).toBeLessThanOrEqual(TOLERANCE)
}

// ---------------------------------------------------------------------------
// Per-function parity helpers
// ---------------------------------------------------------------------------

async function parityCoilLength(kg: number, t: number, w: number): Promise<void> {
  const ts = calc.coilLength(kg, t, w)
  const db = await pgScalar('select calc.coil_length($1::numeric, $2::numeric, $3::numeric)', [
    kg,
    t,
    w,
  ])
  expectParity(`coil_length(${kg}, ${t}, ${w})`, ts, db)
}

async function parityWidthSplit(kg: number, oldW: number, newW: number): Promise<void> {
  const ts = calc.widthSplit(kg, oldW, newW)
  const db = await pgScalar('select calc.width_split($1::numeric, $2::numeric, $3::numeric)', [
    kg,
    oldW,
    newW,
  ])
  expectParity(`width_split(${kg}, ${oldW}, ${newW})`, ts, db)
}

async function parityStripWidth(
  shape: PipeShape,
  od: number | null,
  a: number | null,
  b: number | null,
  wall: number
): Promise<void> {
  const ts = calc.stripWidth(shape, od, a, b, wall)
  const db = await pgScalar(
    'select calc.strip_width($1::pipe_shape, $2::numeric, $3::numeric, $4::numeric, $5::numeric)',
    [shape, od, a, b, wall]
  )
  expectParity(`strip_width(${shape}, ${od}, ${a}, ${b}, ${wall})`, ts, db)
}

async function parityKgPerM(
  shape: PipeShape,
  od: number | null,
  a: number | null,
  b: number | null,
  wall: number
): Promise<void> {
  const ts = calc.kgPerM(shape, od, a, b, wall)
  const db = await pgScalar(
    'select calc.kg_per_m($1::pipe_shape, $2::numeric, $3::numeric, $4::numeric, $5::numeric)',
    [shape, od, a, b, wall]
  )
  expectParity(`kg_per_m(${shape}, ${od}, ${a}, ${b}, ${wall})`, ts, db)
}

async function parityStripsPerCoil(w: number, strip: number, trim: number): Promise<void> {
  const ts = calc.stripsPerCoil(w, strip, trim)
  const db = await pgScalar('select calc.strips_per_coil($1::numeric, $2::numeric, $3::numeric)', [
    w,
    strip,
    trim,
  ])
  // An integer count must match exactly — there is no tolerance on "how many".
  expect(ts, `strips_per_coil(${w}, ${strip}, ${trim})`).toBe(db)
}

async function parityMillOutput(pieces: number, len: number, kgm: number): Promise<void> {
  const ts = calc.millOutput(pieces, len, kgm)
  const db = await pgScalar('select calc.mill_output($1::integer, $2::numeric, $3::numeric)', [
    pieces,
    len,
    kgm,
  ])
  expectParity(`mill_output(${pieces}, ${len}, ${kgm})`, ts, db)
}

// ---------------------------------------------------------------------------
// a) The anchor chain
// ---------------------------------------------------------------------------

describe('a) anchor chain — SYSTEM_DESIGN §5', () => {
  it('reproduces the four anchor values in TypeScript', () => {
    expect(calc.coilLength(5000, 2.0, 1250)).toBeCloseTo(254.78, 2)
    expect(calc.stripWidth('round', 50.8, null, null, 2.0)).toBeCloseTo(153.31, 2)
    expect(calc.stripsPerCoil(1250, 153.31, 10)).toBe(8)
    expect(calc.kgPerM('round', 50.8, null, null, 2.0)).toBeCloseTo(2.4068, 4)
  })

  it('THE ANCHOR: 5000 kg coil, 1250 x 2.0 mm -> 316 pipes', () => {
    const afterPickling = 4900

    // `unwrap` rather than `!`: a null here means a formula silently stopped
    // computing, which is exactly the failure this suite is meant to surface.
    const stripW = unwrap(calc.stripWidth('round', 50.8, null, null, 2.0), 'stripWidth')
    const kgm = unwrap(calc.kgPerM('round', 50.8, null, null, 2.0), 'kgPerM')

    const strips = unwrap(calc.stripsPerCoil(1250, stripW, 10), 'stripsPerCoil')
    expect(strips).toBe(8)

    const usedMm = strips * stripW
    expect(usedMm).toBeCloseTo(1226.5, 1)

    const stripKg = unwrap(calc.widthSplit(afterPickling, 1250, usedMm), 'widthSplit')
    expect(stripKg).toBeCloseTo(4807.6, 0)

    const sideTrim = afterPickling - stripKg
    expect(sideTrim).toBeCloseTo(92.4, 0)

    const millKg = stripKg * 0.95
    expect(millKg).toBeCloseTo(4567.2, 0)

    const metres = millKg / kgm
    expect(metres).toBeCloseTo(1897.6, 0)

    // The number. Not marginal — the chain lands on 316.29.
    expect(Math.floor(metres / 6)).toBe(316)
  })

  it('agrees with Postgres at every step of the chain', async () => {
    await parityCoilLength(5000, 2.0, 1250)
    await parityStripWidth('round', 50.8, null, null, 2.0)
    await parityKgPerM('round', 50.8, null, null, 2.0)
    await parityStripsPerCoil(1250, 153.31, 10)
    await parityWidthSplit(4900, 1250, 1226.477715961455)
    await parityMillOutput(316, 6.0, 2.4068)
  })
})

// ---------------------------------------------------------------------------
// b) Boundary cases
// ---------------------------------------------------------------------------
//
// DP-01 M02: "Random inputs rarely land on the cases that actually break. The
// boundary list is the part that earns its keep."

describe('b) boundary cases', () => {
  it('wall just inside od/2', async () => {
    // od 50.8 -> radius 25.4. A wall of 25.39 is legal by a hair.
    await parityStripWidth('round', 50.8, null, null, 25.39)
    await parityKgPerM('round', 50.8, null, null, 25.39)
  })

  it('wall exactly at od/2 throws on both sides', async () => {
    expect(() => calc.stripWidth('round', 50.8, null, null, 25.4)).toThrow(CalcInputError)
    const code = await pg.expectError(
      'select calc.strip_width($1::pipe_shape, $2::numeric, null, null, $3::numeric)',
      ['round', 50.8, 25.4]
    )
    expect(code).toBe('22023')
  })

  it('wall beyond od/2 throws on both sides', async () => {
    expect(() => calc.kgPerM('round', 50.8, null, null, 30)).toThrow(CalcInputError)
    const code = await pg.expectError(
      'select calc.kg_per_m($1::pipe_shape, $2::numeric, null, null, $3::numeric)',
      ['round', 50.8, 30]
    )
    expect(code).toBe('22023')
  })

  it('a coil yielding exactly 1 strip', async () => {
    // 1250 - 10 = 1240 usable; a 1240 mm strip fits exactly once.
    await parityStripsPerCoil(1250, 1240, 10)
    expect(calc.stripsPerCoil(1250, 1240, 10)).toBe(1)
  })

  it('strip width dividing coil width exactly, zero remainder', async () => {
    // 1240 / 155 = 8 exactly. The floor must not fall to 7 on float noise.
    await parityStripsPerCoil(1250, 155, 10)
    expect(calc.stripsPerCoil(1250, 155, 10)).toBe(8)

    // A ratio that is exact in decimal but not in binary: 1240 / 15.5 = 80.
    await parityStripsPerCoil(1250, 15.5, 10)
    expect(calc.stripsPerCoil(1250, 15.5, 10)).toBe(80)

    // 1200 / 7.5 = 160 exactly.
    await parityStripsPerCoil(1210, 7.5, 10)
    expect(calc.stripsPerCoil(1210, 7.5, 10)).toBe(160)
  })

  it('strip 1mm wider than the coil throws on both sides', async () => {
    expect(() => calc.stripsPerCoil(1250, 1251, 10)).toThrow(CalcInputError)
    const code = await pg.expectError(
      'select calc.strips_per_coil($1::numeric, $2::numeric, $3::numeric)',
      [1250, 1251, 10]
    )
    expect(code).toBe('22023')
  })

  it('piece count 0 is valid and returns 0', async () => {
    await parityMillOutput(0, 6.0, 2.4068)
    expect(calc.millOutput(0, 6.0, 2.4068)).toBe(0)
  })

  it('very thin wall against a large OD', async () => {
    await parityStripWidth('round', 150, null, null, 0.6)
    await parityKgPerM('round', 150, null, null, 0.6)
  })

  it('square tube where side_a = side_b', async () => {
    await parityStripWidth('square', null, 25, 25, 1.6)
    await parityKgPerM('square', null, 25, 25, 1.6)
  })

  it('rectangle where side_a != side_b', async () => {
    await parityStripWidth('rectangular', null, 50, 25, 1.8)
    await parityKgPerM('rectangular', null, 50, 25, 1.8)
  })

  it('width_split identity — new width equals old width, no loss', async () => {
    await parityWidthSplit(4900, 1250, 1250)
    expect(calc.widthSplit(4900, 1250, 1250)).toBeCloseTo(4900, 9)
  })

  it('width_split rejects widening on both sides', async () => {
    expect(() => calc.widthSplit(4900, 1250, 1250.01)).toThrow(CalcInputError)
    const code = await pg.expectError(
      'select calc.width_split($1::numeric, $2::numeric, $3::numeric)',
      [4900, 1250, 1250.01]
    )
    expect(code).toBe('22023')
  })

  it('null propagates identically in both implementations', async () => {
    expect(calc.coilLength(null, 2.0, 1250)).toBeNull()
    expect(await pg.scalar('select calc.coil_length(null, 2.0, 1250)')).toBeNull()

    expect(calc.stripWidth('round', null, null, null, 2.0)).toBeNull()
    expect(
      await pg.scalar("select calc.strip_width('round'::pipe_shape, null, null, null, 2.0)")
    ).toBeNull()

    // A box shape with a missing side must be null, not silently zero.
    expect(calc.kgPerM('rectangular', null, 50, null, 1.8)).toBeNull()
    expect(
      await pg.scalar("select calc.kg_per_m('rectangular'::pipe_shape, null, 50, null, 1.8)")
    ).toBeNull()
  })
})

// ---------------------------------------------------------------------------
// c) 200 randomised inputs per function
// ---------------------------------------------------------------------------

/**
 * mulberry32 — a small seeded PRNG.
 *
 * Seeded so a failure reproduces exactly. `Math.random()` would make a drift
 * report impossible to act on.
 */
function makeRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SEED = 20260807
const ITERATIONS = 200

/** Realistic ranges from DP-01 M02, rounded to the schema's stored scale. */
function makeRanges(rng: () => number) {
  const between = (lo: number, hi: number, dp: number): number => {
    const raw = lo + rng() * (hi - lo)
    const f = 10 ** dp
    return Math.round(raw * f) / f
  }
  return {
    thickness: () => between(0.8, 6.0, 2),
    width: () => between(600, 1500, 2),
    weight: () => between(1000, 15000, 3),
    od: () => between(12, 150, 2),
    wall: () => between(0.6, 6.0, 2),
    side: () => between(15, 150, 2),
    pieces: () => Math.floor(between(0, 5000, 0)),
    cutLength: () => between(3, 12, 3),
  }
}

describe(`c) ${ITERATIONS} randomised inputs per function (seed ${SEED})`, () => {
  it('coil_length', async () => {
    const rng = makeRng(SEED)
    const r = makeRanges(rng)
    for (let i = 0; i < ITERATIONS; i++) {
      await parityCoilLength(r.weight(), r.thickness(), r.width())
    }
  })

  it('width_split', async () => {
    const rng = makeRng(SEED + 1)
    const r = makeRanges(rng)
    for (let i = 0; i < ITERATIONS; i++) {
      const oldW = r.width()
      // Keep new <= old; the widening guard is covered by its own boundary test.
      const newW = Math.round(oldW * (0.05 + rng() * 0.95) * 100) / 100
      await parityWidthSplit(r.weight(), oldW, Math.max(newW, 0.01))
    }
  })

  it('strip_width', async () => {
    const rng = makeRng(SEED + 2)
    const r = makeRanges(rng)
    let done = 0
    while (done < ITERATIONS) {
      const roundShape = rng() < 0.5
      if (roundShape) {
        const od = r.od()
        const wall = r.wall()
        if (wall >= od / 2) continue // covered by the boundary tests
        await parityStripWidth('round', od, null, null, wall)
      } else {
        const a = r.side()
        const b = rng() < 0.5 ? a : r.side()
        const wall = r.wall()
        if (wall >= Math.min(a, b) / 2) continue
        await parityStripWidth(a === b ? 'square' : 'rectangular', null, a, b, wall)
      }
      done++
    }
  })

  it('strips_per_coil', async () => {
    const rng = makeRng(SEED + 3)
    const r = makeRanges(rng)
    let done = 0
    while (done < ITERATIONS) {
      const width = r.width()
      const strip = Math.round((5 + rng() * (width - 5)) * 100) / 100
      const trim = Math.round(rng() * 40 * 100) / 100
      if (strip > width || trim >= width) continue
      await parityStripsPerCoil(width, strip, trim)
      done++
    }
  })

  it('kg_per_m', async () => {
    const rng = makeRng(SEED + 4)
    const r = makeRanges(rng)
    let done = 0
    while (done < ITERATIONS) {
      const roundShape = rng() < 0.5
      if (roundShape) {
        const od = r.od()
        const wall = r.wall()
        if (wall >= od / 2) continue
        await parityKgPerM('round', od, null, null, wall)
      } else {
        const a = r.side()
        const b = rng() < 0.5 ? a : r.side()
        const wall = r.wall()
        if (wall >= Math.min(a, b) / 2) continue
        await parityKgPerM(a === b ? 'square' : 'rectangular', null, a, b, wall)
      }
      done++
    }
  })

  it('mill_output', async () => {
    const rng = makeRng(SEED + 5)
    const r = makeRanges(rng)
    for (let i = 0; i < ITERATIONS; i++) {
      const kgm = Math.round((0.1 + rng() * 20) * 10000) / 10000
      await parityMillOutput(r.pieces(), r.cutLength(), kgm)
    }
  })
})
