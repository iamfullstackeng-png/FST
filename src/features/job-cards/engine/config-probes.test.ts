/**
 * Config-shape probes.
 *
 * Written by the reviewer, not by the author of the validator: the person who
 * wrote a check is the worst person to test whether it holds, because they test
 * the check they believe they wrote. That division stands for the rest of the
 * project.
 *
 * Every config below was ACCEPTED by the shape as it stood on 7 August and must
 * be REJECTED now. They are not hypotheticals — each one produces a job card
 * that balances, renders and approves while having computed something nobody
 * measured.
 *
 * ---------------------------------------------------------------------------
 * WHY THESE CAST RATHER THAN USE @ts-expect-error
 * ---------------------------------------------------------------------------
 *
 * @ts-expect-error is specifically prone to vacuity: it reports success when it
 * has nothing to catch, by design. TypeScript also widens shapes inside object
 * literals passed to a function, so a discriminated union may quietly fail to
 * apply and the directive passes while proving nothing — which is exactly how
 * one of these probes went green the first time.
 *
 * Casting through `unknown` sends every probe to the RUNTIME validator, which
 * is the thing under test. Where the compiler is the real guard, the probe says
 * so and names the error code that was observed.
 */

import { describe, expect, it } from 'vitest'

import { defineJobCardConfig } from './define-config'
import type { JobCardConfig } from './types'

/**
 * Asserts the validator refuses this config, and returns its complaint.
 *
 * Callers must match the SPECIFIC guard they are probing, never merely that
 * something threw. Two probes in the first version of this file passed while
 * exercising nothing: O was rejected by the unit check before anything looked
 * for a cycle, and B by the derive-a-side check before anything looked for an
 * output. A loose pattern turns a probe into a test that the validator is
 * unhappy, which it can be for any reason at all.
 */
function expectRejected(config: unknown): string {
  let message: string | null = null
  try {
    defineJobCardConfig(config as JobCardConfig)
  } catch (error) {
    message = error instanceof Error ? error.message : String(error)
  }
  expect(message, 'config was ACCEPTED; it must be rejected').not.toBeNull()
  return message ?? ''
}

const base = {
  inputLotType: 'coil',
  outputLotType: 'coil',
  outputCardinality: 'one',
  scrapCategories: [],
  tolerance: null,
  qualityChecks: [],
}

const INPUT = { key: 'in_kg', from: 'lot', labelKey: 'x', side: 'input', unit: 'kg', precision: 3 }
const OUTPUT = { key: 'out_kg', labelKey: 'x', side: 'output', unit: 'kg', precision: 3 }
const SCRAP_RESIDUAL = {
  key: 'scrap_kg',
  labelKey: 'x',
  side: 'scrap',
  unit: 'kg',
  precision: 3,
  derivation: { kind: 'residual', of: 'scrap' },
}

describe('the balance rule cannot be declared away', () => {
  it('H. rejects a config that derives NO side at all', () => {
    // The stated invariant, unenforced until 8 August. "Enter two, derive the
    // third" needs a third: input and output entered with scrap simply ABSENT
    // used to pass, and nothing was computed by anyone.
    expect(
      expectRejected({
        ...base,
        processType: 'pickling',
        enteredFields: [INPUT, OUTPUT],
        derivedFields: [],
      })
    ).toMatch(/no balance side is derived/)
  })

  it('B. rejects a config with no output side, entered or derived', () => {
    // Balances happily as input = scrap + loss, mints no output lot, and the
    // genealogy chain M08 exists to guarantee dead-ends there silently.
    //
    // Scrap is DERIVED here on purpose. The first version of this probe left
    // derivedFields empty, so H fired first and the output guard was never
    // reached -- the probe passed without exercising the thing it names. Same
    // property as O. Satisfying H is what isolates B.
    expect(
      expectRejected({
        ...base,
        processType: 'pickling',
        enteredFields: [INPUT, { key: 'typed', labelKey: 'x', unit: 'kg', precision: 3 }],
        derivedFields: [SCRAP_RESIDUAL],
      })
    ).toMatch(/no output side is declared/)
  })

  it('A. rejects the INPUT side derived as a residual', () => {
    // The input is a weighed fact about steel that arrived. As a remainder it
    // becomes whatever makes the other two agree, so the card can never fail.
    expect(
      expectRejected({
        ...base,
        processType: 'slitting',
        enteredFields: [OUTPUT],
        derivedFields: [
          {
            key: 'in_kg',
            labelKey: 'x',
            side: 'input',
            unit: 'kg',
            precision: 3,
            derivation: { kind: 'residual', of: 'input' },
          },
        ],
      })
    ).toMatch(/derives the INPUT side as a residual/)
  })

  it('I. rejects two residuals — one equation cannot resolve two unknowns', () => {
    expect(
      expectRejected({
        ...base,
        processType: 'pickling',
        enteredFields: [INPUT, { key: 'typed', labelKey: 'x', unit: 'kg', precision: 3 }],
        derivedFields: [
          {
            key: 'out_kg',
            labelKey: 'x',
            side: 'output',
            unit: 'kg',
            precision: 3,
            derivation: { kind: 'residual', of: 'output' },
          },
          SCRAP_RESIDUAL,
          {
            key: 'pct',
            labelKey: 'x',
            unit: 'percent',
            precision: 2,
            derivation: { kind: 'percentOf', numerator: 'typed', denominator: 'in_kg' },
          },
        ],
      })
    ).toMatch(/2 residual derivations/)
  })
})

