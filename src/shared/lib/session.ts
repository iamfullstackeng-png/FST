/**
 * One access token for the whole app.
 *
 * Each feature used to hold its own module-level `accessToken`, so signing in
 * on /lots left /approvals signed out. Nobody notices that building one screen
 * at a time; it shows up the moment someone walks from the genealogy tree to
 * the approval queue in front of a client and is asked to sign in again.
 *
 * It is held in sessionStorage, not in a module variable. /lots and /approvals
 * are separate pages with no link between them, so moving from one to the other
 * means typing a URL, which reloads the bundle and resets every module. A
 * variable fixed the two features disagreeing; only persistence fixes walking
 * between them. Per-tab and gone when the tab closes, which is the right
 * lifetime for a demo scaffold.
 *
 * Scaffolding, like the sign-in panels it serves. M05 owns auth and a real
 * session — refresh tokens, expiry, PIN login for operators (SYSTEM_DESIGN §6).
 * One import to replace when that lands.
 */

const STORAGE_KEY = 'fst.session.access_token'

export function currentToken(): string | null {
  try {
    return sessionStorage.getItem(STORAGE_KEY)
  } catch {
    // Private-mode Safari throws on sessionStorage. Signed out is the safe
    // reading of "cannot tell", and the sign-in panel is one tap away.
    return null
  }
}

export function isSignedIn(): boolean {
  return currentToken() !== null
}

export function setToken(token: string): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, token)
  } catch {
    // Nothing to do but leave the caller signed out; every request will 401
    // loudly rather than silently returning nothing.
  }
}

export function clearToken(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    /* nothing stored, nothing to clear */
  }
}

/** Alias, so a feature can re-export the name its screens already call. */
export const signOut = clearToken

/**
 * Signs in through GoTrue and stores the token for every feature.
 *
 * Office and supervisor sign in with email and password. Operators use a PIN
 * (SYSTEM_DESIGN §6) and do not reach these screens.
 */
export async function signInWithPassword(
  url: string,
  anonKey: string,
  email: string,
  password: string
): Promise<void> {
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
  setToken(body.access_token)
}
