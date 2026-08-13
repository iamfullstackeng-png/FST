import type { Database } from '@/shared/lib/database.types'

/**
 * The job card engine's config shape.
 *
 * DP-01 M10: "A declarative engine. Each process supplies a config object; the
 * engine renders the screen, wires derivations, evaluates tolerance and writes
 * the lots. Writing six separate screens would be six times the surface area
 * and six places for the balance rule to drift."
 *
 * DP-01 M11: "Configuration, not code. If any of these needs engine changes,
 * the engine abstraction is wrong — fix the engine rather than special-casing."
 *
 * This file is the contract five more configs will be written against in week
 * 5, probably in a hurry. Everything that can be made structurally impossible
 * here is worth more than everything documented.
 */

export type ProcessType = Database['public']['Enums']['process_type']
export type LotType = Database['public']['Enums']['lot_type']
export type RustCondition = Database['public']['Enums']['rust_condition']

/**
 * The three sides of the balance rule.
 *
 * SYSTEM_DESIGN §1: input = output + scrap + loss.
 */
export type BalanceSide = 'input' | 'output' | 'scrap'

/** How a field gets its value. */
export type FieldSource = 'entered' | 'derived'

/**
 * Where a non-derived value comes from.
 *
 * 'operator' is typed on the keypad. 'lot' is read from the scanned input lot
 * and rendered read-only — the input weight is not a question the operator is
 * asked, it is a fact about the steel in front of them.
 *
 * The distinction matters to the balance rule: a 'lot' field still occupies its
 * side (it is NOT derived), so declaring input as 'lot', output as 'operator'
 * and scrap as derived is the canonical "enter two, derive the third" shape.
 * Without it, a config has no way to name the input side at all -- which is how
 * the first draft of the pickling config ended up referencing a field it had
 * never declared.
 */
export type FieldOrigin = 'operator' | 'lot'

/**
 * How the operator supplies a value. Only meaningful when from === 'operator'.
 *
 * This is what makes SYSTEM_DESIGN §8 principle 1 -- "one number per screen" --
 * checkable. The rule is about the KEYPAD, not about how many facts a card
 * carries: slitting legitimately needs a SKU and a strip count, and only the
 * count is a number being entered. One keypad field, any number of selections.
 */
export type FieldControl = 'keypad' | 'select' | 'scan'

export interface FieldSpec {
  /** Stable key. Matches the column the value lands in. */
  key: string
  /** Defaults to 'operator'. */
  from?: FieldOrigin
  /** How it is supplied. Defaults to 'keypad'. Ignored when from === 'lot'. */
  control?: FieldControl
  /** i18n key for the label. Never a literal string — the floor reads Urdu. */
  labelKey: string
  /**
   * Which side of the balance this field contributes to, IF ANY.
   *
   * Absent means the field is a PARAMETER: a value that feeds a derivation
   * rather than sitting on the equation. The pipe mill's piece count is the
   * case that matters -- the operator types a count, and
   * calc.millOutput(pieces, cutLength, kgPerM) turns it into the output weight
   * that does sit on the balance.
   *
   * There is deliberately no separate `role` field. "On the balance" is exactly
   * "declares a side", and a second flag saying the same thing could disagree
   * with this one -- the engine would then silently pick, which is the failure
   * this config shape exists to prevent. A parameter is proven to be wired up
   * by being named in a derivation's `inputs`, not by declaring itself so.
   */
  side?: BalanceSide
  unit: 'kg' | 'mm' | 'm' | 'pieces' | 'percent' | 'sku'
  /** Decimal places. Weights are numeric(12,3); piece counts are integers. */
  precision: number
  /**
   * This value is written onto the OUTPUT LOT rather than onto the balance.
   *
   * Rolling's thickness-after is the case. It is on no side of the equation and
   * feeds no derivation on this card, so the "every entered field must be
   * consumed" check would refuse it — but it is read constantly downstream: it
   * becomes `lot.thickness_mm`, and slitting and the pipe mill read it from
   * there instead of from the coil's GRN, which is the chain rule §2 states for
   * width.
   *
   * Explicit rather than inferred, because the check it narrows is worth
   * keeping: a number an operator types that nothing reads is a number that
   * will be wrong and never noticed.
   */
  carriesToOutputLot?: boolean
}

/**
 * A derived field additionally declares HOW it is computed, and that choice is
 * constrained to two kinds on purpose.
 *
 * ---------------------------------------------------------------------------
 * THE calc.* BOUNDARY — read before writing a config at M11
 * ---------------------------------------------------------------------------
 *
 * `residual` means the value is what is left over: input minus everything
 * accounted for. It is correct for PICKLING and ROLLING ONLY, because scale
 * loss and crop have no formula — scale loss is whatever the acid removed, crop
 * is whatever the shear cut off. Neither is computable from geometry, so there
 * is nothing to call.
 *
 * `formula` means the value comes from a SYSTEM_DESIGN §5 function through the
 * M02 mirror. HR cutter, slitting and pipe mill are ALL of this kind:
 *
 *     hr_cutter   calc.widthSplit(inputKg, inputLotWidth, newWidth)
 *     slitting    calc.widthSplit(...) per strip
 *     pipe_mill   calc.millOutput(pieces, cutLength, the SKU's FROZEN kgPerM)
 *
 * A `residual` where a formula exists would still produce a plausible number
 * and the card would still balance — because a residual balances BY
 * CONSTRUCTION. Nothing downstream would catch it, and parity.test.ts would
 * not either: it compares calc.* against Postgres calc.*, not against a config
 * that declined to call one.
 *
 * "Pickling did plain arithmetic" is exactly the local precedent that spreads.
 * It does not generalise. If a stage has a formula, declare `formula`.
 */
