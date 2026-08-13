import { untypedRpc } from '@/shared/lib/untyped-table'

/**
 * Item 8's one call: `public.coil_journey(coil_lot_id)`.
 *
 * ONE CALL, not six. The temptation is to fetch the receipt, then each stage's
 * cards, then the mill's piece count, and assemble the journey in the browser.
 * That would put the arithmetic — the gap between stages, the total loss and its
 * percentage — in a component, where nothing can check it and where the next
 * screen that needs the same figures would compute them slightly differently.
 * SYSTEM_DESIGN's rule holds: the arithmetic lives next to the balances it
 * reads, and the screen renders what it is given.
 */

export interface JourneyStage {
  seq: number
  /** 'receipt' | 'hr_cutter' | 'pickling' | 'rolling' | 'slitting' | 'pipe_mill' */
  stage: string
  /**
   * FALSE MEANS THE STEEL HAS NOT GOT HERE YET, and every figure below is null.
   * It does not mean zero, and the screen must not render it as zero.
   */
  reached: boolean

  /** What was standing after this stage. */
  weight_kg: number | null
  /**
   * What this stage consumed and did not return: `input_kg - output_kg`.
   *
   * NOT the difference between one stage's output and the next's. Half a coil
   * left standing in the yard would make that read as vanished steel — see the
   * long note in 0052.
   */
  delta_kg: number | null
  delta_pct: number | null
  /** Running total of the losses above, so the last row carries the headline. */
  cumulative_kg: number | null
  cumulative_pct: number | null
  /**
   * Steel the PREVIOUS stage produced that has not entered this one. Work in
   * progress standing in the yard — not loss, and never added to it.
   */
  waiting_kg: number | null

  input_kg: number | null
  output_kg: number | null
  scrap_kg: number | null
  /** NULL means the cards recorded no loss figure. It is not zero. */
  loss_kg: number | null

  cards: number | null
  /** Cards at this stage a supervisor has not approved. The row is provisional. */
  unapproved_cards: number | null
  lots_out: number | null
  /** A card here also consumed steel from another coil; its scrap is the card's. */
  has_mixed_cards: boolean | null

  piece_count: number | null
  length_m: number | null
  thickness_in_mm: number | null
  thickness_out_mm: number | null
  width_in_mm: number | null
  width_out_mm: number | null

  machine_codes: string | null
  first_at: string | null
  last_at: string | null
  /** Handed straight to <ProcessLog jobCardId=... />. */
  job_card_ids: string[] | null

  /** The coil this journey is about. Receipt row only. */
  lot_code: string | null
  supplier_name: string | null
  heat_no: string | null
  rust_condition: string | null
  received_at: string | null
}

/**
 * THROWS. It does not return [].
 *
 * "No heat number on this chain" is a statement about the plant's records that a
 * supervisor would act on. It must never be produced by a query that failed —
 * which is exactly what returning [] on error would do, because an empty journey
 * and a dropped request render identically once the error is swallowed.
 */
export async function fetchCoilJourney(coilLotId: string): Promise<JourneyStage[]> {
  const { data, error } = await untypedRpc<JourneyStage>('coil_journey', {
    p_coil_lot_id: coilLotId,
  })
  if (error !== null) throw new Error(`coil journey: ${error.message}`)
  return data ?? []
}
