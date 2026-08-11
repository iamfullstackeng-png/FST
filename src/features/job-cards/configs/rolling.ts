import { defineJobCardConfig } from '@/features/job-cards/engine/define-config'

/**
 * Rolling — stage 4. DP-01 M11.
 *
 * SYSTEM_DESIGN §2: the strip is rolled down to the wall thickness the pipe
 * needs. Thickness is what the operator is working to here, not width.
 *
 * ---------------------------------------------------------------------------
 * WHY THE RESIDUAL IS LOSS AND NOT SCRAP
 * ---------------------------------------------------------------------------
 *
 * Rolling barely removes mass. Steel gets thinner by getting LONGER — the metal
 * moves rather than leaving. What little disappears is mill scale flaking off
 * under the rolls and oil burning away, and nobody sweeps that up to sell it.
 *
 * So rolling has no derived-only code in scrap_reason, and submit_job_card puts
 * its residual in job_card.loss_kg instead. That is not special-cased for
 * rolling anywhere: the server reads whether a derived-only code exists for the
 * process. If the plant ever starts collecting rolling crop, they add a code and
 * the behaviour changes with no code edit.
 *
 * The three reasons rolling DOES have (crop, reject, thickness) are all
 * operator-selectable, because each is a judgement the operator makes about a
 * specific coil, not an arithmetic residual.
 */
export const rollingConfig = defineJobCardConfig({
  processType: 'rolling',
  inputLotType: 'coil',
  outputLotType: 'coil',
  outputCardinality: 'one',

  enteredFields: [
    {
      key: 'input_kg',
      from: 'lot',
      labelKey: 'operator.weightIn',
      side: 'input',
      unit: 'kg',
      precision: 3,
    },
    {
      key: 'weight_out_kg',
      labelKey: 'operator.weightOut',
      side: 'output',
      unit: 'kg',
      precision: 3,
    },
  ],

  derivedFields: [
    {
      key: 'scale_loss_kg',
      labelKey: 'operator.loss',
      side: 'scrap',
      unit: 'kg',
      precision: 3,
      derivation: { kind: 'residual', of: 'scrap' },
    },
    {
      key: 'loss_pct',
      labelKey: 'operator.loss',
      unit: 'percent',
      precision: 2,
      derivation: { kind: 'percentOf', numerator: 'scale_loss_kg', denominator: 'input_kg' },
    },
  ],

  scrapCategories: ['ROL-CROP', 'ROL-REJECT', 'ROL-THICK'],

  tolerance: {
    processType: 'rolling',
    conditionKey: 'none',
    actualPctField: 'loss_pct',
  },

  qualityChecks: [],
})
