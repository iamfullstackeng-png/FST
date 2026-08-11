import { defineJobCardConfig } from '@/features/job-cards/engine/define-config'

/**
 * HR cutter — stage 2. DP-01 M11.
 *
 * SYSTEM_DESIGN §2: the incoming coil is cut down to the width the order needs.
 * Mass comes off as edge trim and crop; the FORM does not change, so a coil goes
 * in and a coil comes out.
 *
 * Structurally this is pickling's shape — one number typed, the residual
 * derived — and that is the point of M11: "Configuration, not code. If any of
 * these needs engine changes, the engine abstraction is wrong."
 *
 * What differs is where the residual goes. Pickling's loss is dissolved in acid
 * and gone; the cutter's is trim lying on the floor that gets sold by the tonne.
 * The plant records that difference in scrap_reason.is_derived_only — HRC-TRIM
 * exists, so submit_job_card writes the residual as recoverable scrap rather
 * than as process loss. Neither this file nor the server names which; the
 * reference data does.
 */
export const hrCutterConfig = defineJobCardConfig({
  processType: 'hr_cutter',
  inputLotType: 'coil',
  outputLotType: 'coil',
  outputCardinality: 'one',

  enteredFields: [
    // Read from the scanned lot, not typed. It still occupies the INPUT side of
    // the balance, which is what makes this "enter two, derive the third".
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
      key: 'trim_kg',
      labelKey: 'operator.trim',
      side: 'scrap',
      unit: 'kg',
      precision: 3,
      // Legal: the trim is whatever came off. There is no formula for how much
      // edge a given coil loses -- it is the residual of two weighings.
      derivation: { kind: 'residual', of: 'scrap' },
    },
    {
      key: 'loss_pct',
      labelKey: 'operator.loss',
      unit: 'percent',
      precision: 2,
      derivation: { kind: 'percentOf', numerator: 'trim_kg', denominator: 'input_kg' },
    },
  ],

  // HRC-TRIM is deliberately absent: it is derived-only, the engine writes it,
  // and an operator never picks it. DP-01 M12.
  scrapCategories: ['HRC-EDGE', 'HRC-SETUP'],

  tolerance: {
    processType: 'hr_cutter',
    // No condition band here. Rust governs how much acid eats at pickling; how
    // much edge comes off the cutter is set by the order, not by the coil's
    // history.
    conditionKey: 'none',
    actualPctField: 'loss_pct',
  },

  qualityChecks: [],
})
