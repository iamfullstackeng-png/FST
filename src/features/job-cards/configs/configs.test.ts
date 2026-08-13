import { describe, expect, it } from 'vitest'

import { JOB_CARD_CONFIGS } from './index'
import type { ProcessType } from '@/features/job-cards/engine/types'

/**
 * Every shipped config must survive defineJobCardConfig.
 *
 * The validator runs at MODULE LOAD, so a bad config throws when the app starts
 * rather than when an operator reaches that machine. That is the right place for
 * it — but it also means a config nobody imports is a config nobody validates.
 * Importing the barrel here is what makes the guarantee real.
 *
 * DP-01 M11: "Configuration, not code. If any of these needs engine changes, the
 * engine abstraction is wrong — fix the engine rather than special-casing." These
 * assertions are how we find out which happened.
 */
describe('the shipped process configs', () => {
  // receipt is deliberately not a job card — steel entering the system has no
  // input lot to balance against. M07 owns it.
  const EXPECTED: ProcessType[] = ['hr_cutter', 'pickling', 'rolling', 'slitting', 'pipe_mill']

  it('loads all five transformation stages', () => {
    expect(Object.keys(JOB_CARD_CONFIGS).sort()).toEqual([...EXPECTED].sort())
  })

  it('does not define a job card for receipt', () => {
    expect(JOB_CARD_CONFIGS.receipt).toBeUndefined()
  })

  for (const process of EXPECTED) {
    describe(process, () => {
      const config = JOB_CARD_CONFIGS[process]

      it('declares its own process type', () => {
        expect(config?.processType).toBe(process)
      })

      // §8 principle 1 is about one number being TYPED AT A TIME, not about how
      // many facts a card carries. Items 4 and 6 added a second to two stages:
      // rolling weighs the coil and reads the gauge, slitting states a width and
      // a count. They share one keypad with the fields as chips.
      //
      // Two is the ceiling and `multiEntry` is required to reach it, so a stage
      // still cannot drift into being the form a wall tablet must not become.
      it('types one number at a time — §8 principle 1', () => {
        const keypad = (config?.enteredFields ?? []).filter(
          (f) => (f.from ?? 'operator') === 'operator' && (f.control ?? 'keypad') === 'keypad'
        )
        expect(keypad.length).toBeGreaterThanOrEqual(1)
        expect(keypad.length).toBeLessThanOrEqual(2)
        if (keypad.length === 2) {
          expect(config?.multiEntry).toBe(true)
        }
      })

      it('derives an output side, so the card mints a lot', () => {
        const sides = [
          ...(config?.enteredFields ?? []).map((f) => f.side),
          ...(config?.derivedFields ?? []).map((f) => f.side),
        ]
        expect(sides).toContain('output')
        expect(sides).toContain('input')
      })

      it('has at most one residual — one equation, one unknown', () => {
        const residuals = (config?.derivedFields ?? []).filter(
          (f) => f.derivation.kind === 'residual'
        )
        expect(residuals.length).toBeLessThanOrEqual(1)
      })

      it('never lets an operator pick a derived-only scrap code', () => {
        // The engine writes the residual against the derived-only code; offering
        // it in the picker would let an operator file the same kilograms twice.
        const derivedOnly = ['HRC-TRIM', 'PKL-SCALE', 'SLT-TRIM', 'MIL-SCRAP']
        for (const code of config?.scrapCategories ?? []) {
          expect(derivedOnly).not.toContain(code)
        }
      })
    })
  }

  it('makes slitting the only fan-out', () => {
    // Verified against the plant's genealogy: coils have up to 8 children,
    // strips have exactly 1. The mill consumes a strip and ties one bundle.
    expect(JOB_CARD_CONFIGS.slitting?.outputCardinality).toBe('many')
    expect(JOB_CARD_CONFIGS.slitting?.cardinalityCountField).toBe('strip_count')
    expect(JOB_CARD_CONFIGS.pipe_mill?.outputCardinality).toBe('one')
    expect(JOB_CARD_CONFIGS.pickling?.outputCardinality).toBe('one')
    expect(JOB_CARD_CONFIGS.hr_cutter?.outputCardinality).toBe('one')
    expect(JOB_CARD_CONFIGS.rolling?.outputCardinality).toBe('one')
  })

  it('keeps the pipe mill piece count OFF the balance', () => {
    // A count is not a term in a kilogram equation. If this ever declares a
    // side, the balance compares 291 against 5,092 kg and either refuses every
    // card at the mill or accepts one that means nothing.
    const pieces = JOB_CARD_CONFIGS.pipe_mill?.enteredFields.find((f) => f.key === 'piece_count')
    expect(pieces).toBeDefined()
    expect(pieces?.side).toBeUndefined()
  })
})
