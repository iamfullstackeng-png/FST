import { describe, expect, it } from 'vitest'

import { defineJobCardConfig } from './define-config'
import { JobCardConfigError, type DerivationKind, type JobCardConfig } from './types'

/**
 * M10 acceptance item 3 — "A config declaring input, output AND scrap as
 * entered throws at LOAD time."
 *
 * These are the tests that protect M11. Five more configs get written against
 * this shape in week 5, and a rule that only fires at runtime fires on a wall
 * tablet mid-shift, weeks after the config was written and by which time
 * nobody remembers why. Throwing while the module graph evaluates means the
 * app does not start at all.
 */

const base: JobCardConfig = {
  processType: 'pickling',
  inputLotType: 'coil',
  outputLotType: 'coil',
  outputCardinality: 'one',
  enteredFields: [
    { key: 'weight_out_kg', labelKey: 'x', side: 'output', unit: 'kg', precision: 3 },
  ],
  derivedFields: [
    {
      key: 'scale_loss_kg',
      labelKey: 'x',
      side: 'scrap',
      unit: 'kg',
      precision: 3,
      derivation: { kind: 'residual', of: 'scrap' },
    },
  ],
  scrapCategories: [],
  tolerance: null,
  qualityChecks: [],
}

describe('ENTER TWO, DERIVE THE THIRD', () => {
  it('THROWS when input, output and scrap are all entered', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          { key: 'in_kg', labelKey: 'x', side: 'input', unit: 'kg', precision: 3 },
          { key: 'out_kg', labelKey: 'x', side: 'output', unit: 'kg', precision: 3 },
          { key: 'scrap_kg', labelKey: 'x', side: 'scrap', unit: 'kg', precision: 3 },
        ],
        derivedFields: [],
      })
    ).toThrow(JobCardConfigError)
  })

  it('the message says what to do, not just what is wrong', () => {
    let message = ''
    try {
      defineJobCardConfig({
        ...base,
        enteredFields: [
          { key: 'in_kg', labelKey: 'x', side: 'input', unit: 'kg', precision: 3 },
          { key: 'out_kg', labelKey: 'x', side: 'output', unit: 'kg', precision: 3 },
          { key: 'scrap_kg', labelKey: 'x', side: 'scrap', unit: 'kg', precision: 3 },
        ],
        derivedFields: [],
      })
    } catch (e: unknown) {
      message = e instanceof Error ? e.message : String(e)
    }
    expect(message).toContain('Move one side to derivedFields')
    expect(message).toContain('pickling')
  })

  it('THROWS when a side is both entered and derived', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [{ key: 'out_kg', labelKey: 'x', side: 'output', unit: 'kg', precision: 3 }],
        derivedFields: [
          {
            key: 'out_derived',
            labelKey: 'x',
            side: 'output',
            unit: 'kg',
            precision: 3,
            derivation: { kind: 'residual', of: 'output' },
          },
        ],
      })
    ).toThrow(/BOTH entered and derived/)
  })

  it('accepts two entered and one derived', () => {
    expect(() => defineJobCardConfig(base)).not.toThrow()
  })
})

describe('the calc.* boundary', () => {
  it('allows a residual for pickling and rolling', () => {
    expect(() => defineJobCardConfig(base)).not.toThrow()
    expect(() => defineJobCardConfig({ ...base, processType: 'rolling' })).not.toThrow()
  })

  // The precedent guard. A residual balances BY CONSTRUCTION, so a config that
  // declares one where a formula exists is always balanced and always wrong.
  it.each(['hr_cutter', 'slitting', 'pipe_mill'] as const)(
    'THROWS when %s derives its OUTPUT as a residual',
    (processType) => {
      expect(() =>
        defineJobCardConfig({
          ...base,
          processType,
          enteredFields: [
            {
              key: 'input_kg',
              from: 'lot',
              labelKey: 'x',
              side: 'input',
              unit: 'kg',
              precision: 3,
            },
            { key: 'scrap_kg', labelKey: 'x', side: 'scrap', unit: 'kg', precision: 3 },
          ],
          derivedFields: [
            {
              key: 'output_kg',
              labelKey: 'x',
              side: 'output',
              unit: 'kg',
              precision: 3,
              derivation: { kind: 'residual', of: 'output' },
            },
          ],
        })
      ).toThrow(/derives the OUTPUT side as a residual/)
    }
  )

  // A residual SCRAP is what side trim and mill scrap genuinely are, and is
  // what fn.derive_outputs computes. It must stay legal for every process.
  it.each(['hr_cutter', 'slitting', 'pipe_mill'] as const)(
    'ALLOWS %s to derive its SCRAP as a residual',
    (processType) => {
      expect(() => defineJobCardConfig({ ...base, processType })).not.toThrow()
    }
  )
})

