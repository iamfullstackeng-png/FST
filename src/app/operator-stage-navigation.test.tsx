import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/supabase', async () => {
  const stub = await import('@/test/supabase-stub')
  return { supabase: stub.createStub() }
})

/**
 * The PIN gate is stubbed to a pass-through ON PURPOSE.
 *
 * The gate has its own defect and its own test (pin-gate-identity.test.tsx).
 * Leaving it in here would mean this test could go green for the wrong reason:
 * "the cutter's coil is gone" would be satisfied by the gate demanding a PIN,
 * whether or not the screen underneath still had the lot in hand.
 *
 * Removing it isolates the thing being asserted — whether card state survives a
 * change of `:process` — and the fix stays exercised, because `key` sits on the
 * <PinGate> ELEMENT. React remounts a keyed element's whole subtree regardless
 * of what the component itself renders.
 */
vi.mock('@/shared/ui/pin-gate', () => ({
  PinGate: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

import { OperatorStage } from '@/app/operator-stage'
import { resetStub, stubState } from '@/test/supabase-stub'

/**
 * THE LOT DOES NOT TRAVEL BETWEEN MACHINES.
 *
 * ---------------------------------------------------------------------------
 * WHAT THIS IS, HONESTLY: A GUARANTEE, NOT A REPRODUCTION
 * ---------------------------------------------------------------------------
 *
 * The report was "the HR cutter files 2,300 kg out and the next stage still
 * shows 2,400", and the first guess was that card state survived the change of
 * `:process` — six stages share one route, so React might reconcile rather than
 * remount and leave the previous machine's coil in hand.
 *
 * That guess was wrong, and this test is what disproved it. With
 * `key={processType}` removed from operator-stage.tsx it still passes: React
 * Router's data router already remounts the route element when the param
 * changes, so the destination comes up with an empty card either way.
 *
 * The actual cause was two other things, both with their own tests:
 * pin-gate-identity.test.tsx (any session opened any tablet, so cards were
 * filed for the wrong machine and refused by RLS) and save-refusal.test.tsx
 * (the refusal was swallowed and the tablet said "Saved").
 *
 * It is kept because the rule it states is one the plant depends on and one
 * nothing else asserts: arriving at a machine starts empty. It currently holds
 * by way of the router's reconciliation, which is a detail that changes between
 * versions — v7 moves navigation into startTransition. If that ever stops being
 * true this fails, which is the whole point of writing it down.
 *
 * The fixture is two DIFFERENT coils at two different machines, so a carried
 * lot is unmistakable: the pickling screen would be showing a coil its own
 * picker would never offer.
 */

const HR_COIL = 'COIL-TEST-HRC'
const PICKLING_COIL = 'COIL-TEST-PKL'

function lotRow(code: string, stage: string, weight: number) {
  return {
    lot_id: `lot-${code}`,
    plant_id: 'plant-1',
    lot_code: code,
    lot_type: 'coil',
    status: 'available',
    weight_kg: weight,
    width_mm: 1250,
    thickness_mm: 4,
    length_m: null,
    piece_count: null,
    sku_id: null,
    parent_lot_id: null,
    location: null,
    machine_id: `machine-${stage}`,
    machine_code: stage,
    stage,
    created_at: null,
    updated_at: null,
  }
}

/**
 * A DATA ROUTER, because that is what the app runs.
 *
 * `router.tsx` builds the app with `createBrowserRouter`, and the element for
 * `/operator/:process` is constructed ONCE into the route table. An earlier
 * draft of this test used `<MemoryRouter><Routes>` instead, where the JSX
 * element is rebuilt on every render — different reconciliation, and the lot
 * state did not survive the move even with the fix reverted. The test went
 * green against the defect.
 *
 * `createMemoryRouter` takes the same route-object shape as the real thing, so
 * the component identity across a param change is the app's, not the test's.
 */
function renderAt(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const router = createMemoryRouter(
    [{ path: '/operator/:process', element: <OperatorStage /> }],
    { initialEntries: [path] }
  )
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  resetStub()
  stubState.session = { email: 'hr-cutter@foreststeel.local', accessToken: 'tok' }
  stubState.tables = {
    machine: [
      {
        id: 'machine-hr_cutter',
        code: 'HRC-01',
        name_en: 'HR cutter',
        process_type: 'hr_cutter',
        is_active: true,
      },
      {
        id: 'machine-pickling',
        code: 'PKL-01',
        name_en: 'Pickling',
        process_type: 'pickling',
        is_active: true,
      },
    ],
    shift: [{ id: 'shift-a', code: 'A' }],
    v_lot_current: [lotRow(HR_COIL, 'hr_cutter', 2400), lotRow(PICKLING_COIL, 'pickling', 2300)],
    pipe_sku: [],
  }
})

describe('moving between stages', () => {
  it('does not carry the lot in hand to the next machine', async () => {
    const user = userEvent.setup()
    renderAt('/operator/hr-cutter')

    // The cutter offers its own coil. Pick it up.
    await user.click(
      await screen.findByRole('button', { name: new RegExp(HR_COIL) }, { timeout: 10_000 })
    )

    // In hand: the card is open on that coil, at its weight.
    await screen.findByText(/2,400/, undefined, { timeout: 10_000 })

    // The move that produced the bug: the forward stage button in the topbar.
    await user.click(screen.getByRole('button', { name: /Pickling/i }))

    // -----------------------------------------------------------------------
    // THE ASSERTION, anchored on a POSITIVE settled state.
    // -----------------------------------------------------------------------
    //
    // Waiting for pickling's own picker to offer PICKLING_COIL is what makes
    // this deterministic. An earlier draft asserted only that HR_COIL was
    // absent, and it passed against the broken code: immediately after the
    // click the navigation has not painted, `waitFor` polls once, finds
    // nothing, and succeeds. A test that goes green on the defect it was
    // written for is worse than no test.
    //
    // With the fix reverted, the screen still has the cutter's coil in hand, so
    // the picker never renders and this times out.
    await screen.findByRole(
      'button',
      { name: new RegExp(PICKLING_COIL) },
      { timeout: 10_000 }
    )

    expect(screen.queryByText(new RegExp(HR_COIL))).toBeNull()
    expect(screen.queryByText(/2,400/)).toBeNull()
  })
})
