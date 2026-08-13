import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/supabase', async () => {
  const stub = await import('@/test/supabase-stub')
  return { supabase: stub.createStub() }
})

import { PinGate } from '@/shared/ui/pin-gate'
import { resetStub, stubState } from '@/test/supabase-stub'

/**
 * A SESSION IS NOT A CLAIM ABOUT WHICH MACHINE YOU ARE STANDING AT.
 *
 * The gate checked `currentSession() !== null` and opened for anyone signed in.
 * Two consequences, and the second is a security hole rather than a bug:
 *
 *   An operator PINned in at the HR cutter could work the pickling tablet. The
 *   screen then filed pickling cards under the cutter's worker, job_card's
 *   policy — machine_id = authz.user_machine() — refused every one, the refusal
 *   was swallowed, and the tablet said "Saved" while the coil never moved.
 *
 *   An office clerk signed in at /login could work any wall tablet at all.
 *
 * The wrong session is CLEARED, not merely rejected: leaving it in place lets
 * the next screen make the same mistake, and on a shared tablet the "someone
 * else" is usually the previous shift.
 */

const TABLET = 'pickling@foreststeel.local'

beforeEach(() => {
  resetStub()
})

describe('the wall tablet PIN gate', () => {
  it('opens for the operator this tablet belongs to', async () => {
    stubState.session = { email: TABLET, accessToken: 'tok' }

    render(
      <PinGate email={TABLET} machineLabel="pickling">
        <p>card screen</p>
      </PinGate>
    )

    expect(await screen.findByText('card screen', undefined, { timeout: 10_000 })).toBeTruthy()
  })

  it('refuses a session belonging to a different machine, and clears it', async () => {
    // Signed in at the HR cutter, standing at the pickling tablet.
    stubState.session = { email: 'hr-cutter@foreststeel.local', accessToken: 'tok' }

    render(
      <PinGate email={TABLET} machineLabel="pickling">
        <p>card screen</p>
      </PinGate>
    )

    // The PIN is demanded...
    await screen.findByText(/PIN/i, undefined, { timeout: 10_000 })
    // ...the screen behind it is not rendered...
    expect(screen.queryByText('card screen')).toBeNull()
    // ...and the wrong session is gone rather than left for the next screen.
    expect(stubState.session).toBeNull()
  })

  it('refuses an office clerk holding a perfectly valid session', async () => {
    stubState.session = { email: 'office@foreststeel.local', accessToken: 'tok' }

    render(
      <PinGate email={TABLET} machineLabel="pickling">
        <p>card screen</p>
      </PinGate>
    )

    await screen.findByText(/PIN/i, undefined, { timeout: 10_000 })
    expect(screen.queryByText('card screen')).toBeNull()
  })
})