describe('outputCardinality "many"', () => {
  it('THROWS when the count field is missing', () => {
    expect(() => defineJobCardConfig({ ...base, outputCardinality: 'many' })).toThrow(
      /cardinalityCountField is not set/
    )
  })

  it('THROWS when the count field is derived rather than entered', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        outputCardinality: 'many',
        cardinalityCountField: 'scale_loss_kg',
      })
    ).toThrow(/must be an ENTERED field/)
  })

  it('accepts an entered count field', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        processType: 'rolling',
        outputCardinality: 'many',
        enteredFields: [
          { key: 'in_kg', from: 'lot', labelKey: 'x', side: 'input', unit: 'kg', precision: 3 },
          { key: 'out_kg', from: 'lot', labelKey: 'x', side: 'output', unit: 'kg', precision: 3 },
          { key: 'strip_count', labelKey: 'x', control: 'keypad', unit: 'pieces', precision: 0 },
        ],
        derivedFields: [
          {
            key: 'trim_kg',
            labelKey: 'x',
            side: 'scrap',
            unit: 'kg',
            precision: 3,
            derivation: { kind: 'residual', of: 'scrap' },
          },
        ],
        cardinalityCountField: 'strip_count',
      })
    ).not.toThrow()
  })
})

describe('one number at a time', () => {
  it('THROWS on two keypad fields when the config has not asked for them', () => {
    // The rule is unchanged for a stage that just grew a second number by
    // accident. What changed is that a stage can now say it means it.
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          ...base.enteredFields,
          {
            // A CARRIED field, not a second scrap side: `base` already derives
            // scrap as the residual, and declaring it entered too would fail the
            // enter-two-derive-the-third rule instead of the keypad rule this
            // test is about.
            key: 'second_number',
            labelKey: 'x',
            control: 'keypad',
            unit: 'mm',
            precision: 2,
            carriesToOutputLot: true,
          },
        ],
      })
    ).toThrow(/without multiEntry/)
  })

  // Items 4 and 5. Rolling weighs the coil AND reads the gauge; slitting states
  // a width AND a count. Both are two numbers from one pass, and the screen
  // gives them one keypad with the fields as chips — which is what §8
  // principle 1 is actually protecting.
  it('ALLOWS two when the config declares multiEntry', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        multiEntry: true,
        enteredFields: [
          ...base.enteredFields,
          {
            // A CARRIED field, not a second scrap side: `base` already derives
            // scrap as the residual, and declaring it entered too would fail the
            // enter-two-derive-the-third rule instead of the keypad rule this
            // test is about.
            key: 'second_number',
            labelKey: 'x',
            control: 'keypad',
            unit: 'mm',
            precision: 2,
            carriesToOutputLot: true,
          },
        ],
      })
    ).not.toThrow()
  })

  // Two is the ceiling. A third is the grid of boxes the rule exists to stop,
  // and multiEntry must not become a way to opt out of the rule entirely.
  it('THROWS on three keypad fields even with multiEntry', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        multiEntry: true,
        enteredFields: [
          ...base.enteredFields,
          { key: 'n2', labelKey: 'x', control: 'keypad', unit: 'mm', precision: 2, carriesToOutputLot: true },
          {
            key: 'n3',
            labelKey: 'x',
            control: 'keypad',
            unit: 'mm',
            precision: 2,
            carriesToOutputLot: true,
          },
        ],
      })
    ).toThrow(/Two is the most/)
  })

  // The pipe mill needs a SKU and a count. A select is not a keypad, so the
  // rule does not bite -- counting selections would have banned a screen §8
  // allows.
  //
  // The fixture used to derive a width from the SKU via a `stripWidth` formula.
  // That derivation was removed when slitting started taking a typed width, so
  // the SKU is now recorded straight onto the output lot, which is what the mill
  // actually does with it.
  it('ALLOWS a selection alongside the one keypad field', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          ...base.enteredFields,
          {
            key: 'sku_id',
            labelKey: 'x',
            control: 'select',
            unit: 'sku',
            precision: 0,
            carriesToOutputLot: true,
          },
        ],
      })
    ).not.toThrow()
  })

  it('THROWS when an operator field feeds nothing', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          ...base.enteredFields,
          { key: 'orphan', labelKey: 'x', control: 'select', unit: 'sku', precision: 0 },
        ],
      })
    ).toThrow(/consumed by no derivation/)
  })
})

