import { runQuery, untypedTable } from '@/shared/lib/untyped-table'

/**
 * Reads and writes for item 9.
 *
 * ---------------------------------------------------------------------------
 * SIX SOURCES, AND ONLY TWO OF THEM ARE NEW
 * ---------------------------------------------------------------------------
 *
 *   production_standard   NEW   pipe length, density, electricity rate
 *   labour_role           NEW   job titles and monthly salary
 *   machine               existing, four columns added — the per-machine economics
 *   process_setting       existing — the edge trim allowance, unreachable until 0050
 *                                    gave it policies
 *   tolerance_rule        existing — the expected loss % per process per rust
 *                                    condition IS the `ok` band, seeded at 0008 and
 *                                    already driving the balance engine
 *   v_shift_hours         existing — derived from shift.start_time / end_time
 *
 * The four that already exist are edited HERE rather than copied here. A second
 * "expected loss" that the tolerance engine does not read would be a setting the
 * client could change with no effect, which is worse than not offering it.
 *
 * Every read throws rather than returning []. A settings screen that renders a
 * failed query as "no standards recorded" invites someone to type them in again.
 */

export interface ProductionStandard {
  plant_id: string
  pipe_length_m: number
  steel_density: number
  electricity_rate_per_unit: number | null
}

export interface ProcessSetting {
  process_type: string
  edge_trim_mm: number
  balance_epsilon_kg: number
}

/** One `ok` band: the loss this process is expected to show at this condition. */
export interface ExpectedLossBand {
  id: string
  process_type: string
  condition_key: string
  min_pct: number
  max_pct: number
  note: string | null
}

export interface MachineStandard {
  id: string
  code: string
  name_en: string
  name_ur: string
  process_type: string
  electricity_basis: string | null
  electricity_units: number | null
  worker_count: number | null
  running_cost_per_hour: number | null
}

export interface LabourRole {
  id: string
  code: string
  name_en: string
  name_ur: string
  monthly_salary: number | null
  is_active: boolean
}

export interface ShiftHours {
  shift_id: string
  code: string
  name_en: string
  name_ur: string
  start_time: string
  end_time: string
  crosses_midnight: boolean
  hours: number | null
  is_active: boolean
}

// --- reads -----------------------------------------------------------------

/**
 * The plant's one standards row.
 *
 * Returns null only when the query succeeded and there is genuinely no row —
 * which 0050 seeds against, so it means a plant created since. The screen says
 * "not set up" rather than showing zeros.
 */
export async function fetchProductionStandard(): Promise<ProductionStandard | null> {
  const rows = await runQuery(
    untypedTable<ProductionStandard>('production_standard').select('*').limit(1),
    'production standards'
  )
  return rows[0] ?? null
}

export async function fetchProcessSettings(): Promise<ProcessSetting[]> {
  return runQuery(
    untypedTable<ProcessSetting>('process_setting').select('*').order('process_type'),
    'process settings'
  )
}

/**
 * The expected-loss bands, which are the tolerance rules whose action is `ok`.
 *
 * Filtered to `ok` deliberately. The reason_required and approval_required bands
 * are the plant's ESCALATION policy, not its expectation, and putting all three
 * in one editable table would let a clerk quietly widen the band that decides
 * whether a supervisor is called.
 */
export async function fetchExpectedLossBands(): Promise<ExpectedLossBand[]> {
  return runQuery(
    untypedTable<ExpectedLossBand>('tolerance_rule')
      .select('id,process_type,condition_key,min_pct,max_pct,note')
      .eq('action', 'ok')
      .eq('is_active', true)
      .order('process_type'),
    'expected loss bands'
  )
}

export async function fetchMachineStandards(): Promise<MachineStandard[]> {
  return runQuery(
    untypedTable<MachineStandard>('machine')
      .select(
        'id,code,name_en,name_ur,process_type,electricity_basis,electricity_units,worker_count,running_cost_per_hour'
      )
      .eq('is_active', true)
      .order('code'),
    'machines'
  )
}

export async function fetchLabourRoles(): Promise<LabourRole[]> {
  return runQuery(untypedTable<LabourRole>('labour_role').select('*').order('code'), 'labour roles')
}

