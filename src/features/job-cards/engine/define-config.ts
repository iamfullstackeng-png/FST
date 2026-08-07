import { JobCardConfigError, type BalanceSide, type JobCardConfig } from './types'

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
  if (ALL.every((s) => enteredSides.has(s))) {
    fail(
      'input, output AND scrap are all declared as entered fields. ' +
        'The balance rule (SYSTEM_DESIGN §1) requires that at least one side be ' +
        'derived and locked, or an operator can satisfy it by choosing three ' +
        'compatible numbers. Move one side to derivedFields.'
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
  const keypadFields = operatorFields.filter((f) => (f.control ?? 'keypad') === 'keypad')
  if (keypadFields.length > 1) {
    fail(
      `${String(keypadFields.length)} keypad fields (${keypadFields.map((f) => f.key).join(', ')}). ` +
        'SYSTEM_DESIGN §8 principle 1 allows ONE number per operator screen — if a ' +
        'second value is needed it is a selection or a scan, not a second keypad.'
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
  const consumed = new Set<string>()
  for (const f of config.derivedFields) {
    const d = f.derivation
    const refs =
      d.kind === 'percentOf' ? [d.numerator, d.denominator] : d.kind === 'formula' ? d.inputs : []
    for (const ref of refs) {
      if (!keys.has(ref)) {
        fail(`derived field "${f.key}" references unknown field "${ref}".`)
      }
      consumed.add(ref)
    }
    if (d.kind === 'formula' && d.inputs.length === 0) {
      fail(
        `derived field "${f.key}" uses formula "${d.formula}" but declares no inputs. ` +
          'A formula with nothing feeding it computes from whatever the engine happened to have.'
      )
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
  // decides how many output lots get minted. Without this it looked like a
  // value nothing reads, which is how the slitting probe first failed.
  if (config.cardinalityCountField !== undefined) consumed.add(config.cardinalityCountField)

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
