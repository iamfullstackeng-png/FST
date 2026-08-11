-- 0032_submit_job_card.sql  --  M11: one submit for every process
--
-- DP-01 M11 is "six configs". This is the server half of it.
--
-- ---------------------------------------------------------------------------
-- WHY ONE FUNCTION AND NOT SIX
-- ---------------------------------------------------------------------------
--
-- 0031 shipped submit_pickling_card: 200 lines, of which about fifteen are
-- about pickling. Everything else -- the worker lookup, idempotency on
-- client_uuid, resolving the shift from the plant's wall clock, the business-day
-- rule for a night shift, the split, the status transition, reading the status
-- back because a BEFORE trigger is invisible to row_count -- is identical for
-- every stage in the mill.
--
-- Copying that five times would mean five places to fix the next defect found in
-- any of it, and this project has already been bitten by exactly that shape of
-- duplication (three sign-in panels, two session stores). Worse, the five copies
-- would drift silently: nothing fails when submit_rolling_card keeps a bug that
-- submit_pickling_card had fixed.
--
-- So the process becomes a PARAMETER, and what actually differs per stage
-- becomes data:
--
--   what comes out      p_outputs, a JSON array. One element for a 1:1 stage,
--                       fourteen for slitting. fn.split_lot (M08) already
--                       accepts weight_kg / width_mm / thickness_mm / lot_type /
--                       piece_count per child and derives the child's type from
--                       the process, so the shape of the mill is already
--                       expressed there and is not duplicated here.
--
--   where the residual  the derived-only scrap_reason for the process, if the
--   is recorded         plant defines one (PKL-SCALE, HRC-TRIM, SLT-TRIM,
--                       MIL-SCRAP). Rolling has none, and that is not an
--                       oversight -- see below.
--
-- submit_pickling_card is KEPT and delegates here, because the operator screen
-- and e2e both call it and a demo is not the moment to change a working call
-- site. It is marked deprecated in its comment.
--
-- ---------------------------------------------------------------------------
-- THE RESIDUAL, AND WHY ROLLING IS DIFFERENT
-- ---------------------------------------------------------------------------
--
-- SYSTEM_DESIGN §1: input = output + scrap + loss. Every stage weighs its input
-- and its output; the difference has to land somewhere, and which term it lands
-- in is a statement about the material, not an implementation choice.
--
--   SCRAP is steel that still exists and can be sold. Edge trim, crop ends,
--   weld rejects. The plant has a derived-only reason code for each stage that
--   produces it, and the residual is written as a scrap_entry against that code.
--
--   LOSS is steel that is gone. Pickling dissolves scale into the acid bath;
--   nobody sweeps that up. Rolling loses a little to scale and oil.
--
-- Rolling has no derived-only code in scrap_reason, so its residual goes to
-- job_card.loss_kg. That is read from the DATA rather than hardcoded per
-- process: if the plant later decides rolling crop is worth collecting, they add
-- a derived-only ROL- code and this function starts writing scrap entries
-- without being edited.
--
-- Note pickling writes loss_kg = 0 and puts its residual in scrap_entry, which
-- 0031 established and this preserves exactly.

create or replace function public.submit_job_card(
  p_client_uuid   uuid,
  p_process_type  public.process_type,
  p_machine_id    uuid,
  p_input_lot_id  uuid,
  p_outputs       jsonb,
  p_reason_code   text default null
)
returns uuid
language plpgsql
-- SECURITY INVOKER: the caller's RLS, the M03 balance gate and M04's column
-- scope all still apply. A SECURITY DEFINER convenience wrapper here would hand
-- an operator a route around every policy M04 wrote.
security invoker
set search_path = public, pg_temp
as $$
declare
  v_worker      public.worker%rowtype;
  v_lot         public.lot%rowtype;
  v_shift       public.shift%rowtype;
  v_card_id     uuid;
  v_children    uuid[];
  v_reason      uuid;
  v_local_ts    timestamp;
  v_shift_date  date;
  v_total_out   numeric(12,3);
  v_residual    numeric(12,3);
  v_derived_id  uuid;
  v_split       jsonb;
  v_i           int;
