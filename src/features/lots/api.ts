/**
 * Data access for the lot screens.
 *
 * The shared typed client, not a hand-rolled fetch layer. The original was ~80
 * lines of PostgREST URL building, written when M05 was still in flight and
 * taking a dependency on a package.json under active edit would have made
 * neither branch buildable. That reason expired when the two branches met.
 *
 * Dropping it settles the session question by construction: this module never
 * sees an access token, so it cannot hold a stale one. supabase-js attaches the
 * header, persists the session and refreshes it before expiry — a wall tablet
 * open for an eight-hour shift keeps working, which the token store this file
 * used to read from did not.
 *
 * Every request still carries the caller's own identity and RLS is still the
 * access boundary (SYSTEM_DESIGN §3, §6). There is no filtering here that the
 * database is not already doing, and there must never be. If a screen shows a
 * lot the user should not see, the bug is a policy, not a query.
 */

import type { PostgrestError } from '@supabase/supabase-js'

import { supabase } from '@/shared/lib/supabase'

import type {
  GenealogyRow,
  LotFilters,
  LotJobCardLink,
  LotPage,
  LotRow,
  Machine,
  ScrapRow,
} from './types'
import { EMPTY_PAGE } from './types'

/**
 * Turns a PostgREST error into something a person can act on.
 *
 * `hint` is not decoration here: the database's own exceptions are written to
 * be read — fn.assert_balance prints both sides of the equation and the size of
 * the imbalance. Dropping it would leave a supervisor with "400 Bad Request"
 * where the system had already explained itself.
 */
function fail(error: PostgrestError, what: string): never {
  throw new Error(error.hint ? `${error.message} — ${error.hint}` : `${what}: ${error.message}`)
}

function rows<T>(result: { data: T[] | null; error: PostgrestError | null }, what: string): T[] {
  if (result.error !== null) fail(result.error, what)
  // A successful response with no body is not the same as an empty result set,
  // but PostgREST does not produce one for a select. `?? []` here would be the
  // silent-no-op shape, so the null is treated as the error it would be.
  return result.data ?? []
}

/**
 * Machines, fetched once and joined to lots in the browser.
 *
 * lot.current_machine_id is a COMPOSITE foreign key — (current_machine_id,
 * plant_id) -> machine(id, plant_id), so a lot cannot be staged at another
 * plant's machine. PostgREST does not build an embedding for a composite key,
 * so the join happens here instead. Six rows; it is not worth a view.
 */
export async function fetchMachines(): Promise<Machine[]> {
  return rows(
    await supabase.from('machine').select('id,code,name_en,name_ur,process_type').order('code'),
    'machine'
  )
}

const LOT_COLUMNS =
  'id,lot_code,lot_type,status,weight_kg,width_mm,thickness_mm,piece_count,' +
  'parent_lot_id,coil_receipt_id,current_machine_id,location,created_at'

/**
 * How many rows the browser shows, and the reason it asks for one more.
 *
 * The footer used to say "limit reached" when the row count EQUALLED the cap.
 * That is a statement about rows the query never looked at, inferred from a
 * coincidence: a yard holding exactly 200 matching lots got told there were
 * more, and a yard holding 201 could not tell the difference. Asking for 201
 * and keeping 200 makes the claim something the database answered — the 201st
 * row either came back or it did not.
 *
 * Same rule as the empty list: never state a fact the system did not determine.
 */
const PAGE_SIZE = 200

/**
 * The browser list.
 *
 * Stage is a property of the MACHINE a lot is standing at, so filtering by
 * stage means filtering by the set of machines that perform it — resolved by
 * the caller, which already has the machine list.
 */
export async function fetchLots(
  filters: LotFilters,
  machineIdsForStage: string[] | null
): Promise<LotPage> {
  let query = supabase
    .from('lot')
    .select(LOT_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(PAGE_SIZE + 1)

  const search = filters.search.trim()
  if (search !== '') query = query.ilike('lot_code', `%${search}%`)
  if (filters.status !== 'all') query = query.eq('status', filters.status)

  if (filters.machineId !== 'all') {
    query = query.eq('current_machine_id', filters.machineId)
  } else if (machineIdsForStage !== null) {
    // No machine performs this stage: ask for nothing rather than everything.
    if (machineIdsForStage.length === 0) return EMPTY_PAGE
    query = query.in('current_machine_id', machineIdsForStage)
  }
  if (filters.from !== '') query = query.gte('created_at', filters.from)
  if (filters.to !== '') query = query.lte('created_at', `${filters.to}T23:59:59`)

  const page = rows<LotRow>(await query.returns<LotRow[]>(), 'lot')
  return { rows: page.slice(0, PAGE_SIZE), more: page.length > PAGE_SIZE }
}

/** One generation down. This is what makes the tree lazy — see GenealogyTree. */
export async function fetchChildren(parentLotId: string): Promise<LotRow[]> {
  return rows<LotRow>(
    await supabase
      .from('lot')
      .select(LOT_COLUMNS)
      .eq('parent_lot_id', parentLotId)
      .order('lot_code')
      .returns<LotRow[]>(),
    'lot children'
  )
}

/** The whole chain up to the root coil and its heat number. Bounded and small. */
export async function fetchAncestry(lotId: string): Promise<GenealogyRow[]> {
  return rows<GenealogyRow>(
    await supabase.rpc('lot_ancestry', { p_lot_id: lotId }).returns<GenealogyRow[]>(),
    'lot_ancestry'
  )
}

const CARD_LINK = 'weight_kg,job_card:job_card_id(id,process_type,shift_date,status,machine_id)'

export async function fetchConsumedBy(lotId: string): Promise<LotJobCardLink[]> {
  return rows<LotJobCardLink>(
    await supabase
      .from('job_input')
      .select(CARD_LINK)
      .eq('lot_id', lotId)
      .returns<LotJobCardLink[]>(),
    'job_input'
  )
}

export async function fetchProducedBy(lotId: string): Promise<LotJobCardLink[]> {
  return rows<LotJobCardLink>(
    await supabase
      .from('job_output')
      .select(CARD_LINK)
      .eq('lot_id', lotId)
      .returns<LotJobCardLink[]>(),
    'job_output'
  )
}

/**
 * Scrap booked against the cards that consumed this lot.
 *
 * DP-01 M12: scrap is never one lumped number — a row per category, because
 * each has a different cause and a different person accountable. The detail
 * panel shows them separately for the same reason.
 */
export async function fetchScrapForCards(jobCardIds: string[]): Promise<ScrapRow[]> {
  if (jobCardIds.length === 0) return []
  return rows<ScrapRow>(
    await supabase
      .from('scrap_entry')
      .select('weight_kg,is_derived,note,scrap_reason:scrap_reason_id(code,label_en,label_ur)')
      .in('job_card_id', jobCardIds)
      .returns<ScrapRow[]>(),
    'scrap_entry'
  )
}
