import {
  FORMULA_INPUT_UNITS,
  JobCardConfigError,
  type BalanceSide,
  type FieldSpec,
  type JobCardConfig,
} from './types'

/**
 * Validates a job card config and returns it, or throws.
 *
 * Every config MUST be created through this function. It runs while the module
 * graph is being evaluated, so an invalid config stops the app from starting
 * rather than surfacing on a wall tablet mid-shift.
 *
 * DP-01 M10: "The engine never accepts input, output and scrap together — one
 * is always computed and locked, so the balance cannot be satisfied by
 * fudging." That is enforced here, at load time. It is the difference between
 * a rule and a convention, and M11 writes five more of these in week 5.
 */
export function defineJobCardConfig(config: JobCardConfig): JobCardConfig {
  const p = config.processType
  // A function declaration, not a const arrow: TypeScript only treats a call as
  // never-returning (and so narrows what follows) when the callee's type is
  // declared, which an arrow assigned to an inferred const is not.
  function fail(message: string): never {
    throw new JobCardConfigError(p, message)
  }

  // -------------------------------------------------------------------------
  // ENTER TWO, DERIVE THE THIRD
  // -------------------------------------------------------------------------
  //
  // The rule the whole system rests on. If an operator can type the input, the
  // output AND the scrap, they can make any three numbers agree — and a card
  // that balances because someone chose three compatible values is worse than
  // one that fails, because it looks correct.
  //
  // At least one of the three sides must therefore be derived.
  const enteredSides = new Set<BalanceSide>()
  for (const f of config.enteredFields) {
    if (f.side !== undefined) enteredSides.add(f.side)
  }
  const derivedSides = new Set<BalanceSide>()
  for (const f of config.derivedFields) {
    if (f.side !== undefined) derivedSides.add(f.side)
  }

  const ALL: BalanceSide[] = ['input', 'output', 'scrap']
  if (ALL.every((side) => enteredSides.has(side))) {
    fail(
      'input, output AND scrap are all declared as entered fields. ' +
        'The balance rule (SYSTEM_DESIGN §1) requires that at least one side be ' +
        'derived and locked, or an operator can satisfy it by choosing three ' +
        'compatible numbers. Move one side to derivedFields.'
    )
  }

  // H -- THE STATED INVARIANT, PREVIOUSLY UNENFORCED.
  //
  // Rejecting all-three-entered is not the rule. "Enter two, derive the third"
  // requires a THIRD, and a config declaring input and output as entered with
  // scrap simply absent used to pass: two sides typed, nothing derived, and the
  // engine computing nothing. "Enter two, derive nothing" -- in the function
  // whose docstring claims to enforce the opposite.
  if (derivedSides.size === 0) {
    fail(
      'no balance side is derived. "Enter two, derive the third" needs a THIRD: ' +
        'at least one of input, output or scrap must be computed by the engine and ' +
        'locked. Declaring two sides and omitting the other is not the same as ' +
        'deriving it — nothing is computed, and the card carries whatever the ' +
        'client sent.'
    )
  }

  // B -- an output side must EXIST, entered or derived.
  //
  // A card with no output balances happily (input = scrap + loss) and mints no
  // output lot. Every downstream stage reads its input from a lot produced
  // upstream, so the genealogy chain M08 exists to guarantee dead-ends there,
  // silently, and a finished bundle can no longer be walked back to its heat
  // number.
  if (!enteredSides.has('output') && !derivedSides.has('output')) {
    fail(
      'no output side is declared, entered or derived. Such a card balances ' +
        '(input = scrap + loss) and produces no output lot, so lot genealogy ' +
        'dead-ends here and nothing downstream can trace through it. ' +
        'SYSTEM_DESIGN §4.'
    )
  }

  // A side cannot be both typed and computed — the engine would have two values
  // and no rule for which wins, and whichever it picked would be silent.
  for (const side of ALL) {
    if (enteredSides.has(side) && derivedSides.has(side)) {
      fail(
        `the "${side}" side is declared BOTH entered and derived. ` +
          'One value must be authoritative; two means the engine silently picks.'
      )
    }
  }

  // I -- AT MOST ONE RESIDUAL. One equation cannot resolve two unknowns.
  //
  // With two residuals the engine computes one from the other's absence and
  // then the second from the first: whichever resolves first, the other is
  // invented, and the card balances by construction with a number nobody
  // measured.
  const residuals = config.derivedFields.filter((f) => f.derivation.kind === 'residual')
  if (residuals.length > 1) {
    fail(
      `${String(residuals.length)} residual derivations (${residuals.map((f) => f.key).join(', ')}). ` +
        'input = output + scrap + loss is ONE equation and can resolve ONE unknown. ' +
        'A second residual is computed from the first and balances by construction.'
    )
  }

  // A -- the INPUT side may never be a residual.
  //
  // The input is a weighed fact about steel that arrived and was put on a
  // scale. Derived as a remainder it becomes whatever makes the other two
  // agree, so the card can never fail to balance — the same failure as a
  // residual output, on the side that is supposed to be ground truth.
  for (const f of config.derivedFields) {
    if (f.derivation.kind === 'residual' && f.derivation.of === 'input') {
      fail(
        `derived field "${f.key}" derives the INPUT side as a residual. The input ` +
          'is a weighed fact about steel that arrived, not a remainder. Derived ' +
          'this way the card can never fail to balance, which is exactly what the ' +
          'balance rule exists to detect.'
      )
    }
  }

  const OUTPUT_RESIDUAL_ALLOWED: string[] = ['pickling', 'rolling']
  for (const f of config.derivedFields) {
    const d = f.derivation
    if (d.kind === 'residual' && d.of === 'output' && !OUTPUT_RESIDUAL_ALLOWED.includes(p)) {
      fail(
        `derived field "${f.key}" derives the OUTPUT side as a residual. ` +
          `"${p}" has an exact SYSTEM_DESIGN §5 formula for its output and must ` +
          `declare kind "formula". A residual output balances by construction and ` +
          `is silently wrong; parity.test.ts would not catch it, because it ` +
          `compares calc.* against Postgres calc.*, not against a config that ` +
          `declined to call one. (A residual SCRAP is fine — that is what side ` +
          `trim and mill scrap genuinely are.)`
      )
    }
  }

  // Counted over operator-supplied fields only. A card whose every value comes
  // from the lot asks the operator nothing and records nothing.
  const operatorFields = config.enteredFields.filter((f) => (f.from ?? 'operator') === 'operator')
  if (operatorFields.length === 0) {
    fail('no operator-entered fields. A job card the operator cannot fill in is not a job card.')
  }

  // -------------------------------------------------------------------------
  // ONE NUMBER PER SCREEN -- SYSTEM_DESIGN §8 principle 1
  // -------------------------------------------------------------------------
  //
  // The rule is about the KEYPAD, not about how many facts a card carries.
  // Slitting needs a SKU and a strip count; only the count is a number being
  // entered, and a select is not a keypad. Counting selections would have
  // forced slitting to break a rule it does not actually break.
  // ONE KEYPAD AT A TIME, which is not the same as one field.
  //
  // The rule protects the operator from a form: a wall tablet must not present
  // a grid of boxes to a man in gloves. It was enforced as "one keypad FIELD",
  // and two stages genuinely need two numbers:
  //
  //   rolling    the output weight off the scale, and the thickness off the
  //              gauge. Both are measurements of the same pass.
  //   slitting   a strip width and how many of them. Not measurements at all —
  //              a PLAN, which is why the plant owner named it the exception.
  //
  // So a config may declare more than one, and the screen gives them ONE keypad
  // with the fields as chips: exactly one is being typed at any moment, which is
  // what §8 principle 1 is actually about. `multiEntry` makes that a deliberate
  // statement in the config rather than something a stage drifts into — a
  // fourth keypad field on pickling is still a mistake, and still refused.
  const keypadFields = operatorFields.filter((f) => (f.control ?? 'keypad') === 'keypad')
  if (keypadFields.length > 1 && config.multiEntry !== true) {
    fail(
      `${String(keypadFields.length)} keypad fields (${keypadFields.map((f) => f.key).join(', ')}) ` +
        'without multiEntry. SYSTEM_DESIGN §8 principle 1 allows ONE number being typed at a ' +
        'time; a stage that genuinely needs two must say so with multiEntry: true, and the ' +
        'screen will give them one keypad between them.'
    )
  }
  if (keypadFields.length > 2 && config.multiEntry === true) {
    fail(
      `${String(keypadFields.length)} keypad fields. Two is the most a wall tablet can offer ` +
        'without becoming the form §8 principle 1 exists to prevent.'
    )
  }

  // -------------------------------------------------------------------------
  // Field keys
  // -------------------------------------------------------------------------
  const keys = new Map<string, 'entered' | 'derived'>()
  for (const f of config.enteredFields) {
    if (keys.has(f.key)) fail(`duplicate field key "${f.key}".`)
    keys.set(f.key, 'entered')
  }
  for (const f of config.derivedFields) {
    if (keys.has(f.key)) {
      fail(`field key "${f.key}" is declared as both entered and derived.`)
    }
    keys.set(f.key, 'derived')
  }

  // -------------------------------------------------------------------------
  // Derivations must reference fields that exist
  // -------------------------------------------------------------------------
  const unitOf = new Map<string, FieldSpec['unit']>()
  for (const f of [...config.enteredFields, ...config.derivedFields]) unitOf.set(f.key, f.unit)

  const consumed = new Set<string>()
  for (const f of config.derivedFields) {
    const d = f.derivation

    // Named slots, so arity and order are structural. What remains to check is
    // that each slot names a real field of the right unit.
    const refs: { slot: string; ref: string }[] =
      d.kind === 'percentOf'
        ? [
            { slot: 'numerator', ref: d.numerator },
            { slot: 'denominator', ref: d.denominator },
          ]
        : d.kind === 'formula'
          ? Object.entries(d.inputs).map(([slot, ref]) => ({ slot, ref: ref }))
          : []

    for (const { slot, ref } of refs) {
      if (!keys.has(ref)) {
        fail(`derived field "${f.key}" references unknown field "${ref}" (slot "${slot}").`)
      }

      // J -- a derivation cannot consume itself. It would compute from its own
      // undefined value and produce whatever the engine's zero-state happens to
      // be, which for a weight is 0 and for a balance is a card that closes.
      if (ref === f.key) {
        fail(
          `derived field "${f.key}" references ITSELF in slot "${slot}". It would be ` +
            'computed from its own not-yet-computed value.'
        )
      }
      consumed.add(ref)
    }

    // F -- units must match the slot. A millimetre passed where a kilogram
    // belongs still multiplies, and the result feeds tolerance as a percentage
    // of something it never measured.
    if (d.kind === 'formula') {
      const expected = FORMULA_INPUT_UNITS[d.formula]
      for (const [slot, ref] of Object.entries(d.inputs)) {
        const want = expected?.[slot]
        const got = unitOf.get(ref)
        if (want !== undefined && got !== undefined && got !== want) {
          fail(
            `derived field "${f.key}": formula "${d.formula}" slot "${slot}" expects a ` +
              `field in ${want}, but "${ref}" is in ${got}.`
          )
        }
      }
    }

    // F -- a percentage is only meaningful between comparable quantities.
    if (d.kind === 'percentOf') {
      const nu = unitOf.get(d.numerator)
      const de = unitOf.get(d.denominator)
      if (nu !== undefined && de !== undefined && nu !== de) {
        fail(
          `derived field "${f.key}" takes a percentage of "${d.numerator}" (${nu}) over ` +
            `"${d.denominator}" (${de}). A ratio between different units is not a ` +
            'percentage, and this one is judged by fn.evaluate_tolerance.'
        )
      }
      if (nu === 'sku' || de === 'sku') {
        fail(
          `derived field "${f.key}" takes a percentage involving a SKU selection. ` +
            'A SKU is an identity, not a quantity.'
        )
      }
    }
  }

  // -------------------------------------------------------------------------
  // Every parameter must be consumed
  // -------------------------------------------------------------------------
  //
  // A PARAMETER is an operator-supplied field that names no balance side: it
  // exists only to feed a derivation. If nothing consumes it, the operator is
  // being asked for a number that goes nowhere -- which at the pipe mill means
  // typing a piece count while the output weight is computed from something
  // else entirely, and the card still balances.
  // The cardinality count is consumed by the ENGINE, not by a derivation: it
  // decides how many output lots get minted.
  //
  // D -- ONLY when cardinality is actually 'many'. Adding it unconditionally
  // let a 'one' config name any field as its count and have that field escape
  // the parameter check below, while the count itself was never read by
  // anything. A bypass of a working guard is worse than a missing guard: the
  // guard still looks present, so review moves on.
  if (config.outputCardinality === 'many' && config.cardinalityCountField !== undefined) {
    consumed.add(config.cardinalityCountField)
  }
  if (config.outputCardinality === 'one' && config.cardinalityCountField !== undefined) {
    fail(
      `cardinalityCountField "${config.cardinalityCountField}" is set but ` +
        'outputCardinality is "one". Nothing reads it, and naming it here would ' +
        'exempt that field from the parameter check.'
    )
  }

  // A field the operator records ONTO THE OUTPUT LOT is consumed — by the lot.
  //
  // Rolling's thickness-after is the case this exists for. It sits on no side of
  // the balance and feeds no derivation on THIS card, and by the letter of the
  // rule below that makes it a number nobody reads. It is read constantly: it
  // becomes lot.thickness_mm, and slitting and the pipe mill read it from there
  // rather than from the coil's GRN — the chain rule §2 states for width.
  //
  // Marked explicitly rather than exempting anything without a `side`, because
  // the rule this narrows is a good one: a value an operator types that nothing
  // reads is a value that will be wrong and never noticed.
  for (const f of config.enteredFields) {
    if (f.carriesToOutputLot === true) consumed.add(f.key)
  }

  for (const f of operatorFields) {
    if (f.side === undefined && !consumed.has(f.key)) {
      fail(
        `field "${f.key}" declares no balance side and is consumed by no derivation. ` +
          'It is therefore a value the operator types that nothing reads. Either give ' +
          'it a `side`, or name it in the `inputs` of the derivation it feeds.'
      )
    }
  }

  // -------------------------------------------------------------------------
  // The calc.* boundary
  // -------------------------------------------------------------------------
  //
  // A residual balances BY CONSTRUCTION, so declaring one where a formula
  // exists produces a card that always balances and is always wrong. Only the
  // two processes whose residual genuinely has no formula may declare it.
  // The ban is on a residual OUTPUT, not on residuals generally. Scrap is
  // legitimately the remainder everywhere -- fn.derive_outputs computes side
  // trim and mill scrap exactly that way. What must never be a residual is the
  // OUTPUT of a stage that has a formula for it: that output would balance by
  // construction and be silently wrong.
  //
  // Only pickling and rolling may derive their output as a remainder, because
  // neither has a §5 formula for it: pickling weighs its output, and rolling's
  // is input minus crop.
  // -------------------------------------------------------------------------
  // Cardinality
  // -------------------------------------------------------------------------
  //
  // 'many' must survive 37 outputs (the 10x10 @ 16G case across a 1250 mm
  // coil). The operator enters the COUNT; the engine derives the lots. A config
  // that forgot to say which field carries the count would fall back to
  // rendering one row per output, which is the scroll §8 forbids.
  if (config.outputCardinality === 'many') {
    const countField = config.cardinalityCountField
    if (countField === undefined) {
      fail(
        'outputCardinality is "many" but cardinalityCountField is not set. ' +
          'The operator enters the COUNT of outputs, never the outputs themselves — ' +
          'up to 37 of them, which is a scroll on a 64px-target screen.'
      )
    }
    const countSpec = config.enteredFields.find((f) => f.key === countField)
    if (keys.get(countField) !== 'entered' || (countSpec?.from ?? 'operator') !== 'operator') {
      fail(
        `cardinalityCountField "${countField}" must be an ENTERED ` +
          'field — the count is the one thing the operator types.'
      )
    }
  }

  // -------------------------------------------------------------------------
  // Tolerance
  // -------------------------------------------------------------------------
  // E -- qualityChecks[].specField was unvalidated while the parallel
  // tolerance.actualPctField was checked. A quality check measuring against a
  // field that does not exist compares a reading to nothing and passes.
  for (const q of config.qualityChecks) {
    if (!keys.has(q.specField)) {
      fail(
        `quality check "${q.key}" measures against unknown field "${q.specField}". ` +
          'It would compare a reading to nothing and report a pass.'
      )
    }
  }

  if (config.tolerance !== null) {
    const t = config.tolerance
    if (keys.get(t.actualPctField) !== 'derived') {
      fail(
        `tolerance.actualPctField "${t.actualPctField}" must be a DERIVED field. ` +
          'A tolerance judged on a number the operator typed judges nothing.'
      )
    }
    if (t.processType !== p) {
      fail(`tolerance.processType is "${t.processType}" but the config is for "${p}".`)
    }
  }

  return config
}
