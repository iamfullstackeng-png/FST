import { defineJobCardConfig } from '@/features/job-cards/engine/define-config'

/**
 * Pickling. The one config M10 ships; M11 writes the other five against the
 * same shape.
 *
 * SYSTEM_DESIGN §2: pickling changes WEIGHT ONLY. No width change, no edge
 * trim (confirmed Q-04). Weight out is weighed on the floor; the scale loss is
 * whatever is left, which is why this config may legitimately declare a
 * residual — see the calc.* boundary note in engine/types.ts.
 */
export const picklingConfig = defineJobCardConfig({
  processType: 'pickling',
  inputLotType: 'coil',
  outputLotType: 'coil',
  outputCardinality: 'one',

  // Exactly one number. §8 principle 1: one number per screen.
  enteredFields: [
    // Read from the scanned lot, not typed. It still occupies the INPUT side of
    // the balance -- which is what makes this config "enter two, derive the
    // third" rather than "enter one".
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
      // Legal here: scale loss is whatever the acid removed. No formula exists.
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

  // Derived-only codes (PKL-SCALE) are deliberately absent: the engine writes
  // those, an operator never picks them. DP-01 M12.
  scrapCategories: ['PKL-OVER', 'PKL-SURFACE'],

  tolerance: {
    processType: 'pickling',
    // DP-01 M11: the band is selected by the rust condition recorded at GRN.
    conditionKey: 'rust_condition',
    actualPctField: 'loss_pct',
  },

  qualityChecks: [],
})
