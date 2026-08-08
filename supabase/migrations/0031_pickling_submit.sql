-- 0031_pickling_submit.sql  --  M10, the pickling submit endpoint
--
-- One call that turns an operator's single typed number into a complete,
-- balanced, submitted job card.
--
-- WHY A FUNCTION AND NOT FIVE CLIENT WRITES. The card, its input, its output
-- lot, its output row and its status transition must land together or not at
-- all. Five separate PostgREST calls from a tablet on mill wifi can leave a
-- card with an input and no output -- which balances at neither, blocks the
-- input lot as consumed, and needs a supervisor to unpick. One function is one
-- transaction.
--
-- The operator supplies exactly ONE number: weight out. Everything else is
-- read from the lot or derived by fn.derive_outputs inside the status trigger.

create or replace function public.submit_pickling_card(
  p_client_uuid  uuid,
  p_machine_id   uuid,
  p_input_lot_id uuid,
  p_output_kg    numeric,
  p_reason_code  text default null
)
returns uuid
language plpgsql
-- SECURITY INVOKER: the caller's RLS, the balance gate and the column-scope
-- trigger all still apply. A SECURITY DEFINER convenience wrapper here would
-- hand an operator a route around every policy M04 wrote.
security invoker
set search_path = public, pg_temp
as $$
declare
  v_worker     public.worker%rowtype;
  v_lot        public.lot%rowtype;
  v_shift      public.shift%rowtype;
  v_card_id    uuid;
  v_out_lot    uuid;
  v_children   uuid[];
  v_reason     uuid;
  v_local_ts   timestamp;
  v_shift_date date;
