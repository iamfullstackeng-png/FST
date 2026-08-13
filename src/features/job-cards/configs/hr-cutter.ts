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
      key: 'input_width_mm',
      from: 'lot',
      labelKey: 'operator.widthIn',
      unit: 'mm',
      precision: 2,
    },
    // THE one keypad field: the width the coil is being cut TO, in millimetres.
    //
    // NOT the output weight, which is what this config asked for first and what
    // made it wrong. fn.derive_outputs models hr_cutter as a WIDTH SPLIT -- it
    // recomputes each output's weight from the width ratio and overwrites
    // whatever the client sent. So a card that submitted a weight had it
    // silently replaced by input x (child width / parent width); with the width
    // unchanged that ratio is 1.0, the output came back equal to the input, and
    // the trim an operator had just measured vanished into a balance that still
    // closed.
    //
    // The server is right and this file was wrong. SYSTEM_DESIGN §3: the
    // database owns derivation and the client may only display it. A config that
    // asks for a number Postgres is going to overwrite is a config that lies to
    // the operator about what their entry does.
    {
      key: 'target_width_mm',
      labelKey: 'operator.targetWidth',
      unit: 'mm',
      precision: 2,
    },
  ],

  derivedFields: [
    {
      key: 'weight_out_kg',
      labelKey: 'operator.weightOut',
      side: 'output',
      unit: 'kg',
      precision: 3,
      // The same calc the server runs, so the operator sees the consequence of
      // the width they typed before committing it.
      derivation: {
        kind: 'formula',
        formula: 'widthSplit',
        inputs: {
          inputKg: 'input_kg',
          inputWidthMm: 'input_width_mm',
          targetWidthMm: 'target_width_mm',
        },
      },
    },
    {
      key: 'trim_kg',
      labelKey: 'operator.trim',
      side: 'scrap',
      unit: 'kg',
      precision: 3,
      // The residual: what the width ratio did not account for. Genuinely
      // unknowable ahead of the cut, which is what makes it legitimate here.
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
