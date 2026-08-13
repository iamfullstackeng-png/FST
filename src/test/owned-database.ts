/**
 * A throwaway Postgres database that one test file owns, on a DIRECT connection.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS
 * ---------------------------------------------------------------------------
 *
 * `lot-code-concurrency.test.ts` opens sixteen simultaneous client connections,
 * because the race it exists to prove only happens when sixteen transactions
 * genuinely overlap. Pointed at Supabase's session-mode pooler — which caps a
 * project at fifteen clients — it died on
 *
 *     EMAXCONNSESSION: max clients reached in session mode
 *
 * partway through the first test. That was recorded as a known environment gap.
 * It was worse than a gap. The file died BEFORE `afterAll` ran, so every lot it
 * had already minted stayed in the database: one coil receipt and seventeen
 * phantom lots in the demo database, sitting in the lots browser and counted in
 * stock, against roughly two dozen real ones. A demo screen showing a yard half
 * full of steel nobody received is not a skipped guarantee, it is a wrong answer
 * in front of the client.
 *
 * The fix is not fewer workers. Sixteen is the test: lowering it to fit under
 * the cap leaves a green test that no longer exercises contention, which is
 * worse than a red one because it also stops anyone looking.
 *
 * The fix is that the test stops borrowing a shared database. This creates one
 * for it — named, migrated, used, and dropped — on a direct connection with no
 * pooler in front of it. Residue is then impossible rather than merely tidied
 * up: the teardown drops the whole database, and a crash that skips the teardown
 * leaves debris only inside a scratch database that the next run deletes.
 *
 * ---------------------------------------------------------------------------
 * WHY IT REFUSES A POOLER RATHER THAN COPING WITH ONE
 * ---------------------------------------------------------------------------
 *
 * `SUPABASE_DB_URL` in this project points at the hosted demo through the
 * session pooler. Any helper that silently fell back to it would reintroduce
 * exactly the failure above the first time someone ran the suite with the demo
 * environment loaded. So a pooled host is a hard error with a message that says
 * what to set instead — see `assertDirect`.
 */

import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

import { Client } from 'pg'

/**
 * Where to build the scratch database.
 *
 * Set `FST_TEST_DIRECT_DB_URL` to a direct (non-pooled) superuser connection.
 * With nothing set, these two are tried in order and the first that answers
 * wins — they are the local Postgres this project runs against, in the two
 * places it lives:
 *
 *   54322  the `supabase start` stack, which is what `pnpm db:reset` targets
 *   5432   a Postgres installed on the machine itself
 *
 * Two well-known local ports, tried once. Not a search — if neither answers the
 * error names the variable to set.
 */
const FALLBACK_URLS = [
  'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  'postgresql://postgres:postgres@127.0.0.1:5432/postgres',
]

/** Every database this helper has ever made starts with this. Cleanup keys on it. */
const PREFIX = 'fst_owned_'

const MIGRATIONS_DIR = fileURLToPath(new URL('../../supabase/migrations', import.meta.url))

export interface OwnedDatabase {
  /** Connection string for the fresh, fully migrated database. */
  url: string
  /** Drops it. Safe to call twice; safe to call after a failure. */
  drop: () => Promise<void>
}

/**
 * The one rule this module exists to enforce.
 *
 * Supabase's poolers are reachable at `*.pooler.supabase.com`, and the session
 * one caps clients per project. A concurrency test behind it is not a test.
 */
function assertDirect(url: string): void {
  if (/pooler\./i.test(url) || /:6543\b/.test(url)) {
    throw new Error(
      `Refusing to build a scratch database through a connection pooler (${redact(url)}). ` +
        'This helper exists because a pooled endpoint caps concurrent clients and breaks the ' +
        'very contention the tests using it are written to prove. Point FST_TEST_DIRECT_DB_URL ' +
        'at a direct Postgres — `pnpm db:start` gives you one on 127.0.0.1:54322.'
    )
  }
}

/** A connection string with its password removed, for error messages and logs. */
function redact(url: string): string {
  return url.replace(/:\/\/([^:/@]+):[^@]*@/, '://$1:***@')
}

async function tryConnect(url: string): Promise<Client | null> {
  const client = new Client({ connectionString: url, connectionTimeoutMillis: 5_000 })
  try {
    await client.connect()
    return client
  } catch {
    await client.end().catch(() => undefined)
    return null
  }
}

/**
 * Opens an admin connection to a server that can CREATE DATABASE.
 *
 * Returns the client and the URL it used, so the scratch database's own URL can
 * be built by swapping the database name on the end.
 */
async function connectAdmin(): Promise<{ client: Client; url: string }> {
  const configured = process.env['FST_TEST_DIRECT_DB_URL']

  if (configured !== undefined && configured !== '') {
    assertDirect(configured)
    const client = await tryConnect(configured)
    if (client === null) {
      throw new Error(
        `FST_TEST_DIRECT_DB_URL is set but nothing answered at ${redact(configured)}.`
      )
    }
    return { client, url: configured }
  }

  for (const url of FALLBACK_URLS) {
    assertDirect(url)
    const client = await tryConnect(url)
    if (client !== null) return { client, url }
  }

  throw new Error(
    'No direct Postgres available. This suite builds its own scratch database rather than ' +
      'writing into a shared one, and it cannot do that through a pooler. Start the local ' +
      `stack with \`pnpm db:start\`, or set FST_TEST_DIRECT_DB_URL. Tried: ${FALLBACK_URLS.map(redact).join(', ')}`
  )
}

