import { useQuery } from '@tanstack/react-query'

import { supabase } from '@/shared/lib/supabase'
import type { Database } from '@/shared/lib/database.types'

/**
 * Lots the operator may consume, from agent B's v_lot_current.
 *
 * The view is already scoped by lot.current_machine_id under RLS, so this asks
 * for everything it can see rather than filtering by machine here — a client
 * filter would be a second, weaker copy of a rule the database already owns,
 * and the two would drift.
 */

export type LotRow = Database['public']['Views']['v_lot_current']['Row']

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
export function useAvailableLots(lotType: Database['public']['Enums']['lot_type']) {
  return useQuery({
    queryKey: ['v_lot_current', lotType],
    queryFn: async (): Promise<LotRow[]> => {
      const { data, error } = await supabase
        .from('v_lot_current')
        .select('*')
        .eq('lot_type', lotType)
        .order('lot_code')

      // Thrown, not returned as []. TanStack Query then reports isError, and
      // the picker can say "could not load" instead of "nothing here".
      if (error) throw new Error(error.message)
      return data
    },
    // A lot consumed by another operator should disappear reasonably quickly;
    // this is not master data.
    staleTime: 15_000,
  })
}
