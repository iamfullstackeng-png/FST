import { supabase } from '@/shared/lib/supabase'

/**
 * Reads for the process log. One view, two questions.
 *
 * `v_process_log` returns one row per job card whichever way it is asked, so a
 * slitting card that produced thirty strips is one entry and not thirty.
 */

export interface ReasonCode {
  code: string
  label_en: string
  label_ur: string
  note: string | null
  weight_kg: number | null
}

export interface ProcessLogEntry {
  job_card_id: string
  process_type: string
  status: string

  started_at: string | null
  ended_at: string | null
  submitted_at: string | null
  /** When THIS DATABASE accepted the row. Not when the tablet captured it. */
  received_at: string | null
  /** The TABLET's claim about when the operator pressed save. Null before 0047. */
  captured_at: string | null
  /** received_at - captured_at, as a Postgres interval. Null when unknown. */
  sync_lag: string | null

  machine_code: string | null
  machine_name_en: string | null
  worker_name: string | null
  worker_code: string | null
  shift_code: string | null
  shift_name_en: string | null
  shift_date: string | null

  input_kg: number | null
  output_kg: number | null
  scrap_kg: number | null
  /** NULL means no loss figure was recorded. It does NOT mean zero. */
  loss_kg: number | null
  loss_pct: number | null

  derived_figures: string[] | null
  tolerance_verdict: string | null
  has_bands: boolean | null

  approved_by_name: string | null
  approved_at: string | null
  rejection_note: string | null

  reason_codes: ReasonCode[] | null
  input_lot_ids: string[] | null
  output_lot_ids: string[] | null
  /** Whatever this stage recorded beyond the balance. Items 4-6 extend it. */
  stage_values: Record<string, unknown> | null
}

/**
 * v_process_log IS NOT IN THE GENERATED TYPES YET.
 *
 * `pnpm db:types` shells out to a container to introspect the schema, and this
 * machine's Docker engine is down — the same outage that put this project on a
 * hosted database. So the view landed in 0043 without a matching entry in
 * `database.types.ts`.
 *
 * The choice was between hand-editing a generated file — which the next
 * successful `db:types` silently reverts, taking any hand-written type with it —
 * and one narrow accessor here. This is the second, for the same reason the
 * master-data hooks have one: a cast that is contained and explained beats a
 * lie in a file that claims to be generated.
 *
 * `ProcessLogEntry` above is the contract in the meantime, and it is checked
 * against reality by the tests rather than by the compiler. WHEN DOCKER IS
 * BACK: run `pnpm db:types` and delete this, and the compiler will tell you if
 * the interface above drifted from the view.
 */
interface ViewQuery {
  select: (columns: string) => ViewQuery
  eq: (column: string, value: unknown) => ViewQuery
  contains: (column: string, value: unknown) => ViewQuery
  order: (column: string, opts?: { ascending?: boolean }) => ViewQuery
  then: (
    onfulfilled: (v: {
      data: ProcessLogEntry[] | null
      error: { message: string } | null
    }) => unknown
  ) => Promise<unknown>
}

function view(): ViewQuery {
  return (supabase as unknown as { from: (t: string) => ViewQuery }).from('v_process_log')
}

/**
 * THROWS. It does not return [].
 *
 * The whole point of this screen is that a reader can tell what happened. An
 * empty history and a failed query render identically if the error is
 * swallowed, and "this coil has no recorded stages" is a claim about the plant
 * — one a supervisor would act on by going to ask an operator why they never
 * filed a card they in fact filed.
 */
async function run(query: ViewQuery): Promise<ProcessLogEntry[]> {
  const { data, error } = await query
  if (error !== null) throw new Error(error.message)
  return data ?? []
}

/** Every stage that touched this lot, newest first. */
export async function fetchLogForLot(lotId: string): Promise<ProcessLogEntry[]> {
  return run(
    view()
      .select('*')
      // Array containment. One row per card even when the card produced many
      // lots — see the note on the view.
      .contains('lot_ids', [lotId])
      .order('started_at', { ascending: false })
  )
}

/** The single stage a job card records. */
export async function fetchLogForCard(jobCardId: string): Promise<ProcessLogEntry[]> {
  return run(view().select('*').eq('job_card_id', jobCardId))
}
