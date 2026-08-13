import type { Database } from '@/shared/lib/database.types'

/**
 * The master-data engine's config shape. DP-01 M05.
 *
 * ---------------------------------------------------------------------------
 * WHY THIS EXISTS AT ALL
 * ---------------------------------------------------------------------------
 *
 * The module README has said since the schema landed: "one generic
 * list-and-drawer engine plus one config per entity. Seven screens written by
 * hand would be seven places for the same bug." Until now that was a promise
 * with nothing behind it — `engine/index.ts` and `configs/index.ts` were both
 * empty barrels, so suppliers could not be "a config" because there was
 * nothing to configure.
 *
 * This is the engine that makes the claim true. Suppliers is its first config.
 * Grades, machines, shifts, workers, scrap reasons and tolerance rules are the
 * six the README names next, and each should be a file in `configs/` and
 * nothing else. If one of them needs a change in here, the abstraction is
 * wrong and the engine should be fixed rather than the entity special-cased —
 * the same rule the job-card engine works under.
 *
 * ---------------------------------------------------------------------------
 * WHAT IT DELIBERATELY DOES NOT DO
 * ---------------------------------------------------------------------------
 *
 * DELETE. There is no delete verb in this file and there should not be one.
 * Master data is referenced by production history — every foreign key into it
 * is ON DELETE RESTRICT — and a row that can be removed is a receipt that can
 * lose the name of who supplied the steel. Retirement is `is_active = false`,
 * which is why `activeField` is required rather than optional.
 *
 * pipe_sku is also out of scope and lives in its own screen: `strip_width_mm`
 * and `kg_per_m` are frozen at creation (SD-01 §4) and editing must version
 * rather than mutate, which is a different verb from the one here.
 */

export type TableName = keyof Database['public']['Tables']

/** How a field is captured. Everything here is office density, never a keypad. */
export type FieldKind = 'text' | 'multiline' | 'tel'

export interface MasterDataField {
  /** Column name. The engine reads and writes this key verbatim. */
  key: string
  /** i18n key for the label. Never a literal — the office screens translate too. */
  labelKey: string
  kind: FieldKind
  /** Blocks save when empty. Mirrors a NOT NULL or a not-blank check. */
  required?: boolean
  /** Shown in the table. Keep to three or four, or the row stops being scannable. */
  inList?: boolean
  /** i18n key for help text under the input. */
  hintKey?: string
  /** Rendered in a monospace face — codes and numbers a clerk matches by eye. */
  mono?: boolean
}

export interface MasterDataConfig {
  /** The table this entity lives in. Also the TanStack Query key. */
  table: TableName
  /** i18n keys for the page title and the one-line explanation under it. */
  titleKey: string
  straplineKey: string
  /** i18n key for the create button, e.g. "Add supplier". */
  addLabelKey: string
  /** Which column carries the display name. Used for the drawer heading. */
  nameField: string
  /**
   * Which boolean column retires a row. REQUIRED, not optional — an entity with
   * no retirement mechanism would have to be deleted to be removed, and nothing
   * here deletes.
   */
  activeField: string
  /** Default sort column. */
  orderBy: string
  fields: MasterDataField[]
}

/**
 * Thrown when a config cannot be rendered safely. At module-load time, like the
 * job-card engine's equivalent: a bad config should stop the app starting, not
 * fail in front of a clerk halfway through adding a supplier.
 */
export class MasterDataConfigError extends Error {
  constructor(table: string, message: string) {
    super(`Master-data config for "${table}" is invalid: ${message}`)
    this.name = 'MasterDataConfigError'
  }
}

/**
 * Validates a config as it is defined.
 *
 * Each rule here is one the engine would otherwise fail on silently — a missing
 * name field renders a drawer with no heading, a list with no columns renders
 * an empty table that looks like an empty database.
 */
export function defineMasterDataConfig(config: MasterDataConfig): MasterDataConfig {
  const keys = new Set(config.fields.map((f) => f.key))

  if (config.fields.length === 0) {
    throw new MasterDataConfigError(config.table, 'has no fields')
  }
  if (!keys.has(config.nameField)) {
    throw new MasterDataConfigError(
      config.table,
      `nameField "${config.nameField}" is not one of its fields`
    )
  }
  if (!config.fields.some((f) => f.inList)) {
    throw new MasterDataConfigError(
      config.table,
      'has no fields marked inList — the table would render with no columns, which reads as an empty database'
    )
  }
  if (config.fields.some((f) => f.key === config.activeField)) {
    throw new MasterDataConfigError(
      config.table,
      `activeField "${config.activeField}" must not also be an editable field — retirement is a separate action, not a checkbox on the form`
    )
  }
  if (keys.size !== config.fields.length) {
    throw new MasterDataConfigError(config.table, 'has duplicate field keys')
  }

  return config
}
