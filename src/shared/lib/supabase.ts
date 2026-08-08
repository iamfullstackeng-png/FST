import { createClient } from '@supabase/supabase-js'

import type { Database } from './database.types'
import { currentToken } from './session'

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
  // ---------------------------------------------------------------------------
  // The token comes from the SHARED session store, not from supabase-js's own.
  // ---------------------------------------------------------------------------
  //
  // Every screen must agree on who is signed in. Agent B's features authenticate
  // through shared/lib/session (a GoTrue call, token in sessionStorage), and
  // this client previously kept a separate supabase-js session that was always
  // empty -- so /office/skus and /operator/pickling sent the ANON key on every
  // request and 401'd regardless of who had signed in elsewhere. M04 grants anon
  // nothing, correctly.
  //
  // `accessToken` is called per request, so a sign-in on any screen takes effect
  // on the next call from any other, with no reload and no second store to keep
  // in step. Two session stores in one app is one more than can ever be right.
  accessToken: () => Promise.resolve(currentToken() ?? ''),
})
