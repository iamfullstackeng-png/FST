import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/shared/lib/supabase', async () => {
  const stub = await import('@/test/supabase-stub')
  return { supabase: stub.createStub() }
})

import { ProcessLog } from '@/features/process-log'
import { failNextSelect, resetStub, stubState } from '@/test/supabase-stub'

/**
 * THE PROCESS LOG'S RULES.
 *
 * Each of these is a distinction the screen exists to preserve, and each is one
 * a later change could quietly collapse — they all look like "show the number"
 * until you ask what the number means.
 */

const LOT = 'lot-1'

function entry(overrides: Record<string, unknown> = {}) {
  return {
    job_card_id: 'card-1',
    process_type: 'pickling',
    status: 'approved',
    started_at: '2026-08-12T08:00:00Z',
    ended_at: null,
    submitted_at: '2026-08-12T08:30:00Z',
    received_at: '2026-08-12T08:31:00Z',
    machine_code: 'PKL-01',
    machine_name_en: 'Pickling',
    worker_name: 'Pickling Operator',
    worker_code: 'OP-03',
    shift_code: 'A',
    shift_name_en: 'Morning',
    shift_date: '2026-08-12',
    input_kg: 3000,
    output_kg: 2820,
    scrap_kg: 180,
    loss_kg: null,
    loss_pct: null,
    derived_figures: ['scrap_entry.weight_kg (scale loss)'],
    tolerance_verdict: 'ok',
    has_bands: true,
    approved_by_name: 'Shift Supervisor',
    approved_at: '2026-08-12T09:00:00Z',
    rejection_note: null,
    reason_codes: [],
    input_lot_ids: [LOT],
    output_lot_ids: ['lot-2'],
    lot_ids: [LOT, 'lot-2'],
    stage_values: { output_lot_count: 1, thickness_in_mm: 2, thickness_out_mm: 2 },
    ...overrides,
  }
}

function renderLog() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <ProcessLog lotId={LOT} />
    </QueryClientProvider>
  )
}

/** The Loss cell's own text, so an assertion cannot stray into another figure. */
async function lossCellText(): Promise<string> {
  const label = await screen.findByText(/^Loss$/i, undefined, { timeout: 10_000 })
  return label.parentElement?.textContent ?? ''
}

beforeEach(() => {
  resetStub()
  stubState.session = { email: 'supervisor@foreststeel.local', accessToken: 'tok' }
  stubState.tables = { v_process_log: [entry()] }
})

describe('loss, which has three states and not two', () => {
  it('says no loss was recorded when the stage recorded none', async () => {
    stubState.tables = { v_process_log: [entry({ loss_kg: null, loss_pct: null })] }
    renderLog()

    // NULL is "this stage recorded no loss figure". Rendering it as "0 kg"
    // claims a measurement was taken and came out at nothing — a different
    // fact, and one nobody stated.
    await screen.findByText(/no loss recorded/i, undefined, { timeout: 10_000 })
    expect(await lossCellText()).not.toMatch(/kg/)
  })

  it('prints a measured zero as a figure, not as prose', async () => {
    stubState.tables = { v_process_log: [entry({ loss_kg: 0, loss_pct: 0 })] }
    renderLog()

    // The mirror image. A stage that DID determine the loss and found it to be
    // nothing has measured something, and "no loss recorded" would throw that
    // measurement away.
    //
    // The assertion is about WHICH OF THE TWO RENDERINGS was chosen, so it
    // checks for a figure and against the prose. Matching exact digits would
    // make this a test of number formatting instead.
    const loss = await lossCellText()
    expect(loss).toMatch(/kg/)
    expect(loss).not.toMatch(/no loss recorded/i)
  })

  it('never says "no loss" when the query failed', async () => {
    failNextSelect('v_process_log', 'connection terminated unexpectedly')
    renderLog()

    // The third state, and the one that turns a network fault into a false
    // statement about the plant.
    await screen.findByText(/could not be loaded/i, undefined, { timeout: 10_000 })
    expect(screen.queryByText(/no loss recorded/i)).toBeNull()
    expect(screen.queryByText(/no stages recorded/i)).toBeNull()
    expect(screen.getByRole('button', { name: /retry/i })).toBeTruthy()
  })
})

describe('what a reader must be able to tell apart', () => {
  it('marks derived figures and leaves entered ones unmarked', async () => {
    renderLog()
    // By role: /pickling/i also matches the operator's name.
    await screen.findByRole('heading', { name: /pickling/i }, { timeout: 10_000 })

    // Pickling derives its scrap and weighs its output, so exactly one figure
    // carries the tag. If every figure were tagged — or none — the tag would
    // stop meaning anything.
    expect(screen.getAllByText(/^derived$/i).length).toBe(1)
  })

  it('shows who was at the machine, on which shift', async () => {
    renderLog()
    await screen.findByText('PKL-01', undefined, { timeout: 10_000 })

    // §6: a weight nobody can attribute is worth nothing.
    expect(screen.getByText('Pickling Operator')).toBeTruthy()
    expect(screen.getByText(/^A ·/)).toBeTruthy()
  })

  it('renders stage values it has no label for rather than dropping them', async () => {
    stubState.tables = {
      v_process_log: [entry({ stage_values: { some_future_value_mm: 42 } })],
    }
    renderLog()

    // Items 4-6 add values to the view. A key this build has no translation for
    // must still appear: a number nobody can see is worse than one that looks
    // untranslated, and the untranslated one prompts someone to add the label.
    await screen.findByText('some_future_value_mm', undefined, { timeout: 10_000 })
    expect(screen.getByText('42')).toBeTruthy()
  })

  it('does not present an unjudged card as a pass', async () => {
    stubState.tables = {
      v_process_log: [entry({ has_bands: false, tolerance_verdict: null })],
    }
    renderLog()

    // No bands configured is not 'ok'. The card has not passed; it has not been
    // judged, and a green badge alone would say the first.
    await screen.findByText(/no tolerance bands/i, undefined, { timeout: 10_000 })
  })
})

describe('an empty history', () => {
  it('says so only when the query succeeded and returned nothing', async () => {
    stubState.tables = { v_process_log: [] }
    renderLog()

    await screen.findByText(/no stages recorded/i, undefined, { timeout: 10_000 })
    expect(screen.queryByText(/could not be loaded/i)).toBeNull()
  })
})
