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

  // Counted over operator-typed fields only. A card whose every value comes
  // from the lot asks the operator nothing and records nothing.
  const operatorFields = config.enteredFields.filter((f) => (f.from ?? 'operator') === 'operator')
  if (operatorFields.length === 0) {
    fail('no operator-entered fields. A job card the operator cannot fill in is not a job card.')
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
  for (const f of config.derivedFields) {
    const d = f.derivation
    if (d.kind === 'percentOf') {
      for (const ref of [d.numerator, d.denominator]) {
        if (!keys.has(ref)) {
          fail(`derived field "${f.key}" references unknown field "${ref}".`)
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // The calc.* boundary
  // -------------------------------------------------------------------------
  //
  // A residual balances BY CONSTRUCTION, so declaring one where a formula
  // exists produces a card that always balances and is always wrong. Only the
  // two processes whose residual genuinely has no formula may declare it.
  const RESIDUAL_ALLOWED: string[] = ['pickling', 'rolling']
  for (const f of config.derivedFields) {
    if (f.derivation.kind === 'residual' && !RESIDUAL_ALLOWED.includes(p)) {
      fail(
        `derived field "${f.key}" uses kind "residual", which is only valid for ` +
          `pickling and rolling — their scale loss and crop have no formula. ` +
          `"${p}" has an exact SYSTEM_DESIGN §5 formula and must declare ` +
          `kind "formula". A residual would balance by construction and be ` +
          `silently wrong; parity.test.ts would not catch it, because it ` +
          `compares calc.* against Postgres calc.*, not against a config that ` +
          `declined to call one.`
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