begin
  select * into v_worker from public.worker
  where auth_user_id = auth.uid() and is_active;
  if not found then
    raise exception 'submit_job_card: no active worker for this login'
      using errcode = '42501';
  end if;

  -- IDEMPOTENCY. SYSTEM_DESIGN §7: "Server upserts on client_uuid -- duplicate
  -- pushes are no-ops." The outbox retries on reconnect, and a tablet that
  -- pushed successfully then lost the response will push the same uuid again.
  select id into v_card_id from public.job_card where client_uuid = p_client_uuid;
  if v_card_id is not null then
    return v_card_id;
  end if;

  select * into v_lot from public.lot where id = p_input_lot_id;
  if not found then
    raise exception 'submit_job_card: input lot % not found or not visible', p_input_lot_id
      using errcode = 'P0002';
  end if;

  -- ---------------------------------------------------------------------------
  -- The outputs, validated before anything is written.
  -- ---------------------------------------------------------------------------
  if p_outputs is null
     or jsonb_typeof(p_outputs) <> 'array'
     or jsonb_array_length(p_outputs) = 0 then
    raise exception 'submit_job_card: p_outputs must be a non-empty JSON array'
      using errcode = '22023',
            hint = 'One element per output lot: [{"weight_kg": 2430.4}]. Slitting sends one per strip.';
  end if;

  v_total_out := 0;
  v_i := 0;
  for v_split in select * from jsonb_array_elements(p_outputs)
  loop
    v_i := v_i + 1;
    if (v_split ->> 'weight_kg') is null then
      raise exception 'submit_job_card: output % has no weight_kg (%)', v_i, v_split
        using errcode = '22023';
    end if;
    if (v_split ->> 'weight_kg')::numeric < 0 then
      raise exception 'submit_job_card: output % has a negative weight (%)',
        v_i, v_split ->> 'weight_kg'
        using errcode = '22023';
    end if;
    v_total_out := v_total_out + round((v_split ->> 'weight_kg')::numeric, 3);
  end loop;

  -- Heavier out than in is not a reading, it is a typo or the wrong lot. Refused
  -- here rather than left to fn.derive_outputs, so the message names both
  -- weights instead of reporting a negative residual.
  if v_total_out > v_lot.weight_kg then
    raise exception 'submit_job_card: total output (% kg) exceeds the lot (% kg) -- check the lot is the right one',
      v_total_out, v_lot.weight_kg
      using errcode = '22023';
  end if;

  v_residual := round(v_lot.weight_kg - v_total_out, 3);

  -- THE SHIFT IS NOT A PARAMETER. It is resolved from the plant's wall clock,
  -- because which shift an operator is working is a fact about the time, not a
  -- choice they make. Accepting it from a client would let a card be filed under
  -- a shift that is not open.
  select * into v_shift from public.shift where id = authz.current_shift();
  if not found then
    raise exception 'submit_job_card: no shift is open at the plant right now (local time %). A job card belongs to a shift (SYSTEM_DESIGN §4), so there is nothing to file this against',
      authz.plant_local_time()
      using errcode = '23514';
  end if;

  -- The shift's BUSINESS DAY, not the calendar date. SYSTEM_DESIGN §4: "Night
  -- shift crossing midnight must not split across reporting days." A night shift
  -- running 22:00 to 06:00 belongs to the day it STARTED, so work recorded at
  -- 02:00 is filed under yesterday -- which is what a supervisor means when he
  -- asks for Tuesday night's production. The PLANT's wall clock decides, not the
  -- server's: a coil picked at 02:00 in Karachi is still the previous UTC day.
  select (now() at time zone p.timezone) into v_local_ts
  from public.plant p where p.id = v_lot.plant_id;

  v_shift_date := case
    when v_shift.crosses_midnight and v_local_ts::time < v_shift.end_time
      then (v_local_ts - interval '1 day')::date
    else v_local_ts::date
  end;

  -- Does this process classify its residual as recoverable scrap? Read from the
  -- reference data, not branched on the process name.
  select sr.id into v_derived_id
  from public.scrap_reason sr
  where sr.plant_id = v_lot.plant_id
    and sr.process_type = p_process_type
    and sr.is_derived_only
    and sr.is_active
  limit 1;

  insert into public.job_card
    (plant_id, process_type, machine_id, shift_id, worker_id, shift_date,
     status, loss_kg, client_uuid)
  values
    (v_lot.plant_id, p_process_type, p_machine_id, v_shift.id, v_worker.id,
     v_shift_date,
     'draft',
     -- Never NULL: fn.assert_balance rejects it, because "not measured" is not
     -- the same as zero (0017). The residual goes here only when the process has
     -- no derived scrap code to carry it.
     case when v_derived_id is null then v_residual else 0 end,
     p_client_uuid)
  returning id into v_card_id;

  -- The residual as scrap, BEFORE the split. fn.split_lot asserts the parent
  -- balances against its children plus scrap, so it has to be on the card by the
  -- time that runs -- steel does not vanish in a split, and an unaccounted
  -- hundred kilograms is exactly what it refuses.
  --
  -- is_derived, because it is: this is the residual of two weighings, never a
  -- number anyone typed. fn.derive_outputs recomputes and replaces it at submit.
  if v_derived_id is not null and v_residual > 0 then
    insert into public.scrap_entry
      (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived, note)
    values (v_lot.plant_id, v_card_id, v_derived_id, v_residual, true,
            'Residual at ' || p_process_type || ', derived from the weighings');
  end if;

  -- The output lots, via agent B's fn.split_lot. NOT a hand-rolled INSERT:
  -- operators deliberately have no insert policy on `lot` (M04), because lots
  -- are minted by the system and not by a tablet. split_lot is the sanctioned
  -- route -- it records the job_input, mints the code, links the parent, marks
  -- it consumed, and derives the child lot_type from the process.
  v_children := fn.split_lot(v_lot.id, p_outputs, v_card_id);

  insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
  select v_lot.plant_id, v_card_id, child.id, child.weight_kg
  from unnest(v_children) as c(id)
  join public.lot child on child.id = c.id
  on conflict (job_card_id, lot_id) do nothing;

  -- A reason code is required when the verdict is not ok, and recording it is
  -- what lets the card proceed. SYSTEM_DESIGN §8: out of tolerance never blocks
  -- recording -- it demands a reason and routes to approval.
  if p_reason_code is not null then
    select id into v_reason from public.scrap_reason
    where code = p_reason_code and plant_id = v_lot.plant_id and is_active;

    if v_reason is null then
      raise exception 'submit_job_card: unknown scrap reason "%"', p_reason_code
        using errcode = '23503';
    end if;

    insert into public.scrap_entry
      (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived, note)
    values (v_lot.plant_id, v_card_id, v_reason, 0, false,
            'Reason recorded at entry for an out-of-tolerance reading');
  end if;

  -- Submit. Fires trg_job_card_status, which derives every weight from calc.*,
  -- asserts the balance and evaluates tolerance -- so nothing the client sent is
  -- trusted, and an unbalanced card cannot get this far.
  update public.job_card set status = 'pending_approval' where id = v_card_id;

  -- Read the status back. A BEFORE trigger that rewrites NEW is invisible to
  -- row_count, so "the UPDATE affected one row" does not mean the card is where
  -- it was asked to be. Agent B's finding from M14 (0029); it applies to every
  -- caller of a gated UPDATE.
  if (select status from public.job_card where id = v_card_id) <> 'pending_approval' then
    raise exception 'submit_job_card: card % did not reach pending_approval', v_card_id
      using errcode = '23514';
  end if;

  return v_card_id;
