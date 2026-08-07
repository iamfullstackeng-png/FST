/**
 * Data access for the approval queue.
 *
 * Every read goes through a security_invoker view and every write through a
 * SECURITY INVOKER function, so the supervisor's own policies decide what comes
 * back and what is allowed. Nothing here filters by plant: if this screen ever
 * shows another plant's card, the bug is a policy, not a query.
 */

import type {
  DeviationRow,
  QueueRow,
  ReviewRow,
  ScrapRow,
  ShiftScrapRow,
  ShiftSummaryRow,
  Machine,
  LotLine,
} from './types'

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

let accessToken: string | null = null

export function isSignedIn(): boolean {
  return accessToken !== null
}

export async function signIn(email: string, password: string): Promise<void> {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) throw new Error(`sign-in failed (${response.status})`)
  const body = (await response.json()) as { access_token?: string }
  if (!body.access_token) throw new Error('sign-in returned no access token')
  accessToken = body.access_token
}

export function signOut(): void {
  accessToken = null
}

/**
 * PGRST303, "JWT issued at future".
 *
 * GoTrue stamps `iat` as a whole second. If PostgREST evaluates the first
 * request a few hundred milliseconds before that second ticks over, the token
 * looks like it was issued in the future and is refused. It affects only the
 * first request after signing in and clears itself within a second.
 *
 * Retried once, and ONLY for this code. A blanket retry on 401 would paper over
 * a genuinely expired or forged token, which is the one thing this layer must
 * never hide.
 */
const JWT_NOT_YET_VALID = 'PGRST303'

async function rest<T>(path: string, init?: RequestInit, retried = false): Promise<T> {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      authorization: `Bearer ${accessToken ?? SUPABASE_ANON_KEY}`,
      'content-type': 'application/json',
      ...init?.headers,
    },
  })
  if (!response.ok) {
    const body = await response.text()

    if (!retried && response.status === 401 && body.includes(JWT_NOT_YET_VALID)) {
      await new Promise((resolve) => setTimeout(resolve, 750))
      return rest<T>(path, init, true)
    }

    // PostgREST wraps a raised exception as {message, hint, ...}. The message is
    // written for a person -- fn.assert_balance prints both sides of the
    // equation and the imbalance -- so it is shown, not swallowed.
    try {
      const parsed = JSON.parse(body) as { message?: string; hint?: string }
      throw new Error(parsed.hint ? `${parsed.message} — ${parsed.hint}` : (parsed.message ?? body))
    } catch (error) {
      if (error instanceof Error && error.message !== '') throw error
      throw new Error(`${response.status}: ${body}`)
    }
  }
  if (response.status === 204) return undefined as T
  const text = await response.text()
  return (text === '' ? undefined : JSON.parse(text)) as T
}

async function rpc(name: string, args: Record<string, unknown>): Promise<void> {
  await rest<void>(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) })
}

export function fetchMachines(): Promise<Machine[]> {
  return rest<Machine[]>('machine?select=id,code,name_en,name_ur,process_type&order=code')
}

/**
 * The queue.
 *
 * Ordered severity first, then oldest first -- DP-01 M14. Both orderings are
 * applied by the database so a client that forgets cannot silently show a
 * ten-percent deviation below a routine one.
 */
export function fetchQueue(machineId: string | null, process: string | null): Promise<QueueRow[]> {
  const query = new URLSearchParams()
  query.set('select', '*')
  query.set('order', 'severity.desc,submitted_at.asc')
  if (machineId !== null) query.set('machine_id', `eq.${machineId}`)
  if (process !== null) query.set('process_type', `eq.${process}`)
  return rest<QueueRow[]>(`v_approval_queue?${query.toString()}`)
}

export function fetchReview(jobCardId: string): Promise<ReviewRow[]> {
  return rest<ReviewRow[]>(`v_job_card_review?select=*&job_card_id=eq.${jobCardId}`)
}

export function fetchInputs(jobCardId: string): Promise<LotLine[]> {
  return rest<LotLine[]>(
    `job_input?select=weight_kg,lot:lot_id(id,lot_code,lot_type,weight_kg,width_mm,thickness_mm)` +
      `&job_card_id=eq.${jobCardId}`
  )
}

export function fetchOutputs(jobCardId: string): Promise<LotLine[]> {
  return rest<LotLine[]>(
    `job_output?select=weight_kg,lot:lot_id(id,lot_code,lot_type,weight_kg,width_mm,thickness_mm)` +
      `&job_card_id=eq.${jobCardId}`
  )
}

export function fetchScrap(jobCardId: string): Promise<ScrapRow[]> {
  return rest<ScrapRow[]>(
    `scrap_entry?select=weight_kg,is_derived,note,photo_path,` +
      `scrap_reason:scrap_reason_id(code,label_en,label_ur)&job_card_id=eq.${jobCardId}`
  )
}

/**
 * Where this steel came from — reused from M08 rather than reimplemented.
 * The wrapper is gated on the caller being able to see the entry lot.
 */
export function fetchLotAncestry(lotId: string): Promise<
  {
    depth: number
    lot_code: string
    weight_kg: string
    machine_code: string | null
    heat_no: string | null
  }[]
> {
  return rest('rpc/lot_ancestry', { method: 'POST', body: JSON.stringify({ p_lot_id: lotId }) })
}

/**
 * Prior deviations at this machine or by this operator.
 *
 * DP-01 M14: "Pattern is what turns an anomaly into a finding." One card at 8%
 * is a bad day; the same machine at 8% every shift for a week is a leaking
 * seal, and the supervisor cannot see that from the card in front of him.
 */
export function fetchPriorDeviations(
  machineId: string,
  workerId: string,
  excludeJobCardId: string
): Promise<DeviationRow[]> {
  const query = new URLSearchParams()
  query.set(
    'select',
    'job_card_id,shift_date,process_type,status,loss_pct,tolerance_verdict,machine_code,worker_code'
  )
  query.set('or', `(machine_id.eq.${machineId},worker_id.eq.${workerId})`)
  query.set('job_card_id', `neq.${excludeJobCardId}`)
  query.set('order', 'shift_date.desc')
  query.set('limit', '12')
  return rest<DeviationRow[]>(`v_job_card_review?${query.toString()}`)
}

export function fetchShiftSummary(): Promise<ShiftSummaryRow[]> {
  return rest<ShiftSummaryRow[]>(
    'v_shift_summary?select=*&order=shift_date.desc,shift_code.asc&limit=30'
  )
}

export function fetchShiftScrap(shiftDate: string, shiftId: string): Promise<ShiftScrapRow[]> {
  return rest<ShiftScrapRow[]>(
    `v_shift_scrap_by_reason?select=*&shift_date=eq.${shiftDate}&shift_id=eq.${shiftId}`
  )
}

// --- the three verbs -------------------------------------------------------
//
// Thin on purpose. Every rule they enforce lives in the database: the balance
// gate, the plant scope, the column scope, and the requirement that a rejection
// carries a reason. This layer only names them.

export function approveCard(jobCardId: string): Promise<void> {
  return rpc('approve_job_card', { p_job_card_id: jobCardId })
}

export function rejectCard(jobCardId: string, note: string): Promise<void> {
  return rpc('reject_job_card', { p_job_card_id: jobCardId, p_note: note })
}

export function reopenCard(jobCardId: string, reason: string): Promise<void> {
  return rpc('reopen_job_card', { p_job_card_id: jobCardId, p_reason: reason })
}
