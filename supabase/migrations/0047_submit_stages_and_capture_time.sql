-- 0047_submit_stages_and_capture_time.sql  --  wiring items 4-6, and the lag
--
-- ===========================================================================
-- WHEN THE OPERATOR ENTERED IT, NOT ONLY WHEN WE RECEIVED IT
-- ===========================================================================
--
-- The process log could say when this database accepted a card and nothing
-- else, because nothing else was ever sent. §7 makes the tablet durable first
-- and the network second on purpose, so a card entered at 06:00 in a dead spot
-- and pushed at 14:00 when the tablet reached the office is normal operation —
-- and it arrived indistinguishable from one entered at 13:59.
--
-- Eight hours is exactly the gap a supervisor needs to see. It is the
-- difference between "this reading is from the shift I am reviewing" and "this
-- reading is from this morning and the coil has been through two more machines
-- since". Without it, `received_at` is not just incomplete, it is misleading:
-- it looks like a capture time and is not one.
--
-- The tablet already holds the moment — the outbox stamps `created_at` when the
-- row becomes durable, which IS the moment the operator pressed save. It simply
-- never travelled. Now it does.
--
-- IT IS THE CLIENT'S CLAIM, AND IS TREATED AS ONE. A tablet's clock can be
-- wrong, so this is stored beside `created_at` rather than replacing it, and
-- the constraint below refuses only the physically impossible: a capture time
-- in the future of the moment the server received it. Everything else is a fact
-- about the device, and the log shows both so a reader can judge.
alter table public.job_card
  add column if not exists captured_at timestamptz;

comment on column public.job_card.captured_at is
$doc$When the OPERATOR pressed save on the tablet, as claimed by the tablet.

Distinct from created_at, which is when this database accepted the row. On an
offline-first floor (§7) the two can be hours apart, and that gap is what tells a
supervisor whether a reading belongs to the shift under review.

A CLIENT CLAIM, not an authority. The device's clock may be wrong, so it is kept
alongside created_at rather than replacing it and the process log shows both.
NULL for every card filed before this column existed, and for any client that
does not send it -- which is why nothing computes from it without a null check.$doc$;

-- Skew is tolerated; time travel is not. A tablet a few minutes fast is a
-- device to correct, not a card to refuse. A capture time an hour AFTER the
-- server received the row is not a clock error worth keeping.
alter table public.job_card
  drop constraint if exists job_card_captured_before_received;
alter table public.job_card
  add constraint job_card_captured_before_received
  check (captured_at is null or captured_at <= created_at + interval '1 hour');

-- ===========================================================================
-- submit_job_card: the same function, with the three stage rules wired in
-- ===========================================================================
--
-- Each rule runs at the only point where it can work:
--
--   slitting plan     BEFORE the split. fn.split_lot mints the child lots, so a
--                     plan checked afterwards has already created them.
--   mill output       AFTER job_output exists and BEFORE the status change,
--                     because the status trigger is what runs derive_outputs
--                     and derive_outputs is what reads production_output.
--   rolling thickness AFTER the split, since it compares the input lot against
--                     the output lot the split created.
--
-- The reason-code insert MOVED. It used to run after the split; the rolling
-- check needs to know whether a reason was attached, so the reason is recorded
-- first and the check reads it. Order is behaviour here, not tidiness.

