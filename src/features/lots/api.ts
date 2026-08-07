/**
 * Data access for the lot screens.
 *
 * A direct PostgREST client rather than `@supabase/supabase-js`, deliberately:
 * this module is being built on its own branch alongside M05, and taking a
 * dependency on a package.json that is still in flight would make neither
 * branch buildable on its own. It is ~80 lines and swaps for the shared client
 * in one place when the two branches meet.
 *
 * Every request carries the caller's own access token. RLS is the access
 * boundary (SYSTEM_DESIGN §3, §6) — there is no filtering here that the
 * database is not already doing, and there must never be. If a screen shows a
 * lot the user should not see, the bug is a policy, not a query.
 */

import type { GenealogyRow, LotFilters, LotJobCardLink, LotRow, Machine, ScrapRow } from './types'

/**
 * Literal `import.meta.env.VITE_*` access, which is the only form Vite replaces
 * statically. Reading it through a variable or a cast leaves `undefined` in the
 * bundle and the app silently falls back to whatever default the code offers —
 * which is how the first version of this file spent a while talking to the
 * wrong database.
 *
 * No defaults, per src/vite-env.d.ts: "a missing one is a broken build, not a
 * runtime branch — validate at startup, fail loudly."
 */
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY

function env(): { url: string; anonKey: string } {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error(
      'VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY must be set — copy .env.example to .env.local'
    )
  }
  return { url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY }
}

let accessToken: string | null = null

export function currentToken(): string | null {
  return accessToken
}

/**
 * Signs in through GoTrue and keeps the access token for later requests.
 *
 * Office and supervisor sign in with email and password. Operators use a PIN
 * (SYSTEM_DESIGN §6) and do not reach these screens — the lot browser and the
 * genealogy tree are office/supervisor density by design (DP-01 M08 Part E).
 */
export async function signIn(email: string, password: string): Promise<void> {
  const { url, anonKey } = env()
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  if (!response.ok) {
    throw new Error(`sign-in failed (${response.status})`)
  }
  const body = (await response.json()) as { access_token?: string }
  if (!body.access_token) throw new Error('sign-in returned no access token')
  accessToken = body.access_token
}

export function signOut(): void {
  accessToken = null
}

async function rest<T>(path: string, init?: RequestInit): Promise<T> {
  const { url, anonKey } = env()
  const response = await fetch(`${url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: anonKey,
      authorization: `Bearer ${accessToken ?? anonKey}`,
      'content-type': 'application/json',
      ...init?.headers,
    },
  })
  if (!response.ok) {
    throw new Error(`${path.split('?')[0]}: ${response.status} ${await response.text()}`)
  }
  return (await response.json()) as T
}

/**
 * Machines, fetched once and joined to lots in the browser.
 *
 * lot.current_machine_id is a COMPOSITE foreign key — (current_machine_id,
 * plant_id) -> machine(id, plant_id), so a lot cannot be staged at another
 * plant's machine. PostgREST does not build an embedding for a composite key,
 * so the join happens here instead. Six rows; it is not worth a view.
 */
export function fetchMachines(): Promise<Machine[]> {
  return rest<Machine[]>('machine?select=id,code,name_en,name_ur,process_type&order=code')
}

const LOT_COLUMNS =
  'id,lot_code,lot_type,status,weight_kg,width_mm,thickness_mm,piece_count,' +
  'parent_lot_id,coil_receipt_id,current_machine_id,location,created_at'

/**
 * The browser list.
 *
 * Stage is a property of the MACHINE a lot is standing at, so filtering by
 * stage means filtering by the set of machines that perform it — resolved by
 * the caller, which already has the machine list.
 */
export function fetchLots(
  filters: LotFilters,
  machineIdsForStage: string[] | null
): Promise<LotRow[]> {
  const query = new URLSearchParams()
  query.set('select', LOT_COLUMNS)
  query.set('order', 'created_at.desc')
  query.set('limit', '200')

  if (filters.search.trim() !== '') {
    query.set('lot_code', `ilike.*${filters.search.trim()}*`)
  }
  if (filters.status !== 'all') {
    query.set('status', `eq.${filters.status}`)
  }
  if (filters.machineId !== 'all') {
    query.set('current_machine_id', `eq.${filters.machineId}`)
  } else if (machineIdsForStage !== null) {
    // No machine performs this stage: ask for nothing rather than everything.
    if (machineIdsForStage.length === 0) return Promise.resolve([])
    query.set('current_machine_id', `in.(${machineIdsForStage.join(',')})`)
  }
  if (filters.from !== '') query.append('created_at', `gte.${filters.from}`)
  if (filters.to !== '') query.append('created_at', `lte.${filters.to}T23:59:59`)

  return rest<LotRow[]>(`lot?${query.toString()}`)
}

/** One generation down. This is what makes the tree lazy — see GenealogyTree. */
export function fetchChildren(parentLotId: string): Promise<LotRow[]> {
  return rest<LotRow[]>(`lot?select=${LOT_COLUMNS}&parent_lot_id=eq.${parentLotId}&order=lot_code`)
}

/** The whole chain up to the root coil and its heat number. Bounded and small. */
export function fetchAncestry(lotId: string): Promise<GenealogyRow[]> {
  return rest<GenealogyRow[]>('rpc/lot_ancestry', {
    method: 'POST',
    body: JSON.stringify({ p_lot_id: lotId }),
  })
}

export function fetchConsumedBy(lotId: string): Promise<LotJobCardLink[]> {
  return rest<LotJobCardLink[]>(
    `job_input?select=weight_kg,job_card:job_card_id(id,process_type,shift_date,status,machine_id)` +
      `&lot_id=eq.${lotId}`
  )
}

export function fetchProducedBy(lotId: string): Promise<LotJobCardLink[]> {
  return rest<LotJobCardLink[]>(
    `job_output?select=weight_kg,job_card:job_card_id(id,process_type,shift_date,status,machine_id)` +
      `&lot_id=eq.${lotId}`
  )
}

/**
 * Scrap booked against the cards that consumed this lot.
 *
 * DP-01 M12: scrap is never one lumped number — a row per category, because
 * each has a different cause and a different person accountable. The detail
 * panel shows them separately for the same reason.
 */
export function fetchScrapForCards(jobCardIds: string[]): Promise<ScrapRow[]> {
  if (jobCardIds.length === 0) return Promise.resolve([])
  return rest<ScrapRow[]>(
    `scrap_entry?select=weight_kg,is_derived,note,scrap_reason:scrap_reason_id(code,label_en,label_ur)` +
      `&job_card_id=in.(${jobCardIds.join(',')})`
  )
}
