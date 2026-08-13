import { defineJobCardConfig } from '@/features/job-cards/engine/define-config'

/**
 * Slitting — stage 5. DP-01 M11.
 *
 * SYSTEM_DESIGN §2: one coil is slit lengthways into many strips of the width
 * the pipe needs. This is the ONLY stage where one input becomes a dozen outputs
 * at once, and it is the config the engine's shape was designed around.
 *
 * ---------------------------------------------------------------------------
 * WHAT THE OPERATOR ACTUALLY DOES
 * ---------------------------------------------------------------------------
 *
 * He selects the SKU being made and types HOW MANY STRIPS came off. He does not
 * weigh thirteen strips individually — nobody does, they go straight to the mill
 * — so every strip's weight is DERIVED from the coil's weight, the coil's width
 * and the strip width the SKU requires.
 *
 * That is why `strip_count` is the only keypad field and `sku_id` is a select.
 * §8 principle 1 is about the KEYPAD, not about how many facts a card carries:
 * one number typed, everything else computed or chosen from a list.
 *
 * ---------------------------------------------------------------------------
 * WHY THE STRIP WEIGHT IS A FORMULA AND NOT A RESIDUAL
 * ---------------------------------------------------------------------------
 *
 * The residual here is the EDGE TRIM — the sliver left over when a 1250mm coil
 * is cut into 13 strips of 74.69mm. If the strip weight were the residual, the
 * engine would have no way to compute the trim, and the two unknowns would make
 * the equation unsolvable (rule I in define-config: at most one residual).
 *
 * So: strip weight comes from calc.widthSplit, and the trim is what is left.
 * That ordering is also the honest one — the strip weight is knowable from
 * geometry, the trim genuinely is not.
 */
export const slittingConfig = defineJobCardConfig({
  processType: 'slitting',
  inputLotType: 'coil',
  outputLotType: 'strip',
  // The one config that is not 1:1. The engine writes N child lots through
  // fn.split_lot, and every one of them is traceable back to this coil.
  outputCardinality: 'many',
  // The operator enters the COUNT of strips, never the strips themselves —
  // up to 37 of them, which is a scroll on a 64px-target screen.
  cardinalityCountField: 'strip_count',

  // ITEM 5. A WIDTH and a COUNT, sharing one keypad.
  //
  // The plant owner named this the exception to one-number-per-screen, and the
  // reason is precise: these are not measurements. A weight is a reading off a
  // scale — one number, one moment. A strip plan is a SETUP, decided before the
  // coil is threaded, and it is inherently a list: "eight at 94, four at 120".
  //
  // The SKU is gone from the entry path. It was standing in for the width, and
  // that was wrong in both directions — a slitter is set by knife spacing, not
  // by which pipe the strip will eventually become, and two SKUs can want the
  // same width. What the card records now is what the machine was actually set
  // to, and the SKU is chosen later at the mill where it is a real decision.
  multiEntry: true,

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
      key: 'input_width_mm',
      from: 'lot',
      labelKey: 'operator.widthIn',
      unit: 'mm',
      precision: 2,
    },
    // The knife spacing. Two decimals, matching lot.width_mm — a slitter is set
    // in tenths, and the width chain §2 calls critical starts here.
    {
      key: 'strip_width_mm',
      labelKey: 'operator.stripWidth',
      unit: 'mm',
      precision: 2,
    },
    // How many at that width. One row of the plan; the screen adds more.
    {
      key: 'strip_count',
      labelKey: 'operator.stripCount',
      unit: 'pieces',
      precision: 0,
    },
  ],

  derivedFields: [
    // strip_width_mm WAS derived here, via calc.stripWidth from the chosen SKU.
    // It is now ENTERED — the operator sets the knives, so the width is a fact
    // about the machine rather than a consequence of a product choice. Leaving
    // the derived version in place would have declared the same key twice, which
    // defineJobCardConfig refuses; it is removed rather than renamed because
    // there is no second width on this card.
    {
      key: 'weight_out_kg',
      labelKey: 'operator.weightOut',
      side: 'output',
      unit: 'kg',
      precision: 3,
      derivation: {
        kind: 'formula',
        formula: 'widthSplit',
        inputs: {
          inputKg: 'input_kg',
          inputWidthMm: 'input_width_mm',
          targetWidthMm: 'strip_width_mm',
        },
      },
    },
    {
      key: 'trim_kg',
      labelKey: 'operator.trim',
      side: 'scrap',
      unit: 'kg',
      precision: 3,
      // The edge sliver. Genuinely unknowable ahead of the cut, which is what
      // makes it the legitimate residual on this card.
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

  // SLT-TRIM is derived-only and deliberately absent.
  scrapCategories: ['SLT-EDGE', 'SLT-SETUP'],

  tolerance: {
    processType: 'slitting',
    conditionKey: 'none',
    actualPctField: 'loss_pct',
  },

  // M13 hangs the thickness check here: slitting is the last stage where a
  // mis-rolled coil can still be caught before it becomes pipe.
  qualityChecks: [],
})