create or replace function public.submit_job_card(
  p_client_uuid   uuid,
  p_process_type  public.process_type,
  p_machine_id    uuid,
  p_input_lot_id  uuid,
  p_outputs       jsonb,
  p_reason_code   text default null,
  -- Optional so every existing caller — the e2e specs, submit_pickling_card —
  -- keeps working unchanged. PostgREST resolves overloads by the exact set of
  -- argument names, so a client that omits it still finds this function.
  p_captured_at   timestamptz default null
)
returns uuid
language plpgsql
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

  select id into v_card_id from public.job_card where client_uuid = p_client_uuid;
  if v_card_id is not null then
    return v_card_id;
  end if;

  select * into v_lot from public.lot where id = p_input_lot_id;
  if not found then
    raise exception 'submit_job_card: input lot % not found or not visible', p_input_lot_id
      using errcode = 'P0002';
  end if;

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
    v_total_out := v_total_out + (v_split ->> 'weight_kg')::numeric;
  end loop;

  -- ITEM 5. Before anything is written: a plan wider than the coil describes a
  -- cut nobody made, and the child lots must not exist for it.
  if p_process_type = 'slitting' then
    perform fn.assert_slitting_plan(p_input_lot_id, p_outputs);
  end if;

  select * into v_shift from public.shift s
  where s.plant_id = v_lot.plant_id and s.id = authz.current_shift();
  if not found then
    raise exception 'submit_job_card: no shift is open at this plant right now'
      using errcode = '22023';
  end if;

  v_local_ts := (now() at time zone (select timezone from public.plant where id = v_lot.plant_id));
  v_shift_date := case
    when v_shift.crosses_midnight and v_local_ts::time < v_shift.end_time
    then (v_local_ts::date - 1)
    else v_local_ts::date
  end;

  v_derived_id := fn.derived_scrap_reason(p_process_type, v_lot.plant_id);
  v_residual := v_lot.weight_kg - v_total_out;

  insert into public.job_card
    (plant_id, process_type, machine_id, shift_id, worker_id, shift_date,
     status, loss_kg, client_uuid, captured_at)
  values
    (v_lot.plant_id, p_process_type, p_machine_id, v_shift.id, v_worker.id,
     v_shift_date, 'draft',
     case when v_derived_id is null then v_residual else 0 end,
     p_client_uuid, p_captured_at)
  returning id into v_card_id;

  if v_derived_id is not null and v_residual > 0 then
    insert into public.scrap_entry
      (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived, note)
    values (v_lot.plant_id, v_card_id, v_derived_id, v_residual, true,
            'Residual at ' || p_process_type || ', derived from the weighings');
  end if;

  -- MOVED UP from after the split. fn.assert_rolling_thickness asks whether the
  -- operator attached a reason, so the reason has to be on the card before the
  -- question is asked.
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

  v_children := fn.split_lot(v_lot.id, p_outputs, v_card_id);

  insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
  select v_lot.plant_id, v_card_id, child.id, child.weight_kg
  from unnest(v_children) as c(id)
  join public.lot child on child.id = c.id
  on conflict (job_card_id, lot_id) do nothing;

  -- ITEM 4. The output lot keeps the entered reading, or inherits the input's
  -- when none was given, and an increase without a reason is refused.
  if p_process_type = 'rolling' then
    perform fn.carry_rolling_thickness(v_card_id);
    perform fn.assert_rolling_thickness(v_card_id);
  end if;

  -- ITEM 6. The row fn.derive_outputs reads to turn a piece count into a weight.
  -- Must exist before the status change, because the status trigger is what
  -- calls derive_outputs.
  if p_process_type = 'pipe_mill' then
    perform fn.record_mill_output(v_card_id);
  end if;

  update public.job_card set status = 'pending_approval' where id = v_card_id;

  if (select status from public.job_card where id = v_card_id) <> 'pending_approval' then
    raise exception 'submit_job_card: card % did not reach pending_approval', v_card_id
      using errcode = '23514';
  end if;

  return v_card_id;
end;
$$;

comment on function public.submit_job_card(uuid, public.process_type, uuid, uuid, jsonb, text, timestamptz) is
$doc$Creates and submits one job card for ANY process. DP-01 M11, items 4-6.

One transaction: card, input, output lots, output rows, status transition.

THREE STAGE RULES, each at the only point it can run:
  slitting    the strip plan is checked BEFORE fn.split_lot, so an impossible
              plan never mints child lots
  rolling     output thickness is carried and then asserted to be a reduction,
              AFTER the split created the lot to compare
  pipe_mill   production_output is written BEFORE the status change, because the
              status trigger runs fn.derive_outputs and that is what reads it

p_captured_at is the tablet's claim about when the operator pressed save. It is
optional, so callers that predate it are unaffected, and it never replaces
created_at -- a device clock is not an authority.

Idempotent on client_uuid. SECURITY INVOKER, so RLS and the balance gate apply.
Sends no derived value: fn.derive_outputs recomputes them.$doc$;

grant execute on function public.submit_job_card(uuid, public.process_type, uuid, uuid, jsonb, text, timestamptz)
  to authenticated, service_role;