describe('field and tolerance wiring', () => {
  it('THROWS on a duplicate field key', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          ...base.enteredFields,
          { key: 'weight_out_kg', from: 'lot', labelKey: 'x', unit: 'kg', precision: 3 },
        ],
      })
    ).toThrow(/duplicate field key/)
  })

  it('THROWS when a derivation references an unknown field', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        derivedFields: [
          ...base.derivedFields,
          {
            key: 'loss_pct',
            labelKey: 'x',
            unit: 'percent',
            precision: 2,
            derivation: { kind: 'percentOf', numerator: 'nope', denominator: 'input_kg' },
          },
        ],
      })
    ).toThrow(/references unknown field "nope"/)
  })

  // A tolerance judged on a number the operator typed judges nothing.
  it('THROWS when tolerance reads an entered field', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        tolerance: {
          processType: 'pickling',
          conditionKey: 'rust_condition',
          actualPctField: 'weight_out_kg',
        },
      })
    ).toThrow(/must be a DERIVED field/)
  })

  it('THROWS when every field comes from the lot and none from the operator', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          { key: 'in_kg', from: 'lot', labelKey: 'x', side: 'input', unit: 'kg', precision: 3 },
          { key: 'out_kg', from: 'lot', labelKey: 'x', side: 'output', unit: 'kg', precision: 3 },
        ],
      })
    ).toThrow(/no operator-entered fields/)
  })
})

describe('the shipped pickling config', () => {
  it('loads without throwing', async () => {
    // Imported dynamically so the load-time throw is what this asserts:
    // if pickling.ts were invalid, this import rejects.
    const mod = await import('@/features/job-cards/configs/pickling')
    expect(mod.picklingConfig.processType).toBe('pickling')

    // §8 principle 1 -- ONE number per screen. Two entered fields, but only one
    // the operator types: input_kg is read from the scanned lot.
    const typed = mod.picklingConfig.enteredFields.filter(
      (f) => (f.from ?? 'operator') === 'operator'
    )
    expect(typed).toHaveLength(1)
    expect(typed[0]?.key).toBe('weight_out_kg')

    // And the canonical shape: input from the lot, output typed, scrap derived.
    expect(mod.picklingConfig.enteredFields.find((f) => f.side === 'input')?.from).toBe('lot')
    expect(mod.picklingConfig.derivedFields.some((f) => f.side === 'scrap')).toBe(true)
  })
})

// ===========================================================================
// AGENT B'S REVIEW PROBES — permanent tests
// ===========================================================================
//
// Eight probes were accepted by the shape as written. Each is reconstructed
// here so the shape cannot regress silently: eight configs that passed
// yesterday must be rejected today, and stay rejected.
//
// Five of the eight produced a card that BALANCES BY CONSTRUCTION — the one
// rule this system exists to enforce (SYSTEM_DESIGN §1). A config that cannot
// fail to balance is worse than one that fails, because it looks correct.

