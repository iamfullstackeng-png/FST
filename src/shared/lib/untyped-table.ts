import { supabase } from '@/shared/lib/supabase'

/**
 * A narrow, deliberately-typed door to tables and views the generated types do
 * not know about yet.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS NECESSARY AND WHY IT IS TEMPORARY
 * ---------------------------------------------------------------------------
 *
 * `pnpm db:types` introspects the schema by shelling out to a container, and
 * this machine's Docker engine is down — the same outage that put the project on
 * a hosted database. So every view and table added since then is real in the
 * database and absent from `database.types.ts`.
 *
 * The choice is between hand-editing a generated file — which the next
 * successful `db:types` silently reverts, taking the hand-written entry with it,
 * and giving no warning that it has — and one contained accessor. This is the
 * second.
 *
 * WHEN DOCKER IS BACK: run `pnpm db:types`, then delete this file and let the
 * compiler point at every call site. The interfaces the callers declare are the
 * contract in the meantime, and they are checked against reality by tests rather
 * than by the compiler.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT DELIBERATELY IS NOT
 * ---------------------------------------------------------------------------
 *
 * Not a query builder, and not `any`. Every method below is one PostgREST verb
 * these screens actually use, and each returns a shape the caller must declare.
 * The escape hatch is the untyped TABLE NAME, not untyped data: a caller still
 * says what rows it expects, and a wrong column name is still a runtime error
 * that the api layer turns into a thrown message rather than an empty list.
 *
 * `src/features/process-log/api.ts` and `src/features/master-data/hooks/` each
 * grew their own copy of this cast before it existed. They are not migrated here
 * — they belong to work in flight — but when `db:types` runs, all three go.
 */

export interface UntypedQuery<Row> {
  select: (columns: string) => UntypedQuery<Row>
  eq: (column: string, value: unknown) => UntypedQuery<Row>
  neq: (column: string, value: unknown) => UntypedQuery<Row>
  gte: (column: string, value: unknown) => UntypedQuery<Row>
  lte: (column: string, value: unknown) => UntypedQuery<Row>
  order: (column: string, opts?: { ascending?: boolean }) => UntypedQuery<Row>
  limit: (n: number) => UntypedQuery<Row>
  update: (values: Record<string, unknown>) => UntypedQuery<Row>
  insert: (values: Record<string, unknown>) => UntypedQuery<Row>
  then: (
    onfulfilled: (v: { data: Row[] | null; error: { message: string } | null }) => unknown
  ) => Promise<unknown>
}

/** A table or view the generated types have not caught up with. */
export function untypedTable<Row>(name: string): UntypedQuery<Row> {
  return (supabase as unknown as { from: (t: string) => UntypedQuery<Row> }).from(name)
}

/** An RPC the generated types have not caught up with. */
export async function untypedRpc<Row>(
  name: string,
  args: Record<string, unknown>
): Promise<{ data: Row[] | null; error: { message: string } | null }> {
  return (
    supabase as unknown as {
      rpc: (
        n: string,
        a: Record<string, unknown>
      ) => Promise<{
        data: Row[] | null
        error: { message: string } | null
      }>
    }
  ).rpc(name, args)
}

/**
 * Runs a query and THROWS on error. It does not return [].
 *
 * The rule this codebase keeps relearning, and every screen in it is built
 * around: a failed request and an empty result must never render the same. "No
 * stock" is a claim about the plant that someone will act on; "the stock did not
 * load" is a claim about the network. Collapsing the first into the second is
 * how a sidebar came to read "Stock 0" over a full yard.
 */
export async function runQuery<Row>(query: UntypedQuery<Row>, what: string): Promise<Row[]> {
  const { data, error } = await query
  if (error !== null) throw new Error(`${what}: ${error.message}`)
  return data ?? []
}
