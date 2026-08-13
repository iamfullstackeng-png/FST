import { calc } from '@/shared/calc'

import type { JobCardConfig } from './types'

/**
 * Client-side derivation for the live readout.
 *
 * ---------------------------------------------------------------------------
 * DISPLAY ONLY. THE SERVER RECOMPUTES ON SAVE.
 * ---------------------------------------------------------------------------
 *
 * SYSTEM_DESIGN §3: "The client may duplicate it for UX, never own it." Nothing
 * this function returns is ever sent to the server — `fn.derive_outputs`
 * overwrites every derived weight from calc.* inside the same trigger that
 * asserts the balance (M03). What is computed here exists so the operator sees
 * the consequence of their entry BEFORE committing it, which §8 calls the single
 * most valuable interaction in the system.
 *
 * If this and Postgres ever disagree, Postgres is right and this is the bug.
 */

/** A derived value that has not become computable yet. Renders as an em dash. */
export type DerivedValue = number | null

/**
 * What this pass could not compute, and why.
 *
 * The calc.* mirror THROWS on an impossible input -- `widthSplit` refuses to
 * widen a coil, `millOutput` refuses a negative count -- and that is right: it
 * mirrors Postgres, where those are genuine errors and the card must not close.
 *
 * But it is also called on EVERY KEYSTROKE for the live readout, where an
 * impossible value is not an error, it is a number the operator has not finished
 * typing. Letting the throw escape took the whole operator screen down to a
 * React error page: an operator cutting a 620 mm coil typed a weight into the
 * width field out of habit, and the tablet died mid-shift with a stack trace on
 * it.
 *
 * So the throw is caught here and turned into a REASON. The field renders its em
 * dash, exactly as the docstring below promises, and the screen has something
 * true to tell the operator instead of a blank.
 */
export interface DerivationProblem {
  /** The field that could not be computed. */
  key: string
  /** The calc mirror's own message. Already written for a human. */
  message: string
}

export interface DeriveResult {
  values: Record<string, DerivedValue>
  /** Empty when everything resolved. Never a reason to stop rendering. */
  problems: DerivationProblem[]
}

export interface DeriveInput {
  config: JobCardConfig
  /** Every field's current value, keyed by field key. */
  values: Record<string, number | null>
}

/**
 * The balance identity, SYSTEM_DESIGN §1:
 *
 *     input = output + scrap + loss
 *
 * A residual is whichever side is missing, computed from the other two. It is
 * why exactly one residual is permitted per config: one equation resolves one
 * unknown.
 */
function residualOf(
  side: 'input' | 'output' | 'scrap',
  sums: { input: DerivedValue; output: DerivedValue; scrap: DerivedValue }
): DerivedValue {
  const { input, output, scrap } = sums
  if (side === 'scrap') {
    if (input === null || output === null) return null
    return input - output
  }
  if (side === 'output') {
    if (input === null || scrap === null) return null
    return input - scrap
  }
  // 'input' is rejected at config load — the input is a weighed fact, never a
  // remainder. Unreachable, and returning null rather than a number keeps it
  // that way if the guard is ever weakened.
  return null
}

/**
 * Computes every derived field for the current entry.
 *
 * Returns `null` for anything not yet computable. That is the binding em-dash
 * rule from M05: `null` means "no reading yet" and `0` means "computed, and it
 * was nothing". On a system whose purpose is that weights balance, rendering
 * the first as the second would let an operator approve a card believing a
 * weight was captured.
 */
