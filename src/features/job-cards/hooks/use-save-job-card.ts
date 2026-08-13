import { useMutation, useQueryClient } from '@tanstack/react-query'

import type { ProcessType } from '@/features/job-cards/engine/types'
import { enqueue, markFailed, markSynced, pendingCount } from '@/shared/offline/outbox'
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
    thickness_mm?: number
    piece_count?: number
    sku_id?: string
  }[]
  /** Required when the tolerance verdict is not ok. */
  reasonCode?: string
  /**
   * When the operator pressed save, ISO-8601, stamped on the DEVICE.
   *
   * §7 makes the tablet durable first and networked second, so a card entered at
   * 06:00 in a dead spot and pushed at 14:00 when the tablet reaches the office
   * is normal operation. Until this travelled it arrived indistinguishable from
   * one entered a minute earlier, and that gap is exactly what tells a
   * supervisor whether a reading belongs to the shift they are reviewing.
   *
   * A CLAIM, not an authority — a tablet's clock can be wrong. The server keeps
   * its own `created_at` beside it and the process log shows both.
   */
  capturedAt?: string
}

export interface SaveResult {
  /** Rows still unsent. Now truthful — see the note in the mutation. */
  pending: number
  /**
   * Set when the server refused the push outright, rather than the push simply
   * not having finished. The entry is saved either way; this is the difference
   * between "on its way" and "the server said no", and an operator who is told
   * the first when it was the second walks away from work that will never land.
   */
  syncError: string | null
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
    mutationFn: async (input: SaveJobCardInput): Promise<SaveResult> => {
      // 1. Durable on the device. This is the only step the operator waits for.
      const rowId = await enqueue({
        table: 'job_card_submission',
        clientUuid: input.clientUuid,
        payload: toPayload(input),
      })

      // -----------------------------------------------------------------------
      // 2. THE PUSH RESULT IS RECORDED. IT USED TO BE THROWN AWAY.
      // -----------------------------------------------------------------------
      //
      // This was `void pushOne(input).catch(() => undefined)`. Offline-first is
      // the right shape — §7 step 2 is that the operator is told "saved" the
      // moment the row is durable on the device, and that has not changed. What
      // was wrong is that NOTHING was written down afterwards:
      //
      //   On success, markSynced was never called. The row stayed synced = 0
      //   forever, so the pending badge only ever counted up. A tablet showing
      //   "Pending (9)" had no relationship to how many cards were actually
      //   unsent.
      //
      //   On failure, markFailed was never called. `attempts` stayed 0 and
      //   `last_error` stayed null, so a row that the SERVER had permanently
      //   refused — an RLS denial, a malformed payload — was indistinguishable
      //   from one waiting for signal. Nothing could ever surface it to a
      //   supervisor, which is §7 step 5, and `failedRows()` could never return
      //   anything because attempts never reached MAX_ATTEMPTS.
      //
      // That is what hid the cross-machine defect this change set is about: every
      // card an operator filed at the wrong tablet was refused by job_card's
      // policy, and the tablet said "Saved" nine times in a row.
      //
      // Still not awaited for the operator's benefit. The confirmation is
      // earned by the enqueue; this only decides what the sync pill tells them
      // afterwards, and whether the error is kept for a human to look at.
      const push = pushOne(input).then(
        async () => {
          await markSynced(rowId)
          return null
        },
        async (e: unknown) => {
          const message = e instanceof Error ? e.message : 'push failed'
          await markFailed(rowId, message)
          return message
        }
      )

      // A short wait so a push that is going to fail immediately — which is what
      // a rejection by the server looks like, as opposed to no signal at all —
      // can be reported in the same breath as the save. Whichever way it goes
      // the row is already durable, so this is never the difference between
      // saved and lost.
      const error = await Promise.race([
        push,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
      ])

      return { pending: await pendingCount(), syncError: error }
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
    ...(input.capturedAt !== undefined && { p_captured_at: input.capturedAt }),
  })
  if (error) throw new Error(error.message)
}
