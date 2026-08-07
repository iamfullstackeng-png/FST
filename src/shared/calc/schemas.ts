/**
 * Zod input schemas, one per formula.
 *
 * These mirror the guard rails inside `calc.*` in Postgres so a form can reject
 * impossible input before a round trip. They are NOT the authority —
 * SYSTEM_DESIGN §3: "Form validation — Zod (client) mirroring DB constraints.
 * Fast feedback; DB remains the authority."
 *
 * M10's job card forms consume these directly through `@hookform/resolvers`.
 */

import { z } from 'zod'

/** Matches the `pipe_shape` enum in 0002_enums.sql. */
export const pipeShapeSchema = z.enum(['round', 'square', 'rectangular'])

/** numeric(10,2) mm — a positive dimension. */
const positiveMm = z
  .number()
  .finite()
  .positive('must be greater than zero')
  .max(99_999_999.99, 'exceeds numeric(10,2)')

/** numeric(12,3) kg — weights are never negative (0007 CHECK col >= 0). */
const nonNegativeKg = z
  .number()
  .finite()
  .nonnegative('weight cannot be negative')
  .max(999_999_999.999, 'exceeds numeric(12,3)')

export const coilLengthInput = z.object({
  kg: nonNegativeKg,
  thicknessMm: positiveMm,
  widthMm: positiveMm,
})

export const widthSplitInput = z
  .object({
    inputKg: nonNegativeKg,
    oldWidthMm: positiveMm,
    newWidthMm: positiveMm,
  })
  // A width cut removes material. Widening would create mass from nothing.
  .refine((v) => v.newWidthMm <= v.oldWidthMm, {
    message: 'a width cut cannot produce a wider coil than it consumed',
    path: ['newWidthMm'],
  })

/**
 * Shape decides which dimensions are required, so this is a discriminated union
 * rather than one object with everything optional — a round SKU carrying
 * `sideAMm` would otherwise validate and then feed the wrong formula branch.
 */
export const stripWidthInput = z.discriminatedUnion('shape', [
  z
    .object({
      shape: z.literal('round'),
      odMm: positiveMm,
      wallMm: positiveMm,
    })
    .refine((v) => v.wallMm < v.odMm / 2, {
      message: 'wall cannot reach or exceed the radius',
      path: ['wallMm'],
    }),
  z
    .object({
      shape: z.literal('square'),
      sideAMm: positiveMm,
      sideBMm: positiveMm,
      wallMm: positiveMm,
    })
    .refine((v) => v.sideAMm === v.sideBMm, {
      message: 'a square section must have equal sides',
      path: ['sideBMm'],
    })
    .refine((v) => v.wallMm < Math.min(v.sideAMm, v.sideBMm) / 2, {
      message: 'wall cannot reach or exceed half the shortest side',
      path: ['wallMm'],
    }),
  z
    .object({
      shape: z.literal('rectangular'),
      sideAMm: positiveMm,
      sideBMm: positiveMm,
      wallMm: positiveMm,
    })
    .refine((v) => v.wallMm < Math.min(v.sideAMm, v.sideBMm) / 2, {
      message: 'wall cannot reach or exceed half the shortest side',
      path: ['wallMm'],
    }),
])

/** Same shape rules as `stripWidthInput` — `kg_per_m` takes identical arguments. */
export const kgPerMInput = stripWidthInput

export const stripsPerCoilInput = z
  .object({
    widthMm: positiveMm,
    stripWidthMm: positiveMm,
    edgeTrimMm: z.number().finite().nonnegative('edge trim cannot be negative'),
  })
  .refine((v) => v.stripWidthMm <= v.widthMm, {
    message: 'strip is wider than the coil',
    path: ['stripWidthMm'],
  })
  .refine((v) => v.edgeTrimMm < v.widthMm, {
    message: 'edge trim consumes the whole coil width',
    path: ['edgeTrimMm'],
  })

export const millOutputInput = z.object({
  // Zero is valid: a shift that set up and produced nothing still files a card.
  pieces: z.number().int('piece count must be a whole number').nonnegative(),
  cutLengthM: z.number().finite().positive('cut length must be greater than zero'),
  kgPerM: z.number().finite().positive('kg per metre must be greater than zero'),
})

export type CoilLengthInput = z.infer<typeof coilLengthInput>
export type WidthSplitInput = z.infer<typeof widthSplitInput>
export type StripWidthInput = z.infer<typeof stripWidthInput>
export type KgPerMInput = z.infer<typeof kgPerMInput>
export type StripsPerCoilInput = z.infer<typeof stripsPerCoilInput>
export type MillOutputInput = z.infer<typeof millOutputInput>