export function deriveFields({ config, values }: DeriveInput): DeriveResult {
  const out: Record<string, DerivedValue> = {}
  const problems: DerivationProblem[] = []

  // Sum each balance side over the fields that declare it. Entered fields
  // contribute what the operator typed or the lot supplied; derived fields
  // contribute once computed, which is why residuals resolve after this.
  // ---------------------------------------------------------------------------
  // A SIDE CAN BE FED BY A FORMULA, NOT ONLY BY WHAT WAS TYPED
  // ---------------------------------------------------------------------------
  //
  // This summed ENTERED fields only, on the reasoning that a derived field on a
  // side is the thing about to be computed from that side's sum -- true for a
  // residual, and false for a formula.
  //
  // Three of the five configs put a FORMULA on the output side: the HR cutter
  // and slitting derive it from the width ratio, the pipe mill from a piece
  // count. For all three the output sum came out null, so the scrap residual
  // never resolved and the operator watched the loss row sit at an em dash while
  // the server computed 80 kg of trim perfectly well.
  //
  // Formula results ARE available by the time a residual is evaluated, because
  // derivedFields are walked in declaration order and every config declares its
  // formula before the residual that consumes it. Circularity is impossible for
  // a different reason: define-config permits at most one residual per config,
  // so no residual can ever feed another.
  const sideSum = (side: 'input' | 'output' | 'scrap'): DerivedValue => {
    const entered = config.enteredFields.filter((f) => f.side === side)
    const computed = config.derivedFields.filter(
      (f) => f.side === side && f.derivation.kind !== 'residual'
    )
    if (entered.length === 0 && computed.length === 0) return null

    let total = 0
    for (const f of entered) {
      const v = values[f.key]
      if (v === null || v === undefined) return null
      total += v
    }
    for (const f of computed) {
      // Read from `out`, which holds this pass's formula results.
      const v = out[f.key]
      if (v === null || v === undefined) return null
      total += v
    }
    return total
  }

  for (const f of config.derivedFields) {
    const d = f.derivation

    if (d.kind === 'residual') {
      // Recomputed here rather than once up front: a formula earlier in the list
      // may have supplied the very side this residual subtracts from.
      out[f.key] = residualOf(d.of, {
        input: sideSum('input'),
        output: sideSum('output'),
        scrap: sideSum('scrap'),
      })
      continue
    }

    if (d.kind === 'percentOf') {
      const numerator = out[d.numerator] ?? values[d.numerator] ?? null
      const denominator = out[d.denominator] ?? values[d.denominator] ?? null
      // A zero denominator is not an error to show an operator mid-entry; it is
      // simply not yet a percentage.
      out[f.key] =
        numerator === null || denominator === null || denominator === 0
          ? null
          : (numerator / denominator) * 100
      continue
    }

    // Formula derivations go through the M02 mirror, never hand-rolled
    // arithmetic. See the calc.* boundary note in types.ts: pickling and
    // rolling residuals have no formula; everything else does, and must call it.
    const read = (key: string): number | null => out[key] ?? values[key] ?? null

    // A calc.* throw is "not computable yet" on this path, never a crash. See
    // DerivationProblem above for why the mirror is right to throw and this is
    // right to catch.
    try {
      if (d.formula === 'widthSplit') {
        out[f.key] = calc.widthSplit(
          read(d.inputs.inputKg),
          read(d.inputs.inputWidthMm),
          read(d.inputs.targetWidthMm)
        )
      } else if (d.formula === 'millOutput') {
        out[f.key] = calc.millOutput(
          read(d.inputs.pieces),
          read(d.inputs.cutLengthM),
          read(d.inputs.kgPerM)
        )
      } else {
        // -------------------------------------------------------------------
        // `coilLength` IS THE LAST ARM, and it is deliberately a bare `else`.
        // -------------------------------------------------------------------
        //
        // There used to be a `stripWidth` arm below this one, reached by an
        // untyped `else`. Item 5 gave slitting a typed strip width — the
        // operator sets the knives, so the width is a fact about the machine
        // rather than a consequence of a product choice — and nothing has
        // referenced that derivation since. It survived as a branch that
        // looked live: exhaustive, commented, and unreachable.
        //
        // That is the third dead derivation this codebase has produced, after
        // the pipe mill's (a loop over rows nothing inserted) and the
        // receipt's (a case arm for a card type that is never created). Two
        // were found by audit rather than by failure. So this arm is now the
        // TYPED remainder: `d.formula` narrows to 'coilLength' here, and
        // adding a formula to DerivationKind without handling it becomes a
        // compile error rather than a silent fall-through into someone else's
        // branch.
        out[f.key] = calc.coilLength(
          read(d.inputs.kg),
          read(d.inputs.thicknessMm),
          read(d.inputs.widthMm)
        )
      }
    } catch (cause: unknown) {
      out[f.key] = null
      problems.push({
        key: f.key,
        message: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }

  return { values: out, problems }
}