describe("agent B's probes — each must now be rejected", () => {
  // PROBE H — the invariant this file's own docstring claimed to enforce.
  // Two sides entered, the third simply ABSENT. Not "all three entered", so
  // the old check waved it through: enter two, derive nothing.
  it('H: rejects a config where NO side is derived', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          { key: 'in_kg', from: 'lot', labelKey: 'x', side: 'input', unit: 'kg', precision: 3 },
          { key: 'out_kg', labelKey: 'x', side: 'output', unit: 'kg', precision: 3 },
        ],
        derivedFields: [],
      })
    ).toThrow(/no balance side is derived/)
  })

  // PROBE A — the input is a weighed fact, not a remainder.
  it('A: rejects a residual INPUT', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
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
    ).toThrow(/derives the INPUT side as a residual/)
  })

  // PROBE I — one equation, two unknowns.
  it('I: rejects two residual derivations', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        processType: 'rolling',
        enteredFields: [
          { key: 'in_kg', from: 'lot', labelKey: 'x', side: 'input', unit: 'kg', precision: 3 },
        ],
        derivedFields: [
          {
            key: 'scrap_kg',
            labelKey: 'x',
            side: 'scrap',
            unit: 'kg',
            precision: 3,
            derivation: { kind: 'residual', of: 'scrap' },
          },
          {
            key: 'out_kg',
            labelKey: 'x',
            side: 'output',
            unit: 'kg',
            precision: 3,
            derivation: { kind: 'residual', of: 'output' },
          },
        ],
      })
    ).toThrow(/ONE equation and can resolve ONE unknown/)
  })

  // PROBE B — balances, mints nothing, and the genealogy chain dead-ends.
  it('B: rejects a config with no output side at all', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          { key: 'in_kg', from: 'lot', labelKey: 'x', side: 'input', unit: 'kg', precision: 3 },
          { key: 'scrap_kg', labelKey: 'x', side: 'scrap', unit: 'kg', precision: 3 },
        ],
        derivedFields: [
          {
            key: 'other_scrap',
            labelKey: 'x',
            side: 'scrap',
            unit: 'kg',
            precision: 3,
            derivation: { kind: 'residual', of: 'scrap' },
          },
        ],
      })
    ).toThrow(/no output side is declared/)
  })

  // PROBE D — a bypass of a working guard. The count was added to `consumed`
  // unconditionally, so a 'one' config could name any field and exempt it from
  // the parameter check while nothing ever read the count.
  it('D: rejects cardinalityCountField on a "one" config', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        outputCardinality: 'one',
        cardinalityCountField: 'weight_out_kg',
      })
    ).toThrow(/outputCardinality is "one"/)
  })

  // PROBE C — arity. Positional inputs let millOutput run with one of three.
  // Now a missing slot is a TYPE error, so the probe cannot be WRITTEN rather
  // than being caught at runtime. Asserted against DerivationKind directly:
  // inside a wider object literal TypeScript widens the shape and the union
  // never applies, which is why the first version of this test passed while
  // proving nothing.
  it('C: a formula with a missing input slot does not typecheck', () => {
    const complete: DerivationKind = {
      kind: 'formula',
      formula: 'millOutput',
      inputs: { pieces: 'pieces', cutLengthM: 'cut_len', kgPerM: 'kg_per_m' },
    }
    expect(complete.kind).toBe('formula')

    const missingSlot: DerivationKind = {
      kind: 'formula',
      formula: 'millOutput',
      // @ts-expect-error — millOutput requires pieces, cutLengthM AND kgPerM.
      inputs: { pieces: 'pieces' },
    }
    expect(missingSlot).toBeDefined()

    const wrongSlotName: DerivationKind = {
      kind: 'formula',
      formula: 'widthSplit',
      // @ts-expect-error — there is no order to transpose: slots are named, and
      // `oldWidthMm` is not one of them.
      inputs: { inputKg: 'a', oldWidthMm: 'b', targetWidthMm: 'c' },
    }
    expect(wrongSlotName).toBeDefined()
  })

  // PROBE F — units. A millimetre where a kilogram belongs still multiplies,
  // and the result is judged as a percentage by fn.evaluate_tolerance.
  it('F: rejects a percentage across mismatched units', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          ...base.enteredFields,
          { key: 'width_mm', from: 'lot', labelKey: 'x', unit: 'mm', precision: 2 },
        ],
        derivedFields: [
          ...base.derivedFields,
          {
            key: 'bad_pct',
            labelKey: 'x',
            unit: 'percent',
            precision: 2,
            derivation: { kind: 'percentOf', numerator: 'scale_loss_kg', denominator: 'width_mm' },
          },
        ],
      })
    ).toThrow(/not a percentage/)
  })

  it('F2: rejects a formula slot fed the wrong unit', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        processType: 'pipe_mill',
        enteredFields: [
          { key: 'in_kg', from: 'lot', labelKey: 'x', side: 'input', unit: 'kg', precision: 3 },
          { key: 'pieces', labelKey: 'x', unit: 'pieces', precision: 0 },
          { key: 'cut_len', from: 'lot', labelKey: 'x', unit: 'm', precision: 3 },
          { key: 'width_mm', from: 'lot', labelKey: 'x', unit: 'mm', precision: 2 },
        ],
        derivedFields: [
          {
            key: 'out_kg',
            labelKey: 'x',
            side: 'output',
            unit: 'kg',
            precision: 3,
            derivation: {
              kind: 'formula',
              formula: 'millOutput',
              // kgPerM fed a millimetre.
              inputs: { pieces: 'pieces', cutLengthM: 'cut_len', kgPerM: 'width_mm' },
            },
          },
        ],
      })
    ).toThrow(/expects a field in kg, but "width_mm" is in mm/)
  })

  // PROBE J — computed from its own not-yet-computed value.
  it('J: rejects a derivation that consumes itself', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        derivedFields: [
          ...base.derivedFields,
          {
            key: 'self_pct',
            labelKey: 'x',
            unit: 'percent',
            precision: 2,
            derivation: { kind: 'percentOf', numerator: 'self_pct', denominator: 'self_pct' },
          },
        ],
      })
    ).toThrow(/references ITSELF/)
  })

  // PROBE E — the parallel of tolerance.actualPctField, which WAS validated.
  it('E: rejects a quality check measuring against an unknown field', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        qualityChecks: [{ key: 'thickness', labelKey: 'x', specField: 'does_not_exist' }],
      })
    ).toThrow(/measures against unknown field/)
  })

  it('E2: accepts a quality check against a declared field', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        qualityChecks: [{ key: 'thickness', labelKey: 'x', specField: 'scale_loss_kg' }],
      })
    ).not.toThrow()
  })
})
