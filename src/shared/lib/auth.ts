import { supabase } from './supabase'
import { clearToken, setToken } from './session'

/**
 * Sign-in for the whole app. supabase-js owns the session.
 *
 * Decided at review, on agent B's own argument against shared/lib/session:
 * supabase-js has `persistSession` and `autoRefreshToken` and that store had
 * neither. A GoTrue token lasts an hour; a wall tablet stays open for an
 * eight-hour shift, so the old store would have started 401ing mid-shift with
 * nothing to distinguish it from a network fault.
 *
 * Operators sign in with a 6-digit PIN, not a password (SYSTEM_DESIGN §6:
 * "never a password, because they will share passwords and destroy the audit
 * trail's value"). The seed stores each operator's PIN as their auth password,
 * so both paths go through the same call today; when M05's real PIN flow lands
 * it replaces `signInWithPin` and nothing else.
 */

export interface SignInResult {
  accessToken: string
}

/**
 * TRANSITIONAL BRIDGE, delete with session.ts.
 *
 * Agent B's two api.ts files still read the token from shared/lib/session, and
 * they are being converted in parallel rather than in the same commit. Mirroring
 * the token there keeps their screens working during the changeover instead of
 * leaving a window where /lots and /approvals are signed out.
 *
 * It is a mirror, never a source: supabase-js is authoritative and refreshes on
 * its own. Once B's conversion lands, this function and session.ts both go.
 */
function mirrorToLegacyStore(accessToken: string | null): void {
  if (accessToken === null) clearToken()
  else setToken(accessToken)
}

export async function signIn(email: string, password: string): Promise<SignInResult> {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password })
  if (error) throw new Error(error.message)

  const accessToken = data.session?.access_token
  if (accessToken === undefined) {
    throw new Error('sign-in returned no session')
  }

  mirrorToLegacyStore(accessToken)
  return { accessToken }
}

/**
 * Operator sign-in by PIN. SYSTEM_DESIGN §6.
 *
 * Takes the worker's email rather than asking the operator for it — the tablet
 * is bolted to one machine and knows whose station it is. What the operator
 * types is six digits, on the same keypad they use for weights.
 */
export async function signInWithPin(email: string, pin: string): Promise<SignInResult> {
  return signIn(email, pin)
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut()
  mirrorToLegacyStore(null)
}

/**
 * Resolves the current session once at startup.
 *
 * `getSession` reads what persistSession restored, so a tablet reopened after a
 * shift break is still signed in and the operator does not meet a login screen
 * holding a coil.
 */
export async function currentSession(): Promise<string | null> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token ?? null
  mirrorToLegacyStore(token)
  return token
}