export async function fetchShiftHours(): Promise<ShiftHours[]> {
  return runQuery(untypedTable<ShiftHours>('v_shift_hours').select('*').order('code'), 'shifts')
}

// --- writes ----------------------------------------------------------------

/**
 * Turns an empty box into NULL, never into 0.
 *
 * The distinction runs through this whole module: a machine with no consumption
 * figure recorded is not a machine that uses no electricity, and a job title
 * with no salary entered is not one that pays nothing. Writing 0 for a cleared
 * field would manufacture both claims.
 */
function numberOrNull(value: string): number | null {
  const trimmed = value.trim()
  if (trimmed === '') return null
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) ? parsed : null
}

async function write(query: ReturnType<typeof untypedTable>, what: string): Promise<void> {
  const { error } = (await query) as unknown as { error: { message: string } | null }
  if (error !== null) throw new Error(`${what}: ${error.message}`)
}

export async function saveProductionStandard(
  plantId: string,
  values: { pipe_length_m: string; steel_density: string; electricity_rate_per_unit: string }
): Promise<void> {
  await write(
    untypedTable('production_standard')
      .update({
        pipe_length_m: numberOrNull(values.pipe_length_m),
        steel_density: numberOrNull(values.steel_density),
        electricity_rate_per_unit: numberOrNull(values.electricity_rate_per_unit),
      })
      .eq('plant_id', plantId),
    'saving production standards'
  )
}

export async function saveEdgeTrim(processType: string, edgeTrimMm: string): Promise<void> {
  await write(
    untypedTable('process_setting')
      .update({ edge_trim_mm: numberOrNull(edgeTrimMm) })
      .eq('process_type', processType),
    'saving edge trim'
  )
}

export async function saveExpectedLossBand(
  id: string,
  values: { min_pct: string; max_pct: string }
): Promise<void> {
  await write(
    untypedTable('tolerance_rule')
      .update({ min_pct: numberOrNull(values.min_pct), max_pct: numberOrNull(values.max_pct) })
      .eq('id', id),
    'saving expected loss band'
  )
}

export async function saveMachineStandard(
  id: string,
  values: {
    electricity_basis: string
    electricity_units: string
    worker_count: string
    running_cost_per_hour: string
  }
): Promise<void> {
  const units = numberOrNull(values.electricity_units)
  const basis = values.electricity_basis.trim()
  await write(
    untypedTable('machine')
      .update({
        // The database refuses one without the other (machine_electricity_complete).
        // Clearing the figure clears the basis with it rather than leaving a
        // basis describing nothing.
        electricity_basis: units === null || basis === '' ? null : basis,
        electricity_units: basis === '' ? null : units,
        worker_count: numberOrNull(values.worker_count),
        running_cost_per_hour: numberOrNull(values.running_cost_per_hour),
      })
      .eq('id', id),
    'saving machine standards'
  )
}

export async function saveLabourRole(
  input: {
    id?: string
    code: string
    name_en: string
    name_ur: string
    monthly_salary: string
  },
  plantId: string | null
): Promise<void> {
  const values = {
    code: input.code.trim(),
    name_en: input.name_en.trim(),
    name_ur: input.name_ur.trim(),
    monthly_salary: numberOrNull(input.monthly_salary),
  }

  if (input.id !== undefined) {
    await write(untypedTable('labour_role').update(values).eq('id', input.id), 'saving job title')
    return
  }

  if (plantId === null) {
    // Named, rather than sent as null and returned as "violates row-level
    // security" — which sends a clerk looking for a permissions problem they do
    // not have.
    throw new Error('Cannot create: this account has no plant on its worker record.')
  }

  await write(
    untypedTable('labour_role').insert({ ...values, plant_id: plantId }),
    'creating job title'
  )
}

/**
 * Retire or restore. The only removal verb here, for the same reason the
 * master-data engine has no delete: costing history references a rate that was
 * in force, and every key into this data is ON DELETE RESTRICT.
 */
export async function setLabourRoleActive(id: string, active: boolean): Promise<void> {
  await write(
    untypedTable('labour_role').update({ is_active: active }).eq('id', id),
    'retiring job title'
  )
}
