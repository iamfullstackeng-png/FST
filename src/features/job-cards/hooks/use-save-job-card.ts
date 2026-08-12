import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { ProcessType } from '@/features/job-cards/engine/types'
import { enqueue, pendingCount } from '@/shared/offline/outbox'
import { supabase } from '@/shared/lib/supabase'

/**
 * Saves a job card: outbox first, confirm immediately, sync after.
 *
 * SYSTEM_DESIGN §7, steps 1-3. The operator is told the entry is saved the
 * moment it is durable ON THE DEVICE, never after a network round trip — a mill
 * has dead spots, and an operator watching a spinner goes back to the paper
 * register.
 */

export interface SaveJobCardInput {
  clientUuid: string
  plantId: string
  machineId: string
  shiftId: string
  workerId: string
  shiftDate: string
  processType: ProcessType
  inputLotId: string
  inputKg: number
  /**
   * One element per output LOT. A 1:1 stage sends one; slitting sends one per
   * strip. Extra keys ride along to fn.split_lot, which reads width_mm,
   * thickness_mm, piece_count and sku_id off each child.
   */
  outputs: {
    weight_kg: number
    /**
     * What physically comes out.
     *
     * fn.split_lot has a lookup keyed on process_type and says explicitly that
     * "an explicit lot_type in the split always wins -- the caller knows the
     * physical outcome better than a lookup table does". This is that caller:
     * the config declares outputLotType, and passing it is how the engine's
     * declaration reaches the database.
     *
     * It matters. The lookup maps hr_cutter to 'strip', which disagrees with the
     * demo seed and with the design's own genealogy -- both show coils all the
     * way to slitting, and only slitting producing strip. A coil cut to width is
     * still a coil.
     */
    lot_type?: string
    width_mm?: number
    piece_count?: number
    sku_id?: string
  }[]
  /** Required when the tolerance verdict is not ok. */
  reasonCode?: string
}

/**
 * What the client sends, and what it deliberately does NOT.
 *
 * No derived value is included. Not the scale loss, not the loss percentage,
 * not the tolerance verdict — `fn.derive_outputs` recomputes every one of them
 * server-side inside the trigger that asserts the balance (M03), and
 * `fn.assert_balance` refuses to run at all unless derivation has stamped its
 * token first (0019).
 *
 * Sending a derived weight would not corrupt anything, because the server
 * overwrites it. It would do something worse: make the payload LOOK
 * authoritative, so the next person to read this file wires a screen that
 * trusts it.
 */
function toPayload(input: SaveJobCardInput) {
  return {
    client_uuid: input.clientUuid,
    plant_id: input.plantId,
    process_type: input.processType,
    machine_id: input.machineId,
    shift_id: input.shiftId,
    worker_id: input.workerId,
    shift_date: input.shiftDate,
    loss_kg: 0,
    input_lot_id: input.inputLotId,
    input_kg: input.inputKg,
    output_kg: input.outputs.reduce((t, o) => t + o.weight_kg, 0),
    reason_code: input.reasonCode ?? null,
  }
}

export function useSaveJobCard() {
  const qc = useQueryClient()

  return useMutation({
    mutationFn: async (input: SaveJobCardInput): Promise<{ pending: number }> => {
      // 1. Durable on the device. This is the only step the operator waits for.
      await enqueue({
        table: 'job_card_submission',
        clientUuid: input.clientUuid,
        payload: toPayload(input),
      })

      // 2. Try to push straight away if there is signal, but do NOT await the
      //    result for the operator's benefit — the confirmation has been earned
      //    already. A failure here is not a failed save; the row stays queued
      //    and the sync worker retries with backoff.
      void pushOne(input).catch(() => undefined)

      return { pending: await pendingCount() }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['v_lot_current'] })
    },
  })
}

/**
 * One push attempt. Separate from the mutation so a network failure can never
 * turn into a failed save from the operator's point of view.
 */
async function pushOne(input: SaveJobCardInput): Promise<void> {
  // ---------------------------------------------------------------------------
  // NO p_shift_id. The function does not take one, ON PURPOSE.
  // ---------------------------------------------------------------------------
  //
  // 0031 resolves the shift itself from authz.current_shift(), and says why:
  // "which shift an operator is working is a fact [about the plant]... [never]
  // let a card be filed under a shift that is not open". Passing one from the
  // client would hand an operator a way to post work into a closed shift, which
  // is exactly what the correction window exists to prevent.
  //
  // Sending it did not fail loudly. PostgREST resolves overloads by the exact
  // SET of argument names, so one unknown key means "no such function" -- a bare
  // 404, with no hint that four of the five arguments were right. And because
  // the save is offline-first, `pushOne` is called with `void ... .catch()`: the
  // 404 was swallowed, the operator saw "saved", the row sat in the outbox
  // forever, and the supervisor's queue never showed the card. Every job card
  // filed from the operator screen was landing in Dexie and nowhere else.
  //
  // p_reason_code is omitted rather than passed as undefined: the function
  // defaults it to null, and exactOptionalPropertyTypes distinguishes the two.
  // submit_job_card, not submit_pickling_card: the process is a parameter and
  // the outputs are an array, so one call site serves every stage. The pickling
  // wrapper still exists in Postgres for older callers, but nothing here needs
  // it — and keeping two client paths is how the two drift.
  //
  // The array is the whole point: slitting files fourteen strips from one coil
  // in one transaction, and every one of them is traceable back to it.
  const { error } = await supabase.rpc('submit_job_card', {
    p_client_uuid: input.clientUuid,
    p_process_type: input.processType,
    p_machine_id: input.machineId,
    p_input_lot_id: input.inputLotId,
    p_outputs: input.outputs,
    ...(input.reasonCode !== undefined && { p_reason_code: input.reasonCode }),
  })
  if (error) throw new Error(error.message)
}
