-- 0046_slitting_plan_and_mill_output.sql  --  items 5 and 6, server side
--
-- ===========================================================================
-- ITEM 5 -- A SLITTING PLAN WIDER THAN THE COIL IS ARITHMETIC, NOT TOLERANCE
-- ===========================================================================
--
-- 8 x 94 mm + 4 x 120 mm is 1,232 mm, which fits a 1250 mm coil with 18 mm of
-- side trim. 8 x 94 mm + 4 x 200 mm is 1,552 mm, which does not fit anything.
--
-- The second is not an unusual reading to be flagged and approved. It is a plan
-- that cannot be executed, and the distinction matters because this system's
-- whole posture toward strange numbers is "record it and ask a supervisor"
-- (§8). That posture is right for a WEIGHT — the steel is on the floor whatever
-- the scale says. It is wrong for a plan, because there is no reality here to
-- record: nobody cut 1,552 mm of strip from a 1,250 mm coil.
--
-- Left unchecked it would not even fail loudly. calc.width_split is a ratio, so
-- each strip would simply be computed as a larger share of the coil, the total
-- would exceed the input, and the balance would fail with a residual error
-- about mass appearing from nowhere — technically true and completely useless
-- to the operator who mistyped a width.
--
-- Checked BEFORE the split, so the message names the actual mistake.

create or replace function fn.assert_slitting_plan(p_input_lot_id uuid, p_outputs jsonb)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_input_width numeric(10,2);
  v_planned     numeric(12,2);
begin
  -- Read from the LOT directly, not through job_input: this runs BEFORE
  -- fn.split_lot, which is what writes job_input. Checking after the split would
  -- mean the impossible plan had already minted its child lots.
  select l.width_mm into v_input_width
  from public.lot l where l.id = p_input_lot_id;

  if v_input_width is null then
    raise exception 'slitting: the input coil has no width recorded -- a strip plan cannot be checked against it'
      using errcode = '22023';
  end if;

  -- Every element carries its own width; a mixed plan is several widths in one
  -- array. Summing the array is summing the plan.
  select coalesce(sum((e ->> 'width_mm')::numeric), 0)
    into v_planned
  from jsonb_array_elements(p_outputs) e
  where (e ->> 'width_mm') is not null;

  if v_planned > v_input_width then
    raise exception
      'slitting: the plan is % mm wide but the coil is only % mm -- % mm too much. Check the widths and counts.',
      round(v_planned, 2), round(v_input_width, 2), round(v_planned - v_input_width, 2)
      using errcode = '22023',
            hint = 'Total width used = sum of (strip width x count). It must be at most the coil width; what is left over is the side trim.';
  end if;
end;
$$;

comment on function fn.assert_slitting_plan(uuid, jsonb) is
$doc$Refuses a slitting plan whose strips are wider in total than the coil.

Arithmetic, not tolerance. An out-of-band WEIGHT gets recorded and routed to a
supervisor because the steel exists whatever the scale said; a plan that does not
fit describes a cut nobody made, so there is nothing to record.

Checked before fn.split_lot so the error names the mistake. Left to the balance
engine it would surface as "outputs exceed inputs", which is true and tells the
operator nothing about the width they mistyped.$doc$;

-- ===========================================================================
-- ITEM 6 -- THE MILL'S PIECE COUNT NOW ACTUALLY DRIVES THE WEIGHT
-- ===========================================================================
--
-- fn.derive_outputs has had a pipe_mill branch since 0018. It loops over
-- production_output, reads the SKU's FROZEN cut_length_m and kg_per_m, and
-- computes the bundle weight through calc.mill_output.
--
-- Nothing ever inserted a production_output row from the submit path. The loop
-- ran zero times on every card an operator ever filed, so the "derived" output
-- weight was whatever the client had sent, and the mill scrap was the residual
-- against a number nobody had derived. The derivation was real, tested, and
-- unreachable.
--
-- That is exactly the defect item 6 describes from the other side: "the
-- operator enters a count, not a weight... it feeds a derivation that produces
-- the balance figure." It could not, because the count never reached the table
-- the derivation reads.
--
-- This writes the row. The client sends sku_id and piece_count per output; the
-- weight it may also send is ignored, because fn.derive_outputs overwrites it
-- from the frozen SKU figures inside the same trigger that asserts the balance.

create or replace function fn.record_mill_output(p_job_card_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_card public.job_card%rowtype;
  v_row  record;
begin
  select * into v_card from public.job_card where id = p_job_card_id;
  if not found or v_card.process_type <> 'pipe_mill' then
    return;
  end if;

  for v_row in
    select jo.lot_id, l.sku_id, l.piece_count
    from public.job_output jo
    join public.lot l on l.id = jo.lot_id
    where jo.job_card_id = p_job_card_id
  loop
    -- Both are required, and saying which is missing beats a foreign-key error.
    -- A bundle with no SKU has no kg_per_m to compute against; a bundle with no
    -- count has nothing to multiply.
    if v_row.sku_id is null then
      raise exception 'pipe_mill: output bundle has no SKU -- the weight is derived from the SKU''s frozen kg per metre and cannot be computed without one'
        using errcode = '22023';
    end if;
    if v_row.piece_count is null or v_row.piece_count <= 0 then
      raise exception 'pipe_mill: output bundle has no pipe count -- the operator records how many pipes came off the mill, and the weight follows from it'
        using errcode = '22023';
    end if;

    insert into public.production_output
      (plant_id, job_card_id, sku_id, bundle_lot_id, piece_count, weight_kg)
    values
      (v_card.plant_id, p_job_card_id, v_row.sku_id, v_row.lot_id, v_row.piece_count, 0)
    on conflict do nothing;
  end loop;
end;
$$;

comment on function fn.record_mill_output(uuid) is
$doc$Writes the production_output row the pipe mill's derivation reads.

fn.derive_outputs has computed bundle weight from piece count x the SKU's frozen
cut_length_m x kg_per_m since 0018, but nothing on the submit path ever inserted
the row it loops over -- so the loop ran zero times for every card an operator
filed and the client's own weight stood.

weight_kg is inserted as 0 deliberately. fn.derive_outputs overwrites it inside
the same trigger that asserts the balance, and seeding it with a client-supplied
figure would make the payload look authoritative.$doc$;
