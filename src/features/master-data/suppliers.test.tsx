import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/supabase', async () => {
  const stub = await import('@/test/supabase-stub')
  return { supabase: stub.createStub() }
})

import { MasterDataScreen } from '@/features/master-data/engine/MasterDataScreen'
import { supplierConfig } from '@/features/master-data/configs/supplier'
import { failNextSelect, resetStub, stubState } from '@/test/supabase-stub'

/**
 * SUPPLIERS. DP-01 M05, and the two rules most likely to be broken later.
 *
 * The screen under test is the generic engine — `supplierConfig` is the only
 * thing that makes it suppliers — so these assertions hold for the six entities
 * that come next.
 */

const ACTIVE = 'Agha Steel Industries'
const RETIRED = 'Old Mill Traders'

function renderSuppliers() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <MasterDataScreen config={supplierConfig} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  resetStub()
  stubState.session = { email: 'office@foreststeel.local', accessToken: 'tok' }
  stubState.tables = {
    worker: [
      { id: 'w1', auth_user_id: 'u1', role: 'office', plant_id: 'plant-1', is_active: true },
    ],
    supplier: [
      {
        id: 's1',
        plant_id: 'plant-1',
        name: ACTIVE,
        contact_person: 'Imran Sheikh',
        phone: '0300-1234567',
        ntn: '1234567-8',
        address: null,
        notes: null,
        is_active: true,
      },
      {
        id: 's2',
        plant_id: 'plant-1',
        name: RETIRED,
        contact_person: null,
        phone: null,
        ntn: null,
        address: null,
        notes: null,
        is_active: false,
      },
    ],
  }
})

describe('the supplier list', () => {
  it('shows retired suppliers as retired rather than hiding them', async () => {
    renderSuppliers()

    // Both are listed. Hiding retired rows would make them unrestorable, and a
    // clerk looking for a supplier they know exists would add a duplicate.
    expect(await screen.findByText(ACTIVE, undefined, { timeout: 10_000 })).toBeTruthy()
    expect(screen.getByText(RETIRED)).toBeTruthy()
    expect(screen.getByText(/^Retired$/)).toBeTruthy()
    expect(screen.getByText(/^Active$/)).toBeTruthy()
  })

  it('offers retire and restore, and never a delete', async () => {
    renderSuppliers()
    await screen.findByText(ACTIVE, undefined, { timeout: 10_000 })

    expect(screen.getByRole('button', { name: /^retire$/i })).toBeTruthy()
    expect(screen.getByRole('button', { name: /^restore$/i })).toBeTruthy()

    // ---------------------------------------------------------------------
    // NO DELETE. Not a styling preference — a guarantee.
    // ---------------------------------------------------------------------
    //
    // coil_receipt.supplier_id is ON DELETE RESTRICT and no delete policy
    // exists, so a delete button could only ever produce a foreign-key error a
    // clerk cannot act on. Worse, for a supplier with no receipts yet it would
    // succeed — and the difference between "deletable" and "not" would depend
    // on whether anyone had bought from them, which is not a rule anyone can
    // hold in their head.
    expect(screen.queryByRole('button', { name: /delete|remove/i })).toBeNull()
  })

  it('says the list could not be loaded, never that there are no suppliers', async () => {
    failNextSelect('supplier', 'connection terminated unexpectedly')
    renderSuppliers()

    // The rule this codebase keeps relearning. An empty list is a claim about
    // the plant; a failed query is a claim about the network, and a clerk acts
    // on the first by creating a duplicate.
    await screen.findByText(/could not be loaded/i, undefined, { timeout: 10_000 })
    expect(screen.queryByText(/none recorded yet/i)).toBeNull()
    // The retry has to be there, or the only way out is a page reload.
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy()
  })

  it('renders a missing field as an em dash, not as a blank cell', async () => {
    renderSuppliers()
    await screen.findByText(RETIRED, undefined, { timeout: 10_000 })

    // The retired supplier has no contact, phone or NTN. Three dashes, so a
    // clerk reads "not recorded" rather than wondering if the row failed to
    // render.
    expect(screen.getAllByText('—').length).toBeGreaterThanOrEqual(3)
  })
})

describe('writing suppliers', () => {
  it('lets the office clerk add one', async () => {
    const user = userEvent.setup()
    renderSuppliers()
    await screen.findByText(ACTIVE, undefined, { timeout: 10_000 })

    await user.click(screen.getByRole('button', { name: /add supplier/i }))
    const dialog = await screen.findByRole('dialog', undefined, { timeout: 10_000 })
    expect(dialog).toBeTruthy()

    // Every field the office asked for is on the form, including the two 0042
    // added.
    for (const label of [/^name/i, /contact person/i, /phone/i, /ntn/i, /address/i, /notes/i]) {
      expect(screen.getByLabelText(label)).toBeTruthy()
    }
  })

  it('tells a supervisor the screen is read-only instead of failing on save', async () => {
    stubState.tables['worker'] = [
      { id: 'w2', auth_user_id: 'u1', role: 'supervisor', plant_id: 'plant-1', is_active: true },
    ]
    renderSuppliers()

    // Same lesson as Goods In: a supervisor used to fill in a whole form and be
    // handed a raw row-level-security string.
    await screen.findByText(/only the office clerk/i, undefined, { timeout: 10_000 })
    expect(screen.queryByRole('button', { name: /add supplier/i })).toBeNull()
  })
})
