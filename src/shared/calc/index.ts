/**
 * The calculation engine's public surface.
 *
 * Call sites read the same as the SQL they mirror:
 *
 *   SQL   calc.strip_width('round', 50.8, null, null, 2.0)
 *   TS    calc.stripWidth('round', 50.8, null, null, 2.0)
 *
 * POSTGRES IS AUTHORITATIVE. Everything here is for instant UI feedback only.
 * SYSTEM_DESIGN §3: "The client may duplicate it for UX, never own it."
 */

import {
  coilLength,
  kgPerM,
  millOutput,
  steelDensity,
  stripWidth,
  stripsPerCoil,
  widthSplit,
} from './formulas'

export const calc = {
  coilLength,
  widthSplit,
  stripWidth,
  stripsPerCoil,
  kgPerM,
  millOutput,
  steelDensity,
} as const

export { CalcInputError } from './formulas'
export {
  coilLength,
  kgPerM,
  millOutput,
  steelDensity,
  stripWidth,
  stripsPerCoil,
  widthSplit,
} from './formulas'

export type { PipeShape, ProcessType } from './types'

export {
  coilLengthInput,
  kgPerMInput,
  millOutputInput,
  pipeShapeSchema,
  stripWidthInput,
  stripsPerCoilInput,
  widthSplitInput,
} from './schemas'

export type {
  CoilLengthInput,
  KgPerMInput,
  MillOutputInput,
  StripWidthInput,
  StripsPerCoilInput,
  WidthSplitInput,
} from './schemas'
