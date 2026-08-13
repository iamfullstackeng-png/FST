import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/supabase', async () => {
  const stub = await import('@/test/supabase-stub')
  return { supabase: stub.createStub() }
})

/** The gate has its own tests; it is not what this file is about. */
vi.mock('@/shared/ui/pin-gate', () => ({
  PinGate: ({ children }: { children: ReactNode }) => <>{children}</>,
}))

/**
 * The outbox is stubbed to keep IndexedDB out of jsdom.
 *
 * What is under test is the SCREEN's response to a rejected push, and the real
 * `useSaveJobCard` logic around it — which is why `pushOne` is left alone and
 * only the Dexie-backed storage is replaced. Mocking the hook itself would test
 * the mock.
 */
const outbox = vi.hoisted(() => ({
  enqueue: vi.fn(() => Promise.resolve(1)),
  markSynced: vi.fn(() => Promise.resolve()),
  markFailed: vi.fn(() => Promise.resolve()),
  pendingCount: vi.fn(() => Promise.resolve(1)),
}))
vi.mock('@/shared/offline/outbox', () => outbox)

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))
vi.mock('sonner', () => ({ toast }))

import { OperatorStage } from '@/app/operator-stage'
import { resetStub, stubState } from '@/test/supabase-stub'

/**
 * A REFUSAL IS NOT A SAVE.
 *
 * ---------------------------------------------------------------------------
 * THE DEFECT THIS REPRODUCES
 * ---------------------------------------------------------------------------
 *
 * `useSaveJobCard` pushed with `void pushOne(input).catch(() => undefined)`.
 * The offline-first shape was right — §7 step 2 says the operator is confirmed
 * the moment the row is durable on the device — but the result was thrown away,
 * so a push the SERVER REFUSED was indistinguishable from one waiting for
 * signal.
 *
 * On the floor that read: an operator filed nine cards at a tablet whose
 * session belonged to another machine, job_card's policy refused every one, and
 * the tablet said "Saved" nine times. The coil never moved, the pending badge
 * only counted up, and the loss would surface weeks later as an unexplained
 * yield gap. Same class as a status gate reporting success having done nothing.
 *
 * A refusal is permanent. Retrying will not fix an RLS denial or a malformed
 * payload, so telling the operator "saved, syncing" is telling them something
 * that will never become true.
 *
 * Verified to fail against the old code: with the swallow restored, this test
 * reports `expected "vi.fn()" to be called at least once` — toast.error never
 * fires and toast.success does.
 */

const COIL = 'COIL-TEST-PKL'
const REFUSAL = 'new row violates row-level security policy for table "job_card"'

beforeEach(() => {
  resetStub()
  toast.success.mockClear()
  toast.error.mockClear()
  outbox.markFailed.mockClear()

  stubState.session = { email: 'operator@foreststeel.local', accessToken: 'tok' }
  stubState.tables = {
    machine: [
      {
        id: 'm-pickling',
        code: 'PKL-01',
        name_en: 'Pickling',
        process_type: 'pickling',
        is_active: true,
      },
    ],
    shift: [{ id: 'shift-a', code: 'A' }],
    v_lot_current: [
      {
        lot_id: 'lot-1',
        plant_id: 'plant-1',
        lot_code: COIL,
        lot_type: 'coil',
        status: 'available',
        weight_kg: 2400,
        width_mm: 1250,
        thickness_mm: 4,
        length_m: null,
        piece_count: null,
        sku_id: null,
        parent_lot_id: null,
        location: null,
        machine_id: 'm-pickling',
        machine_code: 'PKL-01',
        stage: 'pickling',
        created_at: null,
        updated_at: null,
      },
    ],
    pipe_sku: [],
  }
})

function renderPickling() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  const router = createMemoryRouter([{ path: '/operator/:process', element: <OperatorStage /> }], {
    initialEntries: ['/operator/pickling'],
  })
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

/** Picks the coil, types an output weight on the keypad, and saves. */
async function fileACard(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await user.click(
    await screen.findByRole('button', { name: new RegExp(COIL) }, { timeout: 10_000 })
  )
  await screen.findByText(/2,400/, undefined, { timeout: 10_000 })
  for (const digit of ['2', '3', '0', '0']) {
    await user.click(screen.getByRole('button', { name: new RegExp(`^${digit}$`) }))
  }
  await user.click(await screen.findByRole('button', { name: /^save$/i }, { timeout: 10_000 }))
}

describe('saving a job card the server refuses', () => {
  it('tells the operator it was refused, not that it was saved', async () => {
    stubState.rpc['submit_job_card'] = { error: { message: REFUSAL } }
    const user = userEvent.setup()
    renderPickling()
    await fileACard(user)

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalled()
    })

    // THE ASSERTION. "Saved" is a lie about work that will never land.
    expect(toast.success).not.toHaveBeenCalled()

    // The server's own words are carried through, so a supervisor is told what
    // actually happened rather than being handed a generic failure.
    const call = toast.error.mock.calls[0] as [string, { description?: string }?] | undefined
    expect(call?.[1]?.description).toBe(REFUSAL)

    // And it is written down, so §7 step 5 can surface it to a human. Before the
    // fix `markFailed` was never reached: `attempts` stayed 0 and the row was
    // indistinguishable from one merely waiting for signal.
    await waitFor(() => {
      expect(outbox.markFailed).toHaveBeenCalled()
    })
  })

  it('still says saved when the server accepts it', async () => {
    stubState.rpc['submit_job_card'] = { data: 'card-1' }
    const user = userEvent.setup()
    renderPickling()
    await fileACard(user)

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalled()
    })
    expect(toast.error).not.toHaveBeenCalled()
  })
})
