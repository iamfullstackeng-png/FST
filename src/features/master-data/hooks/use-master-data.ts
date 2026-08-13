import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import type { MasterDataConfig } from '@/features/master-data/engine/types'
import { supabase } from '@/shared/lib/supabase'

/**
 * Read and write for any master-data entity. DP-01 M05.
 *
 * One set of hooks for all seven entities, driven by the config. Writing them
 * per entity would put the "empty versus broken" rule in seven places, and it
 * only takes one of them forgetting it.
 */

export type MasterRow = Record<string, unknown> & { id: string }

/**
 * ONE LOOSELY-TYPED ACCESSOR, AND WHY IT IS HERE RATHER THAN AT EVERY CALL SITE.
 *
 * The engine is generic over the table on purpose — that is the whole point of
 * M05. The generated `Database` types cannot express that: `supabase.from(name)`
 * with a non-literal name resolves to a union of every table's row shape, so an
 * insert payload would have to satisfy `audit_log` and `supplier` and nineteen
 * others simultaneously. No value does.
 *
 * The type safety worth having is at the CONFIG boundary, and it is kept:
 * `MasterDataConfig.table` is `keyof Database['public']['Tables']`, so a typo in
 * a config is still a compile error. What is given up is column-level checking
 * inside these four functions, which is checked instead by
 * `defineMasterDataConfig` and by the database's own constraints.
 *
 * Contained to this file deliberately. If this cast starts appearing in configs
 * or in the screen, the abstraction has leaked and should be fixed here.
 */
interface GenericQuery {
  select: (columns: string) => GenericQuery
  insert: (values: Record<string, unknown>) => Promise<{ error: { message: string } | null }>
  update: (values: Record<string, unknown>) => GenericQuery
  eq: (column: string, value: unknown) => GenericQuery
  order: (column: string) => PromiseLike<{ data: MasterRow[] | null; error: { message: string } | null }>
  then: (
    onfulfilled: (v: { data: MasterRow[] | null; error: { message: string } | null }) => unknown
  ) => Promise<unknown>
}

function table(name: string): GenericQuery {
  return (supabase as unknown as { from: (t: string) => GenericQuery }).from(name)
}

/**
 * EMPTY AND BROKEN MUST NOT LOOK THE SAME.
 *
 * The rule this codebase keeps relearning, and the catalogue is where it has
 * bitten hardest before — a screen reading "0 SKUs" over a database holding 136.
 * A clerk who sees an empty supplier list concludes the plant has no suppliers
 * on file and goes and adds one that already exists, creating a duplicate the
 * unique constraint then rejects for reasons they cannot see.
 *
 * So the error is THROWN, never collapsed into []. TanStack reports isError and
 * the screen says the list could not be loaded, with a retry.
 */
export function useMasterList(config: MasterDataConfig) {
  return useQuery({
    queryKey: ['master-data', config.table],
    queryFn: async (): Promise<MasterRow[]> => {
      const { data, error } = await table(config.table).select('*').order(config.orderBy)

      if (error) throw new Error(error.message)
      return data ?? []
    },
    staleTime: 30_000,
  })
}

/**
 * Active rows only, for pickers.
 *
 * Separate from `useMasterList` rather than a filter over it: a picker wants
 * only what can still be chosen, while the management screen must show retired
 * rows or they could never be brought back. Same throw-on-error rule.
 */
export function useActiveOptions(config: MasterDataConfig) {
  return useQuery({
    queryKey: ['master-data', config.table, 'active'],
    queryFn: async (): Promise<MasterRow[]> => {
      const { data, error } = await table(config.table)
        .select('*')
        .eq(config.activeField, true)
        .order(config.orderBy)

      if (error) throw new Error(error.message)
      return data ?? []
    },
    staleTime: 30_000,
  })
}

export interface SaveInput {
  /** Absent for a create, present for an edit. */
  id?: string
  values: Record<string, string | null>
  /** Required on create: every policy checks plant_id = authz.user_plant(). */
  plantId: string | null
}

export function useSaveMasterRow(config: MasterDataConfig) {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async (input: SaveInput): Promise<void> => {
      if (input.id !== undefined) {
        const { error } = (await table(config.table).update(input.values).eq('id', input.id)) as {
          error: { message: string } | null
        }
        if (error) throw new Error(error.message)
        return
      }

      if (input.plantId === null) {
        // Named rather than sent as null. A null plant_id fails the policy and
        // comes back as "violates row-level security", which sends a clerk
        // looking for a permissions problem they do not have.
        throw new Error('Cannot create: this account has no plant on its worker record.')
      }

      const { error } = await table(config.table).insert({ ...input.values, plant_id: input.plantId })
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['master-data', config.table] })
    },
  })
}

/**
 * Retire or restore a row.
 *
 * The ONLY removal verb in this module. There is no delete, here or in the
 * engine, and adding one would be a mistake rather than a feature: every
 * foreign key into master data is ON DELETE RESTRICT because production history
 * references it, and a supplier that can be deleted is a receipt that can lose
 * the name of who supplied the steel.
 */
export function useSetActive(config: MasterDataConfig) {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }): Promise<void> => {
      const { error } = (await table(config.table)
        .update({ [config.activeField]: active })
        .eq('id', id)) as { error: { message: string } | null }
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['master-data', config.table] })
    },
  })
}
