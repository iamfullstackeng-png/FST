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
const DB_URL =
  process.env['SUPABASE_DB_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

const resetOnly = process.argv.includes('--reset')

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

  const s = rows[0]
  console.log(`\n  demo plant loaded (${Date.now() - started} ms)`)
  console.log(`    ${s.receipts} receipts, ${s.lots} lots (${s.available} still on the floor)`)
  console.log(`    ${s.approved} cards approved, ${s.pending} waiting in the queue`)
  console.log(`\n    /lots        genealogy — search DEMO or COIL-`)
  console.log(`    /approvals   the queue, oldest card already escalated\n`)
  await client.end()
}

await main()
