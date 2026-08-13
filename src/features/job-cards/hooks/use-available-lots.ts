import { useQuery } from '@tanstack/react-query'

import { supabase } from '@/shared/lib/supabase'
import type { Database } from '@/shared/lib/database.types'

/**
 * Lots the operator may consume, from agent B's v_lot_current.
 *
 * ---------------------------------------------------------------------------
 * LOT TYPE IS NOT ENOUGH. THE STAGE IS THE FILTER.
 * ---------------------------------------------------------------------------
 *
 * This asked only for `lot_type`, and four of the six stages — HR cutter,
 * pickling, rolling and slitting — all declare `inputLotType: 'coil'`. So every
 * one of those four screens listed EVERY available coil in the plant,
 * regardless of which machine the steel was actually sitting at.
 *
 * Two things were wrong with that, and the second is the serious one:
 *
 *   It looked broken. Four screens showing an identical list is what a plant
 *   owner reads as "the modules are all the same screen with a calculator" —
 *   which is how this was in fact reported.
 *
 *   It let steel skip the route. A coil fresh off the weighbridge could be
 *   picked at SLITTING, jumping the cutter, the pickle line and the mill. The
 *   card would balance — slitting's arithmetic works on any coil — and the
 *   yield reports would show a coil that was never pickled, with no error
 *   raised anywhere. SYSTEM_DESIGN §2 calls the width chain "critical" for
 *   exactly this reason.
 *
 * `v_lot_current.stage` is the process_type of the machine the lot is currently
 * at, which is precisely "which stage is this steel ready for". Filtering on it
 * makes the route structural rather than a thing operators are trusted to know.
 *
 * The filter is a WHERE clause on a view the database already scopes by RLS,
 * not a re-implementation of a rule — it narrows what is asked for, it does not
 * decide what is permitted.
 */

/**
 * A row of the picker.
 *
 * `nickname` is added by hand because `pnpm db:types` shells out to a container
 * to introspect the schema and this machine's Docker engine is down — the same
 * outage that put the project on a hosted database. 0055 added the column to
 * v_lot_current; the generated types predate it.
 *
 * The intersection is deliberate rather than a cast at each use: it is ONE place
 * to delete. WHEN DOCKER IS BACK: run `pnpm db:types`, remove the `&` clause,
 * and the compiler will confirm the column is really there rather than taking
 * this file's word for it.
 */
export type LotRow = Database['public']['Views']['v_lot_current']['Row'] & {
  nickname: string | null
}

/**
 * EMPTY AND BROKEN MUST NOT LOOK THE SAME.
 *
 * The project-wide rule from B's M14, and the lot picker is where it bites
 * hardest. "No lots available" and "the query failed" render identically if the
 * hook collapses both to an empty array — and the operator's reading of an
 * empty picker is "there is no steel at my machine", which is a fact about the
 * plant, not about the network.
 *
 * Acting on that wrong fact means walking to the supervisor to report missing
 * steel that is physically present. So the two states are kept distinct all the
 * way to the screen: an error is thrown, never swallowed into [].
 */
export function useAvailableLots(
  lotType: Database['public']['Enums']['lot_type'],
  /**
   * The stage this screen is. Lots waiting at any other machine are not this
   * operator's to consume.
   *
   * Optional so the stock browser and other read-only callers can still ask for
   * everything of a type. A job card screen must always pass it.
   */
  stage?: Database['public']['Enums']['process_type']
) {
  return useQuery({
    queryKey: ['v_lot_current', lotType, stage ?? 'any'],
    queryFn: async (): Promise<LotRow[]> => {
      let query = supabase.from('v_lot_current').select('*').eq('lot_type', lotType)
      if (stage !== undefined) query = query.eq('stage', stage)
      const { data, error } = await query.order('lot_code')

      // Thrown, not returned as []. TanStack Query then reports isError, and
      // the picker can say "could not load" instead of "nothing here".
      if (error) throw new Error(error.message)
      // Cast for the `nickname` widening above, and only for that — the shape is
      // otherwise the generated one. Goes away with the next `pnpm db:types`.
      return data as LotRow[]
    },
    // A lot consumed by another operator should disappear reasonably quickly;
    // this is not master data.
    staleTime: 15_000,
  })
}