begin
  select * into v_worker from public.worker
  where auth_user_id = auth.uid() and is_active;
  if not found then
    raise exception 'submit_pickling_card: no active worker for this login'
      using errcode = '42501';
  end if;

  -- IDEMPOTENCY. SYSTEM_DESIGN §7: "Server upserts on client_uuid -- duplicate
  -- pushes are no-ops." The outbox retries on reconnect, and a tablet that
  -- pushed successfully and lost the response before reading it will push the
  -- same uuid again. Returning the existing id makes that a no-op instead of a
  -- second job card for one physical operation.
  select id into v_card_id from public.job_card where client_uuid = p_client_uuid;
  if v_card_id is not null then
    return v_card_id;
  end if;

  select * into v_lot from public.lot where id = p_input_lot_id;
  if not found then
    raise exception 'submit_pickling_card: input lot % not found or not visible', p_input_lot_id
      using errcode = 'P0002';
  end if;

  -- THE SHIFT IS NOT A PARAMETER. It is resolved from the plant's wall clock by
  -- authz.current_shift(), because which shift an operator is working is a fact
  -- about the time, not a choice they make. Accepting it from the client would
  -- let a card be filed under a shift that is not open -- which M04's INSERT
  -- policy refuses anyway, so the only thing a parameter could produce is a
  -- confusing RLS violation instead of a clear answer.
  select * into v_shift from public.shift where id = authz.current_shift();
  if not found then
    raise exception 'submit_pickling_card: no shift is open at the plant right now (local time %). A job card belongs to a shift (SYSTEM_DESIGN §4), so there is nothing to file this against',
      authz.plant_local_time()
      using errcode = '23514';
  end if;

  -- ---------------------------------------------------------------------------
  -- The shift's BUSINESS DAY, not the calendar date of the timestamp.
  -- ---------------------------------------------------------------------------
  --
  -- SYSTEM_DESIGN §4: "Job cards belong to a shift, not a calendar date. Night
  -- shift crossing midnight must not split across reporting days."
  --
  -- A night shift running 22:00 to 06:00 belongs to the day it STARTED. Work
  -- recorded at 02:00 is therefore filed under yesterday, which is what the
  -- supervisor means when he asks for Tuesday night's production. Taking the
  -- calendar date would split one shift's output across two reports and make
  -- every yield figure for both days wrong.
  --
  -- The plant's wall clock decides, not the server's: a coil picked at 02:00 in
  -- Karachi is still the previous UTC day, and a date nobody at the plant
  -- recognises is a date nobody trusts. Same reasoning as lot_code.mint.
  select (now() at time zone p.timezone) into v_local_ts
  from public.plant p where p.id = v_lot.plant_id;

  v_shift_date := case
    when v_shift.crosses_midnight and v_local_ts::time < v_shift.end_time
      then (v_local_ts - interval '1 day')::date
    else v_local_ts::date
  end;

  if p_output_kg is null or p_output_kg < 0 then
    raise exception 'submit_pickling_card: weight out must be zero or more, got %', p_output_kg
      using errcode = '22023';
  end if;

  -- Heavier out than in is not a reading, it is a typo or a wrong lot. Refused
  -- here rather than left to fn.derive_outputs, so the message names the two
  -- weights instead of reporting a negative residual.
  if p_output_kg > v_lot.weight_kg then
    raise exception 'submit_pickling_card: weight out (% kg) exceeds the lot (% kg) -- check the lot is the right one',
      p_output_kg, v_lot.weight_kg
      using errcode = '22023';
  end if;

  insert into public.job_card
    (plant_id, process_type, machine_id, shift_id, worker_id, shift_date,
     status, loss_kg, client_uuid)
  values
    (v_lot.plant_id, 'pickling', p_machine_id, v_shift.id, v_worker.id,
     v_shift_date,
     'draft',
     -- Pickling must record its loss explicitly: fn.assert_balance rejects a
     -- NULL here, because "not measured" is not the same as zero (0017).
     0,
     p_client_uuid)
  returning id into v_card_id;

  -- The scale loss, BEFORE the split. fn.split_lot asserts the parent balances
  -- against its children plus scrap, so the loss has to be on the card by the
  -- time it runs -- steel does not vanish in a split, and 100 kg unaccounted is
  -- exactly what it refuses.
  --
  -- Written as is_derived, because it is: SYSTEM_DESIGN §2 makes pickling's
  -- scale loss the residual of two weighings, never a number anyone types.
  -- fn.derive_outputs recomputes and replaces this row at submit; writing it
  -- here is what lets the split happen at all, and both arrive at input - output.
  insert into public.scrap_entry
    (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived, note)
  select v_lot.plant_id, v_card_id, sr.id, v_lot.weight_kg - p_output_kg, true,
         'Scale loss at pickling, derived from the two weighings'
  from public.scrap_reason sr
  where sr.plant_id = v_lot.plant_id and sr.code = 'PKL-SCALE' and sr.is_active;

  -- ---------------------------------------------------------------------------
  -- The output lot, via agent B's fn.split_lot.
  -- ---------------------------------------------------------------------------
  --
  -- Not a hand-rolled INSERT. Operators deliberately have NO insert policy on
  -- `lot` (M04): lots are minted by the system, not by the tablet. split_lot is
  -- SECURITY DEFINER and is the sanctioned route -- it records the job_input,
  -- mints the code, creates the child with its parent link, and marks the
  -- parent consumed, all in one place that M08 tests.
  --
  -- Pickling is a 1:1 transformation, so the array has exactly one entry. The
  -- lot_type is left to split_lot's own rule, which keeps a coil a coil for
  -- pickling (SYSTEM_DESIGN §2 -- mass changes, form does not).
  v_children := fn.split_lot(
    v_lot.id,
    jsonb_build_array(jsonb_build_object('weight_kg', p_output_kg)),
    v_card_id
  );
  v_out_lot := v_children[1];

  insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
  values (v_lot.plant_id, v_card_id, v_out_lot, p_output_kg)
  on conflict (job_card_id, lot_id) do nothing;

  -- A reason code is required when the verdict is not ok, and recording it is
  -- what lets the card proceed. SYSTEM_DESIGN §8: out of tolerance never blocks
  -- recording -- it demands a reason and routes to approval.
  if p_reason_code is not null then
    select id into v_reason from public.scrap_reason
    where code = p_reason_code and plant_id = v_lot.plant_id and is_active;

    if v_reason is null then
      raise exception 'submit_pickling_card: unknown scrap reason "%"', p_reason_code
        using errcode = '23503';
    end if;

    insert into public.scrap_entry
      (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived, note)
    values (v_lot.plant_id, v_card_id, v_reason, 0, false,
            'Reason recorded at entry for an out-of-tolerance reading');
  end if;

  -- Submit. This fires trg_job_card_status, which derives every weight from
  -- calc.*, asserts the balance and evaluates tolerance -- so nothing the
  -- client sent is trusted, and an unbalanced card cannot get this far.
  update public.job_card set status = 'pending_approval' where id = v_card_id;

  -- Read the status back. A BEFORE trigger that rewrites NEW is invisible to
  -- row_count, so "the UPDATE affected one row" does not mean the card is
  -- where it was asked to be. This is agent B's finding from M14 (0029), and
  -- it applies to every caller of a gated UPDATE, not just to approvals.
  if (select status from public.job_card where id = v_card_id) <> 'pending_approval' then
    raise exception 'submit_pickling_card: card % did not reach pending_approval', v_card_id
      using errcode = '23514';
  end if;

  return v_card_id;
end;
$$;

comment on function public.submit_pickling_card(uuid, uuid, uuid, numeric, text) is
$doc$Creates and submits one pickling job card from the operator's single typed
number. DP-01 M10.

One transaction: card, input, output lot, output row, status transition. Five
client-side writes could leave a card with an input and no output on a dropped
connection.

Idempotent on client_uuid -- a retried offline push returns the existing card
rather than creating a second one (SYSTEM_DESIGN §7).

The shift is resolved server-side from the plant's wall clock, not passed in:
which shift an operator is working is a fact about the time, not a choice.

SECURITY INVOKER, so RLS, the M03 balance gate and M04's column scope all still
apply. Sends NO derived value: fn.derive_outputs recomputes them.$doc$;

grant execute on function public.submit_pickling_card(uuid, uuid, uuid, numeric, text)
  to authenticated, service_role;

drop function if exists public.submit_pickling_card(uuid, uuid, uuid, uuid, numeric, text);
