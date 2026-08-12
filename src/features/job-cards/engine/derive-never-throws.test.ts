import { describe, expect, it } from 'vitest'

import { JOB_CARD_CONFIGS } from '@/features/job-cards/configs'
import { deriveFields } from './derive'
import type { ProcessType } from './types'

/**
 * deriveFields runs on EVERY KEYSTROKE. It must never throw.
 *
 * The calc.* mirror throws on an impossible input, and it is right to — it
 * mirrors Postgres, where those are real errors and the card must not close. But
 * on the live-readout path an impossible value is not an error, it is a number
 * the operator has not finished typing.
 *
 * Letting the throw escape put React's error page on a wall tablet: an operator
 * cutting a 620 mm coil typed 2478 into the width field out of habit — a weight,
 * not a width — and `calc.widthSplit` refused to widen a coil. The screen died
 * mid-shift with a stack trace on it.
 *
 * Every case below is a value someone can reach by pressing keys. The engine's
 * own docstring promises `null` for anything not yet computable; these are the
 * assertions that make the promise true.
 */
describe('deriveFields never throws on anything typeable', () => {
  const PROCESSES = Object.keys(JOB_CARD_CONFIGS) as ProcessType[]

  // A coil, and the numbers an operator could produce against it.
  const LOT = { input_kg: 2480, input_width_mm: 620, kg_per_m: 17.53, cut_length_m: 6.096 }

  const TYPEABLE = [
    0, // first keypress of anything
    1,
    2, // an intermediate on the way to 2478
    24,
    247,
    2478, // THE REPORTED INPUT: a weight typed into a width field
    619,
    620, // exactly the parent width — no cut at all
    621, // one millimetre wider
    999999,
    0.001,
  ]

  for (const process of PROCESSES) {
    const config = JOB_CARD_CONFIGS[process]
    if (config === undefined) continue

    const keypad = config.enteredFields.find(
      (f) => (f.from ?? 'operator') === 'operator' && (f.control ?? 'keypad') === 'keypad'
    )

    for (const typed of TYPEABLE) {
      it(`${process}: survives ${String(typed)} on the keypad`, () => {
        const values: Record<string, number | null> = {}
        for (const f of config.enteredFields) {
          if ((f.from ?? 'operator') === 'lot') {
            values[f.key] = (LOT as Record<string, number>)[f.key] ?? null
          } else if (f.key === keypad?.key) {
            values[f.key] = typed
          } else {
            // An unmade selection, which is the state the screen starts in.
            values[f.key] = null
          }
        }

        expect(() => deriveFields({ config, values })).not.toThrow()

        const result = deriveFields({ config, values })
        // Whatever could not be computed is null and reported — never a partial
        // number, and never silence.
        for (const p of result.problems) {
          expect(result.values[p.key]).toBeNull()
          expect(p.message.length).toBeGreaterThan(0)
        }
      })
    }
  }

  it('reports WHY, so the screen has something true to say', () => {
    const config = JOB_CARD_CONFIGS.hr_cutter
    expect(config).toBeDefined()
    if (config === undefined) return

    const result = deriveFields({
      config,
      values: { input_kg: 2480, input_width_mm: 620, target_width_mm: 2478 },
    })

    expect(result.problems).toHaveLength(1)
    expect(result.problems[0]?.message).toMatch(/cannot widen/i)
    expect(result.values['weight_out_kg']).toBeNull()
  })

  it('still computes a legitimate cut', () => {
    const config = JOB_CARD_CONFIGS.hr_cutter
    if (config === undefined) return

    const result = deriveFields({
      config,
      values: { input_kg: 2480, input_width_mm: 620, target_width_mm: 600 },
    })

    expect(result.problems).toHaveLength(0)
    // 2480 x 600/620
    expect(result.values['weight_out_kg']).toBeCloseTo(2400, 3)
    // The residual, which is what the operator is really being shown.
    expect(result.values['trim_kg']).toBeCloseTo(80, 3)
  })
})
