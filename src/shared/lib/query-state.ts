/**
 * THE SYSTEM MUST NEVER STATE A NEGATIVE FACT IT DID NOT DETERMINE.
 *
 * "No lots match." "No history." "No heat number on this chain." "Nothing
 * pending." "No scrap recorded." Every one of those is a CLAIM about the
 * physical world, and every one of them requires a query that succeeded and
 * returned zero rows. An absent answer and a zero answer are different things.
 *
 * The failure this exists to prevent has now shipped four times in this project
 * — the audit rules, the definer view, M03's status gate, and three lot screens
 * — always in the same shape: something returns success while having determined
 * nothing, and the screen renders the confident version of it. On a genealogy
 * screen "no heat number on this chain" produced by a dropped connection is the
 * system asserting something false about steel sitting in a yard, and somebody
 * downstream believes it.
 *
 * So the four states are named, and `failed` outranks everything. In particular
 * it outranks staleness: a result keyed to an older request must never reset the
 * error to null on its way past, which is exactly how the approval queue came to
 * render "nothing is waiting for you" while failing every five seconds.
 */

export type QueryState<T> =
  /** A request is outstanding and nothing has been determined yet. */
  | { kind: 'loading' }
  /** A request completed and did not answer. Nothing may be claimed. */
  | { kind: 'failed'; message: string }
  /** A request succeeded and the answer is genuinely nothing. */
  | { kind: 'empty' }
  /** A request succeeded and there is something to show. */
  | { kind: 'ready'; data: T }

export interface ResolveInput<T> {
  /** Non-null once a request has failed. Never cleared by staleness. */
  error: string | null
  /** True once a request for the CURRENT inputs has completed. */
  settled: boolean
  data: T
  /** Whether a successful answer counts as nothing. */
  isEmpty: (data: T) => boolean
}

export function resolveQuery<T>({ error, settled, data, isEmpty }: ResolveInput<T>): QueryState<T> {
  // First, and deliberately before the staleness check. An error that is one
  // request out of date is still an error; discarding it is how a broken screen
  // starts looking like a quiet one.
  if (error !== null) return { kind: 'failed', message: error }

  // Carrying data through while a newer request is in flight is fine -- showing
  // the previous answer beats flashing empty -- but claiming NOTHING before the
  // current request has answered is not.
  if (!isEmpty(data)) return { kind: 'ready', data }
  if (!settled) return { kind: 'loading' }
  return { kind: 'empty' }
}

/** `isEmpty` for the common case. */
export function isEmptyArray<T>(rows: readonly T[]): boolean {
  return rows.length === 0
}