/**
 * NAMED, PER-FORMULA INPUTS -- not a positional string[].
 *
 * The earlier shape took `inputs: string[]` and checked only that each name
 * existed. That left two failures a check cannot reach:
 *
 *   ARITY   millOutput with one of its three inputs passed validation.
 *   ORDER   widthSplit with inputKg and inputWidthMm transposed returned a
 *           plausible wrong number. calc.widthSplit runs at BOTH the HR cutter
 *           and slitting, so a transposition there is wrong twice, silently,
 *           and every card still balances.
 *
 * Naming each slot makes both impossible rather than validated: a missing key
 * is a type error, and there is no order to get wrong. This is the file's own
 * principle applied to itself -- everything that can be made structurally
 * impossible is worth more than everything documented.
 *
 * `expectedUnits` below pins what each slot must be, so a millimetre cannot be
 * passed where a kilogram belongs.
 */
export type DerivationKind =
  | { kind: 'residual'; of: BalanceSide }
  | {
      kind: 'formula'
      formula: 'widthSplit'
      inputs: { inputKg: string; inputWidthMm: string; targetWidthMm: string }
    }
  | {
      kind: 'formula'
      formula: 'millOutput'
      inputs: { pieces: string; cutLengthM: string; kgPerM: string }
    }
  | {
      kind: 'formula'
      formula: 'coilLength'
      inputs: { kg: string; thicknessMm: string; widthMm: string }
    }
  // A `stripWidth` variant was removed here. Item 5 gave slitting a TYPED strip
  // width — a slitter is set by knife spacing, and two SKUs can want the same
  // width — so nothing has referenced it since, and it survived as a variant
  // with a live-looking branch behind it in derive.ts. calc.stripWidth itself
  // stays: the SKU master's preview screen still uses it, which is where
  // deriving a width from a pipe geometry genuinely belongs.
  | { kind: 'percentOf'; numerator: string; denominator: string }

/**
 * The unit each named formula slot must carry. Checked against the referenced
 * field's declared unit, so a config cannot feed a width where a weight goes.
 */
export const FORMULA_INPUT_UNITS: Record<string, Record<string, FieldSpec['unit']>> = {
  widthSplit: { inputKg: 'kg', inputWidthMm: 'mm', targetWidthMm: 'mm' },
  millOutput: { pieces: 'pieces', cutLengthM: 'm', kgPerM: 'kg' },
  coilLength: { kg: 'kg', thicknessMm: 'mm', widthMm: 'mm' },
  // No `stripWidth` entry: the derivation was removed with the variant above.
  // A stale row here would be worse than harmless — the unit check reads this
  // map by formula name, so an orphan entry is a rule waiting for a formula
  // that no longer exists.
}

export interface DerivedFieldSpec extends FieldSpec {
  derivation: DerivationKind
}

/**
 * How many output lots one card produces.
 *
 * 'many' must handle up to 37 — the narrowest SKU (10x10 at 16 gauge, 33.0 mm
 * strip) across a 1250 mm coil. The operator enters the COUNT, never the
 * strips: DP-01 M10 and the M06 strip-range finding. Thirty-seven rows on a
 * 64px-target screen is a scroll, and §8 principle 1 says a scroll means the
 * design failed.
 */
export type OutputCardinality = 'one' | 'many'

export interface ToleranceSpec {
  /** Which tolerance_rule rows apply. */
  processType: ProcessType
  /**
   * How the condition key is resolved for a given card. Pickling reads the
   * root coil's rust_condition; everything else uses '*'.
   */
  conditionKey: 'rust_condition' | 'none'
  /** Which derived field carries the percentage being judged. */
  actualPctField: string
}

export interface JobCardConfig {
  processType: ProcessType
  inputLotType: LotType
  outputLotType: LotType
  outputCardinality: OutputCardinality
  enteredFields: FieldSpec[]
  derivedFields: DerivedFieldSpec[]
  /** scrap_reason codes selectable by the operator. Derived-only codes excluded. */
  scrapCategories: string[]
  tolerance: ToleranceSpec | null
  qualityChecks: { key: string; labelKey: string; specField: string }[]
  /**
   * For 'many': which entered field holds the COUNT of outputs, and which
   * derived field holds each output's weight.
   */
  cardinalityCountField?: string
  /**
   * This stage takes TWO numbers, sharing one keypad.
   *
   * Rolling weighs the coil and reads the gauge; slitting states a strip width
   * and a count. §8 principle 1 is about one number being TYPED at a time, not
   * about how many facts a card carries — the screen renders the fields as
   * chips and exactly one is active.
   *
   * Deliberately opt-in. Without it a second keypad field is refused at load,
   * so a stage cannot drift into being a form.
   */
  multiEntry?: boolean
}

/**
 * Thrown by defineJobCardConfig when a config is structurally invalid.
 *
 * At LOAD time, not at runtime. A config is a module-level constant, so this
 * throws while the module graph is being evaluated — the app fails to start
 * rather than failing on a shop floor mid-shift, six weeks after the config
 * was written.
 */
export class JobCardConfigError extends Error {
  constructor(processType: string, message: string) {
    super(`Job card config for "${processType}" is invalid: ${message}`)
    this.name = 'JobCardConfigError'
  }
}