describe('a value the operator types must be read by something', () => {
  it('D. rejects cardinalityCountField laundering an unconsumed parameter', () => {
    // The count field was added to `consumed` unconditionally, so a config with
    // cardinality 'one' could name any field and that field escaped the
    // must-be-consumed rule. A bypass of a working guard is worse than a
    // missing one: the guard still looks present.
    expect(
      expectRejected({
        ...base,
        processType: 'pickling',
        cardinalityCountField: 'orphan',
        enteredFields: [
          INPUT,
          OUTPUT,
          { key: 'orphan', control: 'select', labelKey: 'x', unit: 'pieces', precision: 0 },
        ],
        derivedFields: [SCRAP_RESIDUAL],
      })
    ).toMatch(/cardinalityCountField "orphan" is set but outputCardinality is "one"/)
  })
})

describe('a derivation cannot reference what does not exist or itself', () => {
  it('J. rejects a derivation that consumes its own output', () => {
    expect(
      expectRejected({
        ...base,
        processType: 'pickling',
        enteredFields: [INPUT, OUTPUT],
        derivedFields: [
          SCRAP_RESIDUAL,
          {
            key: 'pct',
            labelKey: 'x',
            unit: 'percent',
            precision: 2,
            derivation: { kind: 'percentOf', numerator: 'pct', denominator: 'in_kg' },
          },
        ],
      })
    ).toMatch(/references ITSELF in slot "numerator"/)
  })

  it('E. rejects a quality check measuring a field that does not exist', () => {
    // tolerance.actualPctField was validated; the parallel field on
    // qualityChecks was not. M13 writes these.
    expect(
      expectRejected({
        ...base,
        processType: 'pickling',
        enteredFields: [INPUT, OUTPUT],
        derivedFields: [SCRAP_RESIDUAL],
        qualityChecks: [{ key: 'thickness', labelKey: 'x', specField: 'no_such_field' }],
      })
    ).toMatch(/measures against unknown field "no_such_field"/)
  })

  it('F. rejects a percentage taken across incompatible units', () => {
    expect(
      expectRejected({
        ...base,
        processType: 'pickling',
        enteredFields: [
          INPUT,
          OUTPUT,
          { key: 'sku', control: 'select', labelKey: 'x', unit: 'sku', precision: 0 },
        ],
        derivedFields: [
          SCRAP_RESIDUAL,
          {
            key: 'nonsense_pct',
            labelKey: 'x',
            unit: 'percent',
            precision: 2,
            derivation: { kind: 'percentOf', numerator: 'in_kg', denominator: 'sku' },
          },
        ],
      })
    ).toMatch(/A ratio between different units is not a percentage/)
  })
})

describe('C. formula arity is closed by the compiler, not the validator', () => {
  it('is documented here because the runtime validator still accepts it', () => {
    // A real config supplying one of millOutput's three named slots fails to
    // compile — verified as TS2739, "Type '{ pieces: string; }' is missing the
    // following properties: cutLengthM, kgPerM". That is the stronger guard:
    // the shape makes it unwriteable rather than merely rejected.
    //
    // It is worth knowing WHERE the guard lives. defineJobCardConfig is
    // described as the load-time gate, and on this one it is not — a config
    // arriving as data rather than as TypeScript (M18 makes tolerance bands
    // editable without a deploy; if configs ever follow) would pass it. Not a
    // defect today. A boundary condition, recorded so it is not rediscovered.
    let accepted = false
    try {
      defineJobCardConfig({
        ...base,
        processType: 'pipe_mill',
        enteredFields: [INPUT, { key: 'pieces', labelKey: 'x', unit: 'pieces', precision: 0 }],
        derivedFields: [
          {
            key: 'o',
            labelKey: 'x',
            side: 'output',
            unit: 'kg',
            precision: 3,
            derivation: { kind: 'formula', formula: 'millOutput', inputs: { pieces: 'pieces' } },
          },
          SCRAP_RESIDUAL,
        ],
      } as unknown as JobCardConfig)
      accepted = true
    } catch {
      accepted = false
    }
    // Asserted as it actually is. If someone later closes this in the
    // validator, this test fails and gets promoted into the block above --
    // which is the point of writing down what is true rather than what is
    // hoped.
    expect(accepted).toBe(true)
  })
})

