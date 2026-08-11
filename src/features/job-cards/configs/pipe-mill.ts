import { defineJobCardConfig } from '@/features/job-cards/engine/define-config'

/**
 * Pipe mill — stage 6, the last one. DP-01 M11.
 *
 * SYSTEM_DESIGN §2: strip is formed and welded into pipe, cut to length, and
 * counted into bundles.
 *
 * ---------------------------------------------------------------------------
 * THE STAGE WHERE THE UNIT CHANGES
 * ---------------------------------------------------------------------------
 *
 * Every stage before this one weighs steel in and weighs steel out. Here the
 * operator counts PIECES — nobody weighs 291 lengths of two-inch pipe, they
 * count them into bundles of 58 — and the weight that goes on the balance is
 * computed from the count.
 *
 * That is exactly what `side` being optional in FieldSpec is for. `piece_count`
 * is a PARAMETER: a fact the operator supplies that feeds a derivation but does
 * not itself sit on the equation. calc.millOutput(pieces, cutLength, kgPerM)
 * turns it into `weight_out_kg`, and THAT is what balances.
 *
 * Getting this backwards would be quietly catastrophic. If the piece count
 * declared `side: 'output'`, the balance rule would compare a count against
 * kilograms — 291 against 5,092 — and either refuse every card at the mill or,
 * worse, accept one that means nothing.
 *
 * ---------------------------------------------------------------------------
 * THE SCRAP HERE IS REAL AND IT IS THE POINT
 * ---------------------------------------------------------------------------
 *
 * Weld rejects and crop ends are the biggest single loss in the plant, and
 * they are what the traceability screen is ultimately explaining: "316 expected,
 * 291 made, and here is where the 25 went." Four operator-selectable reasons,
 * plus MIL-SCRAP as the derived residual.
 */
export const pipeMillConfig = defineJobCardConfig({
  processType: 'pipe_mill',
  inputLotType: 'strip',
  outputLotType: 'bundle',
  // ONE bundle per strip, not many. Checked against the plant's own genealogy
  // before writing it: every strip in the database has exactly one child. The
  // fan-out in this mill happens at SLITTING (one coil, eight strips); the mill
  // consumes a strip and ties what comes off it into a single bundle.
  //
  // Cardinality 'many' here would have demanded a count of BUNDLES from the
  // operator, which is a number he does not have — he counts pipes.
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
    // Both read from the SKU the strip is allocated to, not typed. kg/m and the
    // cut length are master data (M06); an operator retyping them is an operator
    // able to mistype them, and every downstream weight would inherit it.
    {
      key: 'kg_per_m',
      from: 'lot',
      labelKey: 'operator.kgPerM',
      unit: 'kg',
      precision: 4,
    },
    {
      key: 'cut_length_m',
      from: 'lot',
      labelKey: 'operator.cutLength',
      unit: 'm',
      precision: 3,
    },
    // THE one keypad field, and the only thing this stage asks a human for.
    // No `side`: a count is not a term in a kilogram equation.
    {
      key: 'piece_count',
      labelKey: 'operator.pieceCount',
      unit: 'pieces',
      precision: 0,
    },
  ],

  derivedFields: [
    {
      key: 'weight_out_kg',
      labelKey: 'operator.weightOut',
      side: 'output',
      unit: 'kg',
      precision: 3,
      derivation: {
        kind: 'formula',
        formula: 'millOutput',
        inputs: { pieces: 'piece_count', cutLengthM: 'cut_length_m', kgPerM: 'kg_per_m' },
      },
    },
    {
      key: 'reject_kg',
      labelKey: 'operator.rejects',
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
      derivation: { kind: 'percentOf', numerator: 'reject_kg', denominator: 'input_kg' },
    },
  ],

  // MIL-SCRAP is derived-only and deliberately absent.
  scrapCategories: ['MIL-WELD', 'MIL-ENDCROP', 'MIL-SETUP', 'MIL-SHAPE'],

  tolerance: {
    processType: 'pipe_mill',
    conditionKey: 'none',
    actualPctField: 'loss_pct',
  },

  qualityChecks: [],
})
