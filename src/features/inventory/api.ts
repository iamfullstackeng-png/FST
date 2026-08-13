import { runQuery, untypedTable } from '@/shared/lib/untyped-table'

/**
 * Reads for item 7. Three views, no writes.
 *
 * Inventory owns no table. A bundle of finished pipe is already a `lot` and a
 * `production_output` row that the pipe mill writes; these views read them. See
 * 0051_inventory.sql for why a stock table would be the same fact written a
 * third time.
 *
 * EVERY FUNCTION HERE THROWS ON ERROR. None of them returns []. A yard holding
 * two hundred tonnes and a dropped request must not render identically.
 */

/** One bundle standing in the yard. */
export interface StockEntry {
  bundle_lot_id: string
  lot_code: string
  sku_id: string
  sku_code: string
  size_label_mm: string | null
  size_label_inch: string | null
  gauge_code: string | null
  piece_count: number | null
  weight_kg: number | null
  total_length_m: number | null
  /** Resolved by the view: the SKU's frozen length, or the plant standard. */
  cut_length_m: number | null
  produced_on: string | null
  location: string | null
  machine_code: string | null
  /** The coil this pipe came off. The whole point of the module. */
  coil_lot_id: string | null
  coil_lot_code: string | null
  heat_no: string | null
}

/** What is on hand right now, one row per product. */
export interface StockBySku {
  sku_id: string
  sku_code: string
  size_label_mm: string | null
  size_label_inch: string | null
  gauge_code: string | null
  bundles: number
  pieces: number
  weight_kg: number | null
  total_length_m: number | null
  source_coils: number
  oldest_produced_on: string | null
  newest_produced_on: string | null
}

/** What came in and what left, per business day and product. */
export interface StockMovement {
  movement_date: string
  sku_id: string
  sku_code: string
  size_label_mm: string | null
  gauge_code: string | null
  in_pieces: number
  in_weight_kg: number | null
  in_length_m: number | null
  out_pieces: number
  out_weight_kg: number | null
  out_length_m: number | null
  net_weight_kg: number | null
}

export async function fetchStockBySku(): Promise<StockBySku[]> {
  return runQuery(
    untypedTable<StockBySku>('v_stock_by_sku').select('*').order('sku_code'),
    'stock by SKU'
  )
}

/** Every bundle on hand, newest first. Optionally narrowed to one SKU. */
export async function fetchStockEntries(skuId?: string): Promise<StockEntry[]> {
  let query = untypedTable<StockEntry>('v_stock_on_hand').select('*')
  if (skuId !== undefined) query = query.eq('sku_id', skuId)
  return runQuery(query.order('produced_on', { ascending: false }), 'stock on hand')
}

/**
 * Movement over a date range, inclusive at both ends.
 *
 * The range is applied in the database rather than filtered in the browser: a
 * screen that fetches everything and slices it is one that quietly stops being
 * complete when the plant has run for two years.
 */
export async function fetchStockMovement(from: string, to: string): Promise<StockMovement[]> {
  return runQuery(
    untypedTable<StockMovement>('v_stock_movement')
      .select('*')
      .gte('movement_date', from)
      .lte('movement_date', to)
      .order('movement_date', { ascending: false }),
    'stock movement'
  )
}
