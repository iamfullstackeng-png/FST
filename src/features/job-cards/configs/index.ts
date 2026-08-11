/**
 * The process configs. M10 shipped pickling; M11 adds the rest.
 *
 * Importing this module evaluates every config through defineJobCardConfig,
 * so an invalid one throws at LOAD time — the app fails to start rather than
 * failing on a wall tablet mid-shift.
 *
 * `receipt` is absent on purpose. It is not a transformation of an existing lot:
 * it is where steel ENTERS the system, so it has no input lot to balance
 * against and no split to perform. That is M07's goods-received form, not a job
 * card, and forcing it into this shape would mean an engine that accepts a card
 * with no input — the exact hole rule B in define-config closes.
 */
import { hrCutterConfig } from './hr-cutter'
import { picklingConfig } from './pickling'
import { pipeMillConfig } from './pipe-mill'
import { rollingConfig } from './rolling'
import { slittingConfig } from './slitting'

import type { JobCardConfig, ProcessType } from '@/features/job-cards/engine/types'

export const JOB_CARD_CONFIGS: Partial<Record<ProcessType, JobCardConfig>> = {
  hr_cutter: hrCutterConfig,
  pickling: picklingConfig,
  rolling: rollingConfig,
  slitting: slittingConfig,
  pipe_mill: pipeMillConfig,
}

export { hrCutterConfig, picklingConfig, pipeMillConfig, rollingConfig, slittingConfig }
