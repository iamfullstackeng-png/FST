/**
 * Loads (or clears) the demo plant.
 *
 *   pnpm demo:seed     purge, then build
 *   pnpm demo:reset    purge only
 *
 * Plain node with `pg`, which is already a devDependency, rather than a psql
 * shell-out: psql is not installed on every machine that will run this before
 * a client demo, and discovering that ten minutes beforehand is not the moment.
 *
 * Talks to SUPABASE_DB_URL, or the local default. Read it from your own env
 * file -- the agents on this project each have their own database, and pointing
 * a seed at the wrong one is a mistake that has already been made once.
 */

import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Client } from 'pg'

const HERE = dirname(fileURLToPath(import.meta.url))
const SQL_PATH = join(HERE, '..', 'supabase', 'demo', 'demo-seed.sql')

// ---------------------------------------------------------------------------
// WHICH DATABASE — read it, do not assume it
// ---------------------------------------------------------------------------
//
// This used to fall back to 127.0.0.1:54322 when SUPABASE_DB_URL was unset. The
// header above already warned that pointing the seed at the wrong database "is a
// mistake that has already been made once"; the default is what made it easy to
// make it a second time. `. ./.env` failed silently in one shell, the fallback
// took over, and the demo plant was built in a stack the app does not read --
// reporting success the whole way.
//
// So: load .env.local the way Vite does, and if that yields nothing, STOP.
// Refusing is right even though it is less convenient. A seed that guesses can
// purge a database nobody meant to touch, and `--reset` deletes rows.
try {
  process.loadEnvFile(join(HERE, '..', '.env.local'))
} catch {
  // No .env.local. An explicit SUPABASE_DB_URL in the environment still works.
}

const DB_URL = process.env['SUPABASE_DB_URL']
if (!DB_URL) {
  console.error(`
  No database to seed.

  Set SUPABASE_DB_URL in .env.local (the same stack VITE_SUPABASE_URL points at),
  or pass it for one run:

    SUPABASE_DB_URL=postgresql://postgres:postgres@127.0.0.1:55322/postgres pnpm demo:seed
`)
  process.exit(1)
}

const resetOnly = process.argv.includes('--reset')

// Printed before anything runs, so the port is on screen while there is still
// time to hit Ctrl-C.
console.log(`\n  ${resetOnly ? 'reset' : 'seed'} -> ${DB_URL.replace(/:[^:@]*@/, ':***@')}`)

/**
 * The file is one PURGE block followed by one BUILD block. `--reset` runs the
 * first and stops, so there is exactly one definition of what "the demo data"
 * means and no second list to fall out of step with the first.
 */
function purgeBlockOnly(sql) {
  const buildMarker = sql.indexOf('-- BUILD')
  if (buildMarker === -1) throw new Error('demo-seed.sql: no BUILD section found')
  return sql.slice(0, sql.lastIndexOf('-- ====', buildMarker))
}

async function main() {
  const sql = await readFile(SQL_PATH, 'utf8')
  const client = new Client({ connectionString: DB_URL })
  await client.connect()

  const started = Date.now()
  try {
    // One transaction. A half-loaded demo is worse than none: it would look
    // like a plant with material that goes nowhere.
    await client.query('begin')
    await client.query(resetOnly ? purgeBlockOnly(sql) : sql)
    await client.query('commit')
  } catch (error) {
    await client.query('rollback').catch(() => undefined)
    const detail = error instanceof Error ? error.message : String(error)
    console.error(`\n  demo ${resetOnly ? 'reset' : 'seed'} FAILED — nothing was changed\n`)
    console.error(`  ${detail}\n`)
    process.exitCode = 1
    await client.end()
    return
  }

  if (resetOnly) {
    console.log(`\n  demo data cleared (${Date.now() - started} ms)\n`)
    await client.end()
    return
  }

  // Properly recursive. The first version walked two levels and then matched
  // "any lot with a parent", which counts the whole table on a database that
  // has other material in it -- a summary line that is confidently wrong is the
  // same failure this project keeps finding, just printed to a terminal.
  const { rows } = await client.query(`
    with recursive demo_receipts as (
      select id from public.coil_receipt where heat_no like 'DEMO-%'
    ), demo_lots as (
      select l.id, l.status from public.lot l
      where l.coil_receipt_id in (select id from demo_receipts)
      union all
      select c.id, c.status from public.lot c
      join demo_lots d on c.parent_lot_id = d.id
    )
    select
      (select count(*) from demo_receipts)                             as receipts,
      (select count(*) from demo_lots)                                 as lots,
      (select count(*) from demo_lots where status = 'available')      as available,
      (select count(*) from public.v_approval_queue)                   as pending,
      (select count(*) from public.job_card jc
        where jc.status = 'approved'
          and exists (select 1 from public.job_output jo
                      join demo_lots d on d.id = jo.lot_id
                      where jo.job_card_id = jc.id))                   as approved
  `)

  // WHICH COIL TO OPEN ON THE DAY.
  //
  // Derived, never hardcoded. Lot codes are generated, so they shift every time
  // the seed runs -- a demo script naming a fixed code is one re-seed away from
  // sending the presenter to a coil that traces back two generations and shows
  // nothing. The deepest chain is the one worth showing, so the seed works it
  // out and prints it.
  const { rows: deep } = await client.query(`
    with recursive tree as (
      select l.id, l.lot_code, l.lot_code as root, 1 as depth
      from public.lot l
      join public.coil_receipt cr on cr.id = l.coil_receipt_id
      where cr.heat_no like 'DEMO-%' and l.parent_lot_id is null
      union all
      select c.id, c.lot_code, t.root, t.depth + 1
      from public.lot c join tree t on c.parent_lot_id = t.id
    )
    select root, max(depth) as generations, count(*) - 1 as descendants
    from tree group by root order by generations desc, descendants desc limit 1
  `)

  const s = rows[0]
  console.log(`\n  demo plant loaded (${Date.now() - started} ms)`)
  console.log(`    ${s.receipts} receipts, ${s.lots} lots (${s.available} still on the floor)`)
  console.log(`    ${s.approved} cards approved, ${s.pending} waiting in the queue`)
  console.log(`\n    THE COIL TO OPEN:  ${deep[0]?.root ?? '(none — the seed built no chain)'}`)
  if (deep[0]) {
    console.log(
      `    ${deep[0].generations} generations, ${deep[0].descendants} descendants — coil to bundle`
    )
  }
  console.log(`\n    /traceability  paste that code into Search code`)
  console.log(`    /approvals     the queue, oldest card already escalated`)
  console.log(`    docs/DEMO.md   the run sheet\n`)
  await client.end()
}

await main()
