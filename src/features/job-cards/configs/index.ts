/**
 * The six process configs. M10 ships pickling; M11 adds the rest.
 *
 * Importing this module evaluates every config through defineJobCardConfig,
 * so an invalid one throws at LOAD time — the app fails to start rather than
 * failing on a wall tablet mid-shift.
 */
import { picklingConfig } from './pickling'

import type { JobCardConfig, ProcessType } from '@/features/job-cards/engine/types'

export const JOB_CARD_CONFIGS: Partial<Record<ProcessType, JobCardConfig>> = {
  pickling: picklingConfig,
}

export { picklingConfig }
