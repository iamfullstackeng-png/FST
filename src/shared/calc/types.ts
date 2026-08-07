/**
 * Types for the calculation engine.
 *
 * `PipeShape` is derived from the generated database types rather than
 * redeclared, so adding a value to the `pipe_shape` enum in a migration
 * surfaces here as a type error at the next `pnpm db:types` — not as a silent
 * fall-through to the box-section branch of a formula.
 */

import type { Database } from '@/shared/lib/database.types'

export type PipeShape = Database['public']['Enums']['pipe_shape']
export type ProcessType = Database['public']['Enums']['process_type']
