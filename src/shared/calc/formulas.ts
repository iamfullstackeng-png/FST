/**
 * SYSTEM_DESIGN §5 formulas, mirrored in TypeScript.
 *
 * ─────────────────────────────────────────────────────────────────────────
 * POSTGRES IS AUTHORITATIVE. This file exists for one reason: so the operator
 * sees a derived figure update as they type, before anything is submitted.
 * SYSTEM_DESIGN §8 calls that "the single most valuable interaction in the
 * system". Nothing here decides whether data is valid — `calc.*` in Postgres
 * does, and it runs again on the server for every write.
 *
 * If this file and `supabase/migrations/0014_calc_functions.sql` ever disagree,
 * the SQL is right and this is the bug. `parity.test.ts` runs both against the
 * live database and fails the build if they drift.
 * ─────────────────────────────────────────────────────────────────────────
 */

import type { PipeShape } from './types'

/**
 * Steel density in g/cm³. SYSTEM_DESIGN §5.
 *
 * Mirrors `calc.steel_density()`. Single home for the constant so that
 * `steel_grade.density_override` has one place to land later.
 */
export function steelDensity(): number {
  return 7.85
}

/** Thrown when input is physically impossible. Mirrors a Postgres 22023. */
export class CalcInputError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'CalcInputError'
  }
}

/**
 * `NULL in → NULL out`, matching the SQL. Deliberately not a zero-coalesce:
 * a missing width must not silently become a valid calculation.
 *
 * A type guard rather than a variadic predicate, so `if (isNullish(a) ||
 * isNullish(b)) return null` narrows every argument to `number` afterwards.
 * The formulas below then need no casts at all — the compiler knows.
 */
function isNullish(value: number | null | undefined): value is null | undefined {
  return value === null || value === undefined
}

/**
 * Coil length in metres from weight and section.
 *
 * SYSTEM_DESIGN §5: `length_m = kg * 1000 / (7.85 * thickness_mm * width_mm)`
 *
 * Mirrors `calc.coil_length()`. Postgres is authoritative; this drives the live
 * readout on the GRN screen (M07) as the operator types.
 */
export function coilLength(
  kg: number | null,
  thicknessMm: number | null,
  widthMm: number | null
): number | null {
  if (isNullish(kg) || isNullish(thicknessMm) || isNullish(widthMm)) return null
  const w = kg
  const t = thicknessMm
  const wd = widthMm

  if (t <= 0) throw new CalcInputError(`calc.coil_length: thickness must be positive, got ${t} mm`)
  if (wd <= 0) throw new CalcInputError(`calc.coil_length: width must be positive, got ${wd} mm`)
  if (w < 0) throw new CalcInputError(`calc.coil_length: weight cannot be negative, got ${w} kg`)

  return (w * 1000) / (steelDensity() * t * wd)
}

/**
 * Weight of a narrower coil cut from a wider one.
 *
 * SYSTEM_DESIGN §5: `output_kg = input_kg * new_width / old_width`
 *
 * ONE function for BOTH the HR cutter and slitting — §2 treats them as the same
 * operation at different target widths. Exact, not an approximation: thickness
 * and length are uniform across the coil, so mass distributes precisely by
 * width ratio.
 *
 * Mirrors `calc.width_split()`. Postgres is authoritative.
 */
export function widthSplit(
  inputKg: number | null,
  oldWidthMm: number | null,
  newWidthMm: number | null
): number | null {
  if (isNullish(inputKg) || isNullish(oldWidthMm) || isNullish(newWidthMm)) return null
  const kg = inputKg
  const oldW = oldWidthMm
  const newW = newWidthMm

  if (oldW <= 0)
    throw new CalcInputError(`calc.width_split: old width must be positive, got ${oldW} mm`)
  if (newW <= 0)
    throw new CalcInputError(`calc.width_split: new width must be positive, got ${newW} mm`)
  if (newW > oldW)
    throw new CalcInputError(
      `calc.width_split: cannot widen a coil -- new width ${newW} mm exceeds old width ${oldW} mm`
    )
  if (kg < 0)
    throw new CalcInputError(`calc.width_split: input weight cannot be negative, got ${kg} kg`)

  return (kg * newW) / oldW
}

/**
 * Flat strip width needed to form one pipe, in mm.
 *
 * SYSTEM_DESIGN §5:
 * - round → `pi * (od - wall)`
 * - square / rectangle → `2 * (a + b) - 4.3 * wall`
 *
 * Mirrors `calc.strip_width()`. Postgres is authoritative; this powers the live
 * derived preview on the SKU form (M06).
 */
export function stripWidth(
  shape: PipeShape | null,
  odMm: number | null,
  sideAMm: number | null,
  sideBMm: number | null,
  wallMm: number | null
): number | null {
  if (shape === null || shape === undefined || isNullish(wallMm)) return null
  const wall = wallMm

  if (wall <= 0) throw new CalcInputError(`calc.strip_width: wall must be positive, got ${wall} mm`)

  if (shape === 'round') {
    if (isNullish(odMm)) return null
    const od = odMm
    if (od <= 0)
      throw new CalcInputError(`calc.strip_width: outside diameter must be positive, got ${od} mm`)
    if (wall >= od / 2)
      throw new CalcInputError(
        `calc.strip_width: wall ${wall} mm cannot reach or exceed the radius (${od / 2} mm)`
      )
    return Math.PI * (od - wall)
  }

  if (isNullish(sideAMm) || isNullish(sideBMm)) return null
  const a = sideAMm
  const b = sideBMm
  if (a <= 0 || b <= 0)
    throw new CalcInputError(`calc.strip_width: sides must be positive, got ${a} x ${b} mm`)
  if (wall >= Math.min(a, b) / 2)
    throw new CalcInputError(
      `calc.strip_width: wall ${wall} mm cannot reach or exceed half the shortest side (${
        Math.min(a, b) / 2
      } mm)`
    )

  return 2 * (a + b) - 4.3 * wall
}

