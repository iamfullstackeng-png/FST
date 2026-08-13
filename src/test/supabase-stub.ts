/**
 * A stand-in for the supabase client, for component tests.
 *
 * ---------------------------------------------------------------------------
 * WHY A STUB AND NOT THE REAL CLIENT
 * ---------------------------------------------------------------------------
 *
 * The rules these tests assert are about what an operator SEES — which lot is
 * in hand, what the screen says after a save. None of that is a claim about
 * PostgREST, and the DB-backed suites in the node lane already cover the parts
 * that are.
 *
 * It also has to be a stub for a duller reason: `shared/lib/supabase` throws at
 * import time when VITE_SUPABASE_URL is unset, which is the correct behaviour
 * for the app and fatal for a test runner.
 *
 * The stub is deliberately thin. It supports the query shapes the operator
 * screens actually use and nothing else, so an unsupported call fails loudly
 * rather than quietly returning an empty result — an empty result is precisely
 * the thing this codebase refuses to let mean two things.
 */

export type StubRow = Record<string, unknown>

export interface StubState {
  /** Rows per table/view name. Filters are applied over these. */
  tables: Record<string, StubRow[]>
  /**
   * The signed-in account, or null for "no session".
   *
   * `userId` matters as much as the email: anything reading the caller's own
   * worker row matches on `auth_user_id`, and a stub with no id silently
   * returns nobody — which a screen would render as "no role", not as an error.
   */
  session: { email: string; accessToken: string; userId?: string } | null
  /** Result for `supabase.rpc(name, args)`, keyed by function name. */
  rpc: Record<string, { data?: unknown; error?: { message: string } }>
  /** Every rpc call made, so a test can assert what was sent. */
  rpcCalls: { name: string; args: unknown }[]
  /**
   * Tables whose next select must fail, keyed by name.
   *
   * The point is to test the difference between "the query failed" and "there
   * is nothing here" — a distinction this codebase treats as load-bearing, and
   * one that cannot be exercised without being able to make a read fail.
   */
  selectFailures: Record<string, string>
}

export const stubState: StubState = {
  tables: {},
  session: null,
  rpc: {},
  rpcCalls: [],
  selectFailures: {},
}

export function resetStub(): void {
  stubState.tables = {}
  stubState.session = null
  stubState.rpc = {}
  stubState.rpcCalls = []
  stubState.selectFailures = {}
}

/** Makes reads of `table` fail until the stub is reset. */
export function failNextSelect(table: string, message: string): void {
  stubState.selectFailures[table] = message
}

/**
 * One query builder.
 *
 * Thenable rather than a promise, because supabase-js lets a caller either
 * await the chain directly (`await q.select().eq()`) or finish it with
 * `.maybeSingle()`. Both shapes appear in the operator screens.
 */
function makeQuery(table: string) {
  let rows = [...(stubState.tables[table] ?? [])]
  const failure = stubState.selectFailures[table]
  const err = failure === undefined ? null : { message: failure }

  const chain = {
    select: () => chain,
    order: () => chain,
    eq(column: string, value: unknown) {
      rows = rows.filter((r) => r[column] === value)
      return chain
    },
    /**
     * PostgREST `cs.` — array containment.
     *
     * Real semantics, not a stub that always matches: the process log filters a
     * lot's history with `lot_ids=cs.{id}`, and a `contains` that ignored its
     * argument would let a test pass while the screen showed every stage in the
     * plant.
     */
    contains(column: string, value: unknown) {
      const wanted = Array.isArray(value) ? value : [value]
      rows = rows.filter((r) => {
        const actual = r[column]
        if (!Array.isArray(actual)) return false
        return wanted.every((w) => actual.includes(w))
      })
      return chain
    },
    limit(n: number) {
      rows = rows.slice(0, n)
      return chain
    },
    /** Writes resolve as accepted unless the table is marked failing. */
    insert: () => Promise.resolve({ error: err }),
    update: () => chain,
    maybeSingle: () =>
      Promise.resolve(err === null ? { data: rows[0] ?? null, error: null } : { data: null, error: err }),
    single: () =>
      Promise.resolve(
        err !== null
          ? { data: null, error: err }
          : rows[0] === undefined
            ? { data: null, error: { message: 'no rows' } }
            : { data: rows[0], error: null }
      ),
    then<T>(
      onfulfilled?: (v: { data: StubRow[] | null; error: { message: string } | null }) => T,
      onrejected?: (reason: unknown) => T
    ) {
      return Promise.resolve(
        err === null ? { data: rows, error: null } : { data: null, error: err }
      ).then(onfulfilled, onrejected)
    },
  }

  return chain
}

export function createStub() {
  return {
    from: (table: string) => makeQuery(table),
    rpc: (name: string, args: unknown) => {
      stubState.rpcCalls.push({ name, args })
      const result = stubState.rpc[name] ?? { data: null }
      return Promise.resolve({ data: result.data ?? null, error: result.error ?? null })
    },
    auth: {
      getSession: () =>
        Promise.resolve({
          data: {
            session:
              stubState.session === null
                ? null
                : { access_token: stubState.session.accessToken },
          },
        }),
      getUser: () =>
        Promise.resolve({
          data: {
            user:
              stubState.session === null
                ? null
                : {
                    // Defaults to 'u1' so a fixture only has to set the email.
                    id: stubState.session.userId ?? 'u1',
                    email: stubState.session.email,
                  },
          },
        }),
      signInWithPassword: ({ email }: { email: string }) => {
        stubState.session = { email, accessToken: 'stub-token' }
        return Promise.resolve({
          data: { session: { access_token: 'stub-token' } },
          error: null,
        })
      },
      signOut: () => {
        stubState.session = null
        return Promise.resolve({ error: null })
      },
      // Not a vi.fn(): a spy's type cannot be named across the package boundary
      // (TS2742), and nothing asserts on this call — the client just wants a
      // subscription handle back.
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
    },
  }
}
