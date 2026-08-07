import { createClient } from '@supabase/supabase-js'

import type { Database } from './database.types'

/**
 * The Supabase client. SYSTEM_DESIGN §3, §9.
 *
 * Typed with the generated `Database`, so a column renamed in a migration
 * surfaces as a type error at the next `pnpm db:types` rather than as a runtime
 * `undefined`.
 *
 * The anon key is safe in the bundle: SYSTEM_DESIGN §6 puts the access boundary
 * in RLS, not in key secrecy. The service-role key must never appear here — it
 * bypasses RLS entirely, and anything `VITE_`-prefixed ships to every tablet on
 * the shop floor.
 */

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

// Fail at startup, loudly. A client that boots with a missing key produces
// confusing "not authorised" errors on the floor instead of naming the cause.
if (!url || !anonKey) {
  throw new Error(
    'Supabase is not configured. Copy .env.example to .env.local and set ' +
      'VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (`pnpm db:status` prints both).'
  )
}

export const supabase = createClient<Database>(url, anonKey, {
  auth: {
    // A wall tablet stays signed in across shifts; the operator never sees a
    // login screen mid-entry because a token quietly expired.
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
  },
})
