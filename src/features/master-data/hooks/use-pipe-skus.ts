import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { supabase } from '@/shared/lib/supabase'
import type { Database } from '@/shared/lib/database.types'

/**
 * TanStack Query hooks for the pipe SKU master. DP-01 M06.
 */

export type PipeSku = Database['public']['Tables']['pipe_sku']['Row']
export type WallGauge = Database['public']['Tables']['wall_gauge']['Row']

const SKU_KEY = ['pipe_sku'] as const

/** Current SKUs only. Retired versions are reached from the detail view. */
export function usePipeSkus() {
  return useQuery({
    queryKey: [...SKU_KEY, 'current'],
    queryFn: async (): Promise<PipeSku[]> => {
      const { data, error } = await supabase
        .from('pipe_sku')
        .select('*')
        .eq('is_current', true)
        .eq('is_active', true)
        .order('size_label_mm')
        .order('gauge_code')
      if (error) throw new Error(error.message)
      return data
    },
  })
}

/**
 * Every version of one SKU code, newest first.
 *
 * The retired rows are the point: DP-01 M06 keeps them so a job card produced
 * against version 1 can still be read with the numbers it was made with.
 */
export function usePipeSkuVersions(code: string | null) {
  return useQuery({
    queryKey: [...SKU_KEY, 'versions', code],
    enabled: code !== null,
    queryFn: async (): Promise<PipeSku[]> => {
      // `enabled` guarantees this, but the guard is what tells the compiler --
      // and it fails loudly rather than querying for the string "null".
      if (code === null) throw new Error('usePipeSkuVersions: no SKU code')
      const { data, error } = await supabase
        .from('pipe_sku')
        .select('*')
        .eq('code', code)
        .order('version', { ascending: false })
      if (error) throw new Error(error.message)
      return data
    },
  })
}

export function useWallGauges() {
  return useQuery({
    queryKey: ['wall_gauge'],
    queryFn: async (): Promise<WallGauge[]> => {
      const { data, error } = await supabase
        .from('wall_gauge')
        .select('*')
        .eq('is_active', true)
        .order('wall_mm', { ascending: false })
      if (error) throw new Error(error.message)
      return data
    },
  })
}

/**
 * Bulk is_produced toggle.
 *
 * DP-01 M06: the client prunes 136 rows to their real range "in one sitting
 * rather than 136 edits". A single UPDATE over the selected ids, not a loop of
 * mutations — 136 sequential round trips on office wifi is a minute of dead
 * time and a partially-applied state if one fails.
 *
 * is_produced is NOT versioned. It records what the client currently makes,
 * not what a pipe was produced against, so changing it must not fork a SKU's
 * history — nothing derived depends on it.
 */
export function useSetProduced() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ ids, isProduced }: { ids: string[]; isProduced: boolean }) => {
      if (ids.length === 0) return
      const { error } = await supabase
        .from('pipe_sku')
        .update({ is_produced: isProduced })
        .in('id', ids)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: SKU_KEY })
    },
  })
}

export interface VersionSkuInput {
  skuId: string
  odMm?: number | null
  sideAMm?: number | null
  sideBMm?: number | null
  wallMm?: number | null
  gaugeCode?: string | null
  cutLengthM?: number | null
  isProduced?: boolean | null
  price?: number | null
}

/**
 * Edits a SKU by creating version+1.
 *
 * Goes through the `version_pipe_sku` RPC rather than an UPDATE, because the
 * old row must survive untouched. An UPDATE here would silently restate what
 * historic job cards were produced against — the exact thing SYSTEM_DESIGN §4
 * freezes these columns to prevent.
 *
 * The RPC also recomputes strip_width_mm and kg_per_m from calc.*, which is why
 * the form's live preview is a preview and not an input.
 */
export function useVersionSku() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (input: VersionSkuInput): Promise<string> => {
      // Omitted rather than passed as null. Every parameter on
      // fn.version_pipe_sku defaults to null meaning "keep the current value",
      // so leaving one out is how a partial edit is expressed — and the
      // generated RPC types model that as `undefined`, not `null`.
      const args: Database['public']['Functions']['version_pipe_sku']['Args'] = {
        p_sku_id: input.skuId,
        ...(input.odMm != null && { p_od_mm: input.odMm }),
        ...(input.sideAMm != null && { p_side_a_mm: input.sideAMm }),
        ...(input.sideBMm != null && { p_side_b_mm: input.sideBMm }),
        ...(input.wallMm != null && { p_wall_mm: input.wallMm }),
        ...(input.gaugeCode != null && { p_gauge_code: input.gaugeCode }),
        ...(input.cutLengthM != null && { p_cut_length_m: input.cutLengthM }),
        ...(input.isProduced != null && { p_is_produced: input.isProduced }),
        ...(input.price != null && { p_price: input.price }),
      }

      const { data, error } = await supabase.rpc('version_pipe_sku', args)
      if (error) throw new Error(error.message)
      return data
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: SKU_KEY })
    },
  })
}