end;
$$;

comment on function public.submit_job_card(uuid, public.process_type, uuid, uuid, jsonb, text) is
$doc$Creates and submits one job card for ANY process. DP-01 M11.

One transaction: card, input, output lots, output rows, status transition.

The process is a parameter and what differs per stage is data -- p_outputs carries
one element per output lot (one for a 1:1 stage, fourteen for slitting), and
whether the residual is scrap or loss is read from scrap_reason.is_derived_only
rather than branched on the process name.

Idempotent on client_uuid. The shift is resolved server-side from the plant's
wall clock. SECURITY INVOKER, so RLS and the balance gate still apply. Sends no
derived value: fn.derive_outputs recomputes them.$doc$;

grant execute on function public.submit_job_card(uuid, public.process_type, uuid, uuid, jsonb, text)
  to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- submit_pickling_card now delegates.
-- ---------------------------------------------------------------------------
--
-- Kept rather than dropped: the operator screen and two e2e specs call it, and
-- there is no version of "improve the server" that is worth breaking a working
-- call site for. The signature is unchanged, so nothing client-side moves.
create or replace function public.submit_pickling_card(
  p_client_uuid  uuid,
  p_machine_id   uuid,
  p_input_lot_id uuid,
  p_output_kg    numeric,
  p_reason_code  text default null
)
returns uuid
language sql
security invoker
set search_path = public, pg_temp
as $$
  select public.submit_job_card(
    p_client_uuid,
    'pickling'::public.process_type,
    p_machine_id,
    p_input_lot_id,
    jsonb_build_array(jsonb_build_object('weight_kg', p_output_kg)),
    p_reason_code
  );
$$;

comment on function public.submit_pickling_card(uuid, uuid, uuid, numeric, text) is
$doc$DEPRECATED -- a thin wrapper over public.submit_job_card, kept because the
operator screen and the e2e specs call it. New callers should use
submit_job_card directly, which takes the process type and an output array.$doc$;

grant execute on function public.submit_pickling_card(uuid, uuid, uuid, numeric, text)
  to authenticated, service_role;
