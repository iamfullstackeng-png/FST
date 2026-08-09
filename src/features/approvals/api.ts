/**
 * Data access for the approval queue.
 *
 * Every read goes through a security_invoker view and every write through a
 * SECURITY INVOKER function, so the supervisor's own policies decide what comes
 * back and what is allowed. Nothing here filters by plant: if this screen ever
 * shows another plant's card, the bug is a policy, not a query.
 *
 * The shared typed client, not a hand-rolled fetch layer — see the note in
 * features/lots/api.ts. This module never holds an access token, so it cannot
 * hold a stale one, and supabase-js refreshes the session before it expires.
 * The old layer read from a store that did neither, which on a wall tablet
 * meant the queue started 401ing an hour into an eight-hour shift.
 */

import type { PostgrestError } from '@supabase/supabase-js'

import { supabase } from '@/shared/lib/supabase'

import type {
  DeviationRow,
  ProcessType,
  QueueRow,
  ReviewRow,
  ScrapRow,
  ShiftScrapRow,
  ShiftSummaryRow,
  Machine,
  LotLine,
} from './types'

/**
 * PostgREST wraps a raised exception as {message, hint, details, code}.
 *
 * The message is written for a person — fn.assert_balance prints both sides of
 * the equation and the size of the imbalance — so it is shown, not swallowed.
 * A supervisor who cannot approve a card needs the reason, not a status code.
 */
function unwrap<T>(result: { data: T[] | null; error: PostgrestError | null }, what: string): T[] {
  if (result.error !== null) {
    const { message, hint } = result.error
    throw new Error(hint ? `${message} — ${hint}` : `${what}: ${message}`)
  }
  return result.data ?? []
}

function assertOk(result: { error: PostgrestError | null }): void {
  if (result.error !== null) {
    const { message, hint } = result.error
    throw new Error(hint ? `${message} — ${hint}` : message)
  }
}

export async function fetchMachines(): Promise<Machine[]> {
  return unwrap(
    await supabase.from('machine').select('id,code,name_en,name_ur,process_type').order('code'),
    'machine'
  )
}

/**
 * The queue.
 *
 * Ordered severity first, then oldest first -- DP-01 M14. Both orderings are
 * applied by the database so a client that forgets cannot silently show a
 * ten-percent deviation below a routine one.
 */
export async function fetchQueue(
  machineId: string | null,
  // ProcessType, not string. The filter goes to an enum column, so a caller
  // passing 'picking' would have been answered with an empty queue rather than
  // an error -- a wall tablet showing "nothing waiting" because of a typo.
  process: ProcessType | null
): Promise<QueueRow[]> {
  let query = supabase
    .from('v_approval_queue')
    .select('*')
    .order('severity', { ascending: false })
    .order('submitted_at', { ascending: true })

  if (machineId !== null) query = query.eq('machine_id', machineId)
  if (process !== null) query = query.eq('process_type', process)

  return unwrap(await query.returns<QueueRow[]>(), 'v_approval_queue')
}

export async function fetchReview(jobCardId: string): Promise<ReviewRow[]> {
  return unwrap(
    await supabase
      .from('v_job_card_review')
      .select('*')
      .eq('job_card_id', jobCardId)
      .returns<ReviewRow[]>(),
    'v_job_card_review'
  )
}

const LOT_LINE = 'weight_kg,lot:lot_id(id,lot_code,lot_type,weight_kg,width_mm,thickness_mm)'

export async function fetchInputs(jobCardId: string): Promise<LotLine[]> {
  return unwrap(
    await supabase
      .from('job_input')
      .select(LOT_LINE)
      .eq('job_card_id', jobCardId)
      .returns<LotLine[]>(),
    'job_input'
  )
}

export async function fetchOutputs(jobCardId: string): Promise<LotLine[]> {
  return unwrap(
    await supabase
      .from('job_output')
      .select(LOT_LINE)
      .eq('job_card_id', jobCardId)
      .returns<LotLine[]>(),
    'job_output'
  )
}

export async function fetchScrap(jobCardId: string): Promise<ScrapRow[]> {
  return unwrap(
    await supabase
      .from('scrap_entry')
      .select(
        'weight_kg,is_derived,note,photo_path,scrap_reason:scrap_reason_id(code,label_en,label_ur)'
      )
      .eq('job_card_id', jobCardId)
      .returns<ScrapRow[]>(),
    'scrap_entry'
  )
}

/**
 * Where this steel came from — reused from M08 rather than reimplemented.
 * The wrapper is gated on the caller being able to see the entry lot.
 */
export async function fetchLotAncestry(lotId: string): Promise<
  {
    depth: number
    lot_code: string
    weight_kg: number
    machine_code: string | null
    heat_no: string | null
  }[]
> {
  return unwrap(await supabase.rpc('lot_ancestry', { p_lot_id: lotId }), 'lot_ancestry')
}

/**
 * Prior deviations at this machine or by this operator.
 *
 * DP-01 M14: "Pattern is what turns an anomaly into a finding." One card at 8%
 * is a bad day; the same machine at 8% every shift for a week is a leaking
 * seal, and the supervisor cannot see that from the card in front of him.
 */
export async function fetchPriorDeviations(
  machineId: string,
  workerId: string,
  excludeJobCardId: string
): Promise<DeviationRow[]> {
  return unwrap(
    await supabase
      .from('v_job_card_review')
      .select(
        'job_card_id,shift_date,process_type,status,loss_pct,tolerance_verdict,machine_code,worker_code'
      )
      .or(`machine_id.eq.${machineId},worker_id.eq.${workerId}`)
      .neq('job_card_id', excludeJobCardId)
      .order('shift_date', { ascending: false })
      .limit(12)
      .returns<DeviationRow[]>(),
    'v_job_card_review'
  )
}

export async function fetchShiftSummary(): Promise<ShiftSummaryRow[]> {
  return unwrap(
    await supabase
      .from('v_shift_summary')
      .select('*')
      .order('shift_date', { ascending: false })
      .order('shift_code', { ascending: true })
      .limit(30)
      .returns<ShiftSummaryRow[]>(),
    'v_shift_summary'
  )
}

export async function fetchShiftScrap(
  shiftDate: string,
  shiftId: string
): Promise<ShiftScrapRow[]> {
  return unwrap(
    await supabase
      .from('v_shift_scrap_by_reason')
      .select('*')
      .eq('shift_date', shiftDate)
      .eq('shift_id', shiftId)
      .returns<ShiftScrapRow[]>(),
    'v_shift_scrap_by_reason'
  )
}

// --- the three verbs -------------------------------------------------------
//
// Thin on purpose. Every rule they enforce lives in the database: the balance
// gate, the plant scope, the column scope, and the requirement that a rejection
// carries a reason. This layer only names them.

export async function approveCard(jobCardId: string): Promise<void> {
  assertOk(await supabase.rpc('approve_job_card', { p_job_card_id: jobCardId }))
}

export async function rejectCard(jobCardId: string, note: string): Promise<void> {
  assertOk(await supabase.rpc('reject_job_card', { p_job_card_id: jobCardId, p_note: note }))
}

export async function reopenCard(jobCardId: string, reason: string): Promise<void> {
  assertOk(await supabase.rpc('reopen_job_card', { p_job_card_id: jobCardId, p_reason: reason }))
}
