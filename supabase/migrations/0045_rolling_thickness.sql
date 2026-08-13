-- 0045_rolling_thickness.sql  --  item 4: the mill reduces, and says by how much
--
-- ---------------------------------------------------------------------------
-- WHAT ROLLING RECORDS, AND WHY THE THICKNESS HAS TO TRAVEL
-- ---------------------------------------------------------------------------
--
-- Rolling is the stage that changes thickness. The operator reads the coil's
-- thickness off the gauge AFTER the pass and enters it; everything downstream
-- must then read THAT number, not the one on the GRN.
--
-- This is the same chain rule SD-01 §2 states for width, and it has already
-- gone wrong once in this project for weight. The failure mode is identical
-- and silent: the pipe mill computing a wall from the original coil thickness
-- still produces a plausible number, every card still balances, and the yield
-- report is quietly wrong for every pipe made from that coil.
--
-- The carrying is already possible — submit_job_card passes thickness_mm
-- through to fn.split_lot per child, and 0044 widened the column to three
-- decimals. What was missing is the RULE.
--
-- ---------------------------------------------------------------------------
-- A ROLLING MILL REDUCES. AN INCREASE IS A TRANSPOSITION, NOT A READING.
-- ---------------------------------------------------------------------------
--
-- If the thickness after is greater than the thickness before, the operator has
-- almost certainly typed the two the wrong way round, or read the wrong gauge.
-- Physically the mill cannot thicken a coil.
--
-- It is refused unless a reason code is attached — NOT refused outright, and
-- NOT accepted silently. §8 is explicit that the system must never refuse to
-- record reality: "a system that refuses to record reality is a system that
-- gets a paper register kept beside it." But an unexplained impossible reading
-- saved without comment is how a transposition reaches a yield report.
--
-- So the shape is the one this codebase already uses for out-of-tolerance
-- weights: record it, demand a reason, route it to a supervisor. The reason
-- code is the operator saying "I know, and here is why" — a re-rolled coil, a
-- gauge changed mid-pass, a mis-set stand.

create or replace function fn.assert_rolling_thickness(p_job_card_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_card        public.job_card%rowtype;
  v_in_mm       numeric(10,3);
  v_out_mm      numeric(10,3);
  v_has_reason  boolean;
begin
  select * into v_card from public.job_card where id = p_job_card_id;
  if not found or v_card.process_type <> 'rolling' then
    return;
  end if;

  select max(l.thickness_mm) into v_in_mm
  from public.job_input ji join public.lot l on l.id = ji.lot_id
  where ji.job_card_id = p_job_card_id;

  select max(l.thickness_mm) into v_out_mm
  from public.job_output jo join public.lot l on l.id = jo.lot_id
  where jo.job_card_id = p_job_card_id;

  -- Either side unknown is not a violation. A coil received without a gauge
  -- reading is a gap in the GRN, and refusing the rolling card for it would
  -- punish the operator for the office's missing field.
  if v_in_mm is null or v_out_mm is null then
    return;
  end if;

  if v_out_mm < v_in_mm then
    return;
  end if;

  -- An operator-stated reason. is_derived = false is what distinguishes it from
  -- the engine's own residual row, the same test submit_job_card uses.
  select exists (
    select 1 from public.scrap_entry se
    where se.job_card_id = p_job_card_id and not se.is_derived
  ) into v_has_reason;

  if not v_has_reason then
    raise exception
      'rolling: thickness after (% mm) is not less than thickness before (% mm) -- a rolling mill reduces. Check the two are not transposed; if the reading is correct, attach a reason code.',
      v_out_mm, v_in_mm
      using errcode = '22023',
            hint = 'Pass p_reason_code to submit_job_card to record this deliberately.';
  end if;
end;
$$;

comment on function fn.assert_rolling_thickness(uuid) is
$doc$Refuses a rolling card whose output thickness is not less than its input,
unless the operator attached a reason code.

A rolling mill reduces. An increase is a transposition or a misread gauge, and
saving it silently puts a wrong wall thickness on every pipe made from the coil.

Not an outright refusal: §8 forbids a system that will not record reality, so an
explained reading is accepted and routed to a supervisor. Unexplained is refused.

A NULL on either side returns without complaint -- a coil received without a
gauge reading is a gap in the GRN, not the rolling operator's error.$doc$;

-- ---------------------------------------------------------------------------
-- The output lot keeps the thickness the operator entered.
-- ---------------------------------------------------------------------------
--
-- fn.derive_outputs' rolling branch sets the output WEIGHT and says nothing
-- about thickness, so a card that passed one through kept it and a card that
-- did not left the column null — and a null thickness at rolling means slitting
-- and the mill have nothing to read. This fills it from the input only when the
-- operator gave no reading, which records "unchanged" rather than "unknown".
create or replace function fn.carry_rolling_thickness(p_job_card_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_in_mm numeric(10,3);
begin
  select max(l.thickness_mm) into v_in_mm
  from public.job_input ji join public.lot l on l.id = ji.lot_id
  where ji.job_card_id = p_job_card_id;

  update public.lot l
  set thickness_mm = v_in_mm
  from public.job_output jo
  where jo.job_card_id = p_job_card_id
    and l.id = jo.lot_id
    and l.thickness_mm is null;
end;
$$;

comment on function fn.carry_rolling_thickness(uuid) is
  'Fills an output lot thickness the operator did not supply from the input lot, so a downstream stage never reads NULL. An entered value is never overwritten.';