/**
 * What a Supabase database provides before the first migration runs.
 *
 * The migrations reference `auth.users`, `auth.uid()` and the three PostgREST
 * roles. On the hosted stack those come from GoTrue and PostgREST; a bare
 * Postgres has none of them, so this puts the minimum in place.
 *
 * IT IS NOT A SUPABASE EMULATOR AND MUST NOT GROW INTO ONE. Nothing here is
 * exercised by the tests — `auth.users` exists so foreign keys resolve, and the
 * roles exist so GRANT statements parse. A test that needs real auth behaviour
 * belongs against the real stack, not against this.
 *
 * Every statement is guarded, so it is a no-op on a database that already has
 * these — and it only ever runs against a database created moments earlier.
 */
const BOOTSTRAP_SQL = `
create schema if not exists extensions;
grant usage on schema extensions to public;

do $$ begin create role anon         nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role  nologin bypassrls; exception when duplicate_object then null; end $$;

create schema if not exists auth;
grant usage on schema auth to public;

-- Enough of GoTrue's table for the created_by / auth_user_id foreign keys to
-- resolve. Deliberately not the real column set.
create table if not exists auth.users (
  id    uuid primary key default gen_random_uuid(),
  email text
);

-- PostgREST sets these claims per request. Unset, both return null, which is
-- what an unauthenticated caller should look like to every policy.
create or replace function auth.uid() returns uuid language sql stable
as $fn$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $fn$;

create or replace function auth.jwt() returns jsonb language sql stable
as $fn$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $fn$;
`

/**
 * Applies every migration, in order, exactly as `supabase db reset` would.
 *
 * ONE DEVIATION, and it is narrow: a `create extension` for an extension this
 * server does not carry is dropped, along with its `comment on extension`.
 * Only two are ever affected — `pg_cron`, which this system schedules no jobs
 * with, and `pgtap`, which supplies assertion functions to `supabase/tests/`
 * and nothing on the application path. 0001 anticipates it in as many words:
 * "If this fails on a self-hosted target, drop this statement rather than the
 * migration."
 *
 * Nothing else is filtered. If a migration fails here it has genuinely failed,
 * and the file name is in the error.
 */
async function applyMigrations(client: Client): Promise<void> {
  const available = await client.query<{ name: string }>('select name from pg_available_extensions')
  const have = new Set(available.rows.map((r) => r.name))

  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort()

  for (const file of files) {
    let sql = readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8')

    for (const extension of ['pg_cron', 'pgtap']) {
      if (have.has(extension)) continue
      sql = sql
        .replace(new RegExp(`create extension if not exists "?${extension}"?[^;]*;`, 'gi'), '')
        .replace(new RegExp(`comment on extension "?${extension}"?[^;]*;`, 'gi'), '')
    }

    try {
      await client.query(sql)
    } catch (error: unknown) {
      throw new Error(
        `migration ${file} failed: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
}

/**
 * Removes scratch databases a previous run left behind.
 *
 * A test process killed between CREATE and DROP leaks one. It is inert — a
 * scratch database on a dev machine, referenced by nothing — but leaving them to
 * accumulate would make this helper the thing it was written to stop. Only names
 * carrying the prefix are touched.
 */
async function dropStale(admin: Client, keep: string): Promise<void> {
  const stale = await admin.query<{ datname: string }>(
    'select datname from pg_database where datname like $1 and datname <> $2',
    [`${PREFIX}%`, keep]
  )
  for (const row of stale.rows) {
    // Quoted rather than parameterised: DROP DATABASE takes an identifier, not a
    // value. The name came out of pg_database and matched the prefix, so it is
    // one this helper created.
    await admin
      .query(`drop database if exists "${row.datname}" with (force)`)
      .catch(() => undefined)
  }
}

/**
 * Creates a migrated scratch database and hands back its URL.
 *
 * `label` becomes part of the name, so a leaked one says which file made it.
 */
export async function createOwnedDatabase(label: string): Promise<OwnedDatabase> {
  const { client: admin, url: adminUrl } = await connectAdmin()

  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
  const name = `${PREFIX}${slug}_${String(process.pid)}`

  try {
    await dropStale(admin, name)
    await admin.query(`drop database if exists "${name}" with (force)`)
    await admin.query(`create database "${name}"`)
  } catch (error: unknown) {
    await admin.end().catch(() => undefined)
    throw new Error(
      `could not create a scratch database on ${redact(adminUrl)}: ` +
        `${error instanceof Error ? error.message : String(error)}`
    )
  }

  // Swap the database name on the end of the admin URL. Everything else —
  // host, port, credentials — is already known to work.
  const url = new URL(adminUrl)
  url.pathname = `/${name}`
  const dbUrl = url.toString()

  const db = new Client({ connectionString: dbUrl })
  try {
    await db.connect()
    await db.query(BOOTSTRAP_SQL)
    await applyMigrations(db)
  } catch (error) {
    await db.end().catch(() => undefined)
    await admin.query(`drop database if exists "${name}" with (force)`).catch(() => undefined)
    await admin.end().catch(() => undefined)
    throw error
  }
  await db.end()

  let dropped = false
  return {
    url: dbUrl,
    async drop() {
      if (dropped) return
      dropped = true
      // WITH (FORCE) terminates anything still attached. A worker that failed to
      // close its connection must not be able to keep the database alive — that
      // would turn a clean teardown back into residue.
      await admin.query(`drop database if exists "${name}" with (force)`).catch(() => undefined)
      await admin.end().catch(() => undefined)
    },
  }
}
