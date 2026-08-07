import { describe, expect, it } from 'vitest'

import { defineJobCardConfig } from './define-config'
import { JobCardConfigError, type JobCardConfig } from './types'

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
          { key: 'out_kg', from: 'lot', labelKey: 'x', side: 'output', unit: 'kg', precision: 3 },
          { key: 'strip_count', labelKey: 'x', control: 'keypad', unit: 'pieces', precision: 0 },
        ],
        derivedFields: [],
        cardinalityCountField: 'strip_count',
      })
    ).not.toThrow()
  })
})

describe('one number per screen', () => {
  it('THROWS on two keypad fields', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          ...base.enteredFields,
          { key: 'second_number', labelKey: 'x', control: 'keypad', unit: 'kg', precision: 3 },
        ],
      })
    ).toThrow(/ONE number per operator screen/)
  })

  // Slitting needs a SKU and a count. A select is not a keypad, so the rule
  // does not bite -- counting selections would have banned a screen §8 allows.
  it('ALLOWS a selection alongside the one keypad field', () => {
    expect(() =>
      defineJobCardConfig({
        ...base,
        enteredFields: [
          ...base.enteredFields,
          { key: 'sku_id', labelKey: 'x', control: 'select', unit: 'sku', precision: 0 },
        ],
        derivedFields: [
          ...base.derivedFields,
          {
            key: 'strip_width_mm',
            labelKey: 'x',
            unit: 'mm',
            precision: 2,
            derivation: { kind: 'formula', formula: 'stripWidth', inputs: ['sku_id'] },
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

  it('THROWS when there are no entered fields at all', () => {
    expect(() => defineJobCardConfig({ ...base, enteredFields: [] })).toThrow(
      /no operator-entered fields/
    )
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
