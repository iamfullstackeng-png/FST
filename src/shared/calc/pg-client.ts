/**
 * Test-only Postgres client for the parity suite.
 *
 * DP-01 M02: "Run the SQL against the local database; this is an integration
 * test and that is correct — mocking the database here would defeat the entire
 * purpose."
 *
 * Nothing in the application imports this. It exists so a test can ask Postgres
 * what it actually computes, rather than what we believe it computes.
 */

import { Client } from 'pg'

/**
 * Results come back as strings, deliberately.
 *
 * `pg` parses `numeric` to a JavaScript number by default, which would round it
 * to a double before the comparison — hiding exactly the drift this suite
 * exists to catch. Keeping the wire format and parsing at the call site means
 * the comparison is against what Postgres really returned.
 */
export interface PgCalcClient {
  /** Runs a scalar query and returns the raw text result, or null. */
  scalar(sql: string, params?: readonly unknown[]): Promise<string | null>
  /** Runs a query expected to raise, and resolves to the SQLSTATE code. */
  expectError(sql: string, params?: readonly unknown[]): Promise<string | null>
  end(): Promise<void>
}

const DEFAULT_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

function isErrorWithCode(value: unknown): value is { code: string } {
  return (
    typeof value === 'object' && value !== null && 'code' in value && typeof value.code === 'string'
  )
}

export async function connectCalcClient(): Promise<PgCalcClient> {
  const client = new Client({
    connectionString: process.env['SUPABASE_DB_URL'] ?? DEFAULT_URL,
  })
  await client.connect()

  return {
    async scalar(sql, params = []) {
      const result = await client.query<Record<string, string | null>>(sql, [...params])
      const row = result.rows[0]
      if (row === undefined) return null
      const first = Object.values(row)[0]
      return first ?? null
    },

    async expectError(sql, params = []) {
      try {
        await client.query(sql, [...params])
        return null
      } catch (error: unknown) {
        return isErrorWithCode(error) ? error.code : 'UNKNOWN'
      }
    },

    async end() {
      await client.end()
    },
  }
}