/**
 * OPEN. Each of these is ACCEPTED today.
 *
 * Asserted as it actually is, not as it should be, so the suite stays green and
 * closing one turns this file red — which is the prompt to promote it into the
 * blocks above. A skipped test records an intention; this records a fact.
 */
describe('OPEN — accepted today, must be closed before M11', () => {
  function expectAccepted(config: unknown): void {
    expect(() => defineJobCardConfig(config as JobCardConfig)).not.toThrow()
  }

  it('O. an indirect cycle is caught only when the units happen to differ', () => {
    // The first version of this probe passed, and passed for the wrong reason:
    // the unit check rejected percent-over-kg before anything looked for a
    // cycle. Same units, same cycle, accepted. A test that passes incidentally
    // is the vacuity class in the probe itself.
    expectAccepted({
      ...base,
      processType: 'pickling',
      enteredFields: [INPUT, OUTPUT],
      derivedFields: [
        SCRAP_RESIDUAL,
        {
          key: 'a',
          labelKey: 'x',
          unit: 'kg',
          precision: 3,
          derivation: { kind: 'percentOf', numerator: 'b', denominator: 'in_kg' },
        },
        {
          key: 'b',
          labelKey: 'x',
          unit: 'kg',
          precision: 3,
          derivation: { kind: 'percentOf', numerator: 'a', denominator: 'in_kg' },
        },
      ],
    })
  })

  it('K. `side` and `residual.of` may disagree — two declarations of one fact', () => {
    // The second-source-of-truth pattern that `role` was rejected for,
    // reintroduced inside DerivationKind. The field says it carries scrap; the
    // derivation says it computes the output remainder. The engine picks one
    // and the other is decorative.
    expectAccepted({
      ...base,
      processType: 'pickling',
      enteredFields: [INPUT, OUTPUT],
      derivedFields: [
        {
          key: 'scrap_kg',
          labelKey: 'x',
          side: 'scrap',
          unit: 'kg',
          precision: 3,
          derivation: { kind: 'residual', of: 'output' },
        },
      ],
    })
  })

  it('L. widthSplit may take the same width for input and target', () => {
    // widthSplit(kg, W, W) returns the whole input weight: output equals input,
    // the scrap residual is zero, and the card balances by construction. Units
    // cannot see it because both slots are mm — so the unit check that closed F
    // is structurally unable to close this.
    //
    // Target width equal to input width also means no width change, at the two
    // stages that exist to change it.
    expectAccepted({
      ...base,
      processType: 'hr_cutter',
      enteredFields: [INPUT, { key: 'w_mm', labelKey: 'x', unit: 'mm', precision: 2 }],
      derivedFields: [
        {
          key: 'out_kg',
          labelKey: 'x',
          side: 'output',
          unit: 'kg',
          precision: 3,
          derivation: {
            kind: 'formula',
            formula: 'widthSplit',
            inputs: { inputKg: 'in_kg', inputWidthMm: 'w_mm', targetWidthMm: 'w_mm' },
          },
        },
        SCRAP_RESIDUAL,
      ],
    })
  })

  it('M. a balance side may be carried by a field that is not a mass', () => {
    // input = output + scrap + loss is an equation in kilograms. A percentage
    // summed into it is not wrong by a little.
    expectAccepted({
      ...base,
      processType: 'pickling',
      enteredFields: [
        INPUT,
        { key: 'out_pct', labelKey: 'x', side: 'output', unit: 'percent', precision: 2 },
      ],
      derivedFields: [SCRAP_RESIDUAL],
    })
  })

  it('N. tolerance may judge a weight as though it were a percentage', () => {
    // actualPctField is checked to be DERIVED and not to be a PERCENTAGE. The
    // pickling bands are 1.0-5.0; a 120 kg scale loss against them reads
    // approval_required always, and a 0.4 kg one reads ok. Wrong in both
    // directions, and the field name says Pct.
    expectAccepted({
      ...base,
      processType: 'pickling',
      enteredFields: [INPUT, OUTPUT],
      derivedFields: [SCRAP_RESIDUAL],
      tolerance: {
        processType: 'pickling',
        conditionKey: 'rust_condition',
        actualPctField: 'scrap_kg',
      },
    })
  })

  it('P. percentOf may take a field over itself — always 100%', () => {
    expectAccepted({
      ...base,
      processType: 'pickling',
      enteredFields: [INPUT, OUTPUT],
      derivedFields: [
        SCRAP_RESIDUAL,
        {
          key: 'pct',
          labelKey: 'x',
          unit: 'percent',
          precision: 2,
          derivation: { kind: 'percentOf', numerator: 'in_kg', denominator: 'in_kg' },
        },
      ],
    })
  })
})
