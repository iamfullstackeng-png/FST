import { useEffect, useState } from 'react'

import { supabase } from '@/shared/lib/supabase'
import type { Database } from '@/shared/lib/database.types'

export type UserRole = Database['public']['Enums']['user_role']

/**
 * Which role the signed-in account holds.
 *
 * ---------------------------------------------------------------------------
 * WHY A SCREEN NEEDS THIS AT ALL, GIVEN RLS DECIDES
 * ---------------------------------------------------------------------------
 *
 * It does not need it to be SAFE. `coil_receipt_insert_office` is the authority
 * and refuses a supervisor whatever this returns; SYSTEM_DESIGN §3 is explicit
 * that the database is the boundary and the client may only display.
 *
 * It needs it to be HONEST. A supervisor opening Goods In got a fully populated
 * form — suppliers, grades, every field enabled — because reading that master
 * data is allowed. They filled it in, pressed Save, and got:
 *
 *     new row violates row-level security policy for table "coil_receipt"
 *
 * That is a true sentence and a useless one. It reads as a broken system rather
 * than as "this screen belongs to the office clerk", and the person holding the
 * challan has no way to tell which. The rule this project keeps returning to is
 * that empty and broken must not look the same; a refusal and a fault must not
 * either.
 *
 * So the role is read to CHOOSE THE SENTENCE, never to grant anything.
 *
 * `null` means "not determined" — a failed lookup, or no worker row. Screens
 * treat it as unknown rather than as "not permitted": guessing "denied" from a
 * failed query would hide a working screen behind a network blip, which is the
 * same failure in the other direction.
 */
export function useCurrentRole(): {
  role: UserRole | null
  /**
   * The plant this account works at.
   *
   * Needed for any INSERT into a plant-scoped table: every policy checks
   * `plant_id = authz.user_plant()`, and the client has to supply a value for
   * the check to pass. Read from the same worker row as the role so the two
   * cannot disagree.
   */
  plantId: string | null
  loading: boolean
} {
  const [role, setRole] = useState<UserRole | null>(null)
  const [plantId, setPlantId] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const { data: auth } = await supabase.auth.getUser()
      const uid = auth.user?.id
      if (uid === undefined) {
        if (!cancelled) setLoading(false)
        return
      }
      // Scoped to THIS account. `worker` is readable plant-wide, so a bare
      // select returns every colleague and `[0]` would be whoever sorted first
      // -- the owner, as it happens, which would have told a clerk they were
      // read-only.
      const { data, error } = await supabase
        .from('worker')
        .select('role, plant_id')
        .eq('auth_user_id', uid)
        .maybeSingle()
      if (cancelled) return
      setRole(error !== null ? null : (data?.role ?? null))
      setPlantId(error !== null ? null : (data?.plant_id ?? null))
      setLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  return { role, plantId, loading }
}