/**
 * How many strips fit across a coil.
 *
 * SYSTEM_DESIGN §5: `floor((width - edge_trim) / strip_width)`
 *
 * floor, never round — a partial strip is not a strip; the remainder is side
 * trim. Mirrors `calc.strips_per_coil()`. Postgres is authoritative.
 *
 * Computed in hundredths of a millimetre. Every dimension is `numeric(10,2)`,
 * so scaling to integers reproduces Postgres's exact decimal arithmetic; a
 * plain float division can land on 7.999999999999999 where Postgres returns 8.
 */
export function stripsPerCoil(
  widthMm: number | null,
  stripWidthMm: number | null,
  edgeTrimMm: number | null
): number | null {
  if (isNullish(widthMm) || isNullish(stripWidthMm) || isNullish(edgeTrimMm)) return null
  const width = widthMm
  const strip = stripWidthMm
  const trim = edgeTrimMm

  if (width <= 0)
    throw new CalcInputError(`calc.strips_per_coil: coil width must be positive, got ${width} mm`)
  if (strip <= 0)
    throw new CalcInputError(`calc.strips_per_coil: strip width must be positive, got ${strip} mm`)
  if (trim < 0)
    throw new CalcInputError(`calc.strips_per_coil: edge trim cannot be negative, got ${trim} mm`)
  if (strip > width)
    throw new CalcInputError(
      `calc.strips_per_coil: strip width ${strip} mm is wider than the coil (${width} mm)`
    )
  if (trim >= width)
    throw new CalcInputError(
      `calc.strips_per_coil: edge trim ${trim} mm consumes the whole coil width (${width} mm)`
    )

  const scaledUsable = Math.round(width * 100) - Math.round(trim * 100)
  const scaledStrip = Math.round(strip * 100)
  return Math.floor(scaledUsable / scaledStrip)
}

/**
 * Finished pipe mass per metre, kg/m.
 *
 * SYSTEM_DESIGN §5:
 * - round → `(od - wall) * wall * 0.02466`
 * - square / rectangle → `0.0157 * wall * (a + b - 2.86 * wall)`
 *
 * Mirrors `calc.kg_per_m()`. Postgres is authoritative.
 */
export function kgPerM(
  shape: PipeShape | null,
  odMm: number | null,
  sideAMm: number | null,
  sideBMm: number | null,
  wallMm: number | null
): number | null {
  if (shape === null || shape === undefined || isNullish(wallMm)) return null
  const wall = wallMm

  if (wall <= 0) throw new CalcInputError(`calc.kg_per_m: wall must be positive, got ${wall} mm`)

  if (shape === 'round') {
    if (isNullish(odMm)) return null
    const od = odMm
    if (od <= 0)
      throw new CalcInputError(`calc.kg_per_m: outside diameter must be positive, got ${od} mm`)
    if (wall >= od / 2)
      throw new CalcInputError(
        `calc.kg_per_m: wall ${wall} mm cannot reach or exceed the radius (${od / 2} mm)`
      )
    return (od - wall) * wall * 0.02466
  }

  if (isNullish(sideAMm) || isNullish(sideBMm)) return null
  const a = sideAMm
  const b = sideBMm
  if (a <= 0 || b <= 0)
    throw new CalcInputError(`calc.kg_per_m: sides must be positive, got ${a} x ${b} mm`)
  if (wall >= Math.min(a, b) / 2)
    throw new CalcInputError(
      `calc.kg_per_m: wall ${wall} mm cannot reach or exceed half the shortest side (${
        Math.min(a, b) / 2
      } mm)`
    )

  return 0.0157 * wall * (a + b - 2.86 * wall)
}

/**
 * Finished pipe weight from a piece count, kg.
 *
 * SYSTEM_DESIGN §5: `kg = pieces * cut_length_m * kg_per_m`
 *
 * `kgPerM` must be the SKU's FROZEN value, not a fresh `kgPerM()` call —
 * otherwise correcting the formula would silently restate historic output.
 * Zero pieces returns zero, not an error: a job that produced nothing is still
 * a real job card whose inputs have to balance.
 *
 * Mirrors `calc.mill_output()`. Postgres is authoritative.
 */
export function millOutput(
  pieces: number | null,
  cutLengthM: number | null,
  kgPerMetre: number | null
): number | null {
  if (isNullish(pieces) || isNullish(cutLengthM) || isNullish(kgPerMetre)) return null
  const p = pieces
  const len = cutLengthM
  const kgm = kgPerMetre

  if (p < 0) throw new CalcInputError(`calc.mill_output: piece count cannot be negative, got ${p}`)
  if (len <= 0)
    throw new CalcInputError(`calc.mill_output: cut length must be positive, got ${len} m`)
  if (kgm <= 0)
    throw new CalcInputError(`calc.mill_output: kg per metre must be positive, got ${kgm}`)

  return p * len * kgm
}
