-- 0053_receipt_coil_length.sql  --  the coil length derivation, made reachable
--
-- ---------------------------------------------------------------------------
-- A DERIVATION NOTHING FEEDS IS INDISTINGUISHABLE FROM NO DERIVATION
-- ---------------------------------------------------------------------------
--
-- fn.derive_outputs has had a 'receipt' branch since 0018:
--
--     when 'receipt' then
--       update public.lot set length_m = calc.coil_length(weight, thickness, width)
--
-- It has never run. derive_outputs is called from the job_card status trigger,
-- and no job_card has ever had process_type = 'receipt' — receive_coil mints
-- the lot directly, which is CORRECT: a receipt is not a transformation, there
-- is no input lot to balance against, and inventing a job card so a branch
-- becomes reachable would be shaping the plant around the code.
--
-- So the branch was correct, reviewed, covered by its own test, and dead. Every
-- coil in this plant had length_m NULL — 12 of 12 when this was found. The same
-- shape as the pipe mill's derivation, which computed bundle weight from a piece
-- count that nothing on the submit path ever inserted.
--
-- The derivation is moved to where the fact happens. Weight, thickness and width
-- are all present and final at receipt; that is the moment a coil's length
-- becomes knowable, and it never changes for that lot again.
--
-- The dead branch in fn.derive_outputs is deliberately LEFT IN PLACE and not
-- deleted here: it is one arm of a `case` over process_type, and a missing arm
-- would raise CASE_NOT_FOUND if a receipt card is ever created by some future
-- path. It is unreachable, not wrong. This comment is the record that it is
-- unreachable, which is what it was missing.
--
-- ---------------------------------------------------------------------------
-- THE NULL GUARD, AND A PROMISE THIS FUNCTION DOES NOT KEEP
-- ---------------------------------------------------------------------------
--
-- calc.coil_length needs all three figures, so the length is computed only when
-- thickness and width are both present. A missing dimension yields NULL, which
-- is the honest answer — not computable from what we were told. Never zero:
-- once a zero is written no report can tell "we never knew" from "it measured
-- nothing".
--
-- MEASURED WHILE TESTING THIS: that guard cannot currently fire from this
-- function, and the reason is a real inconsistency worth recording rather than
-- quietly designing around.
--
--   receive_coil declares  p_thickness_mm numeric default null
--                          p_width_mm     numeric default null
--   coil_receipt declares  thickness_mm   NOT NULL
--                          width_mm       NOT NULL
--
-- So a caller that omits them gets 23502 from the INSERT above, not a coil with
-- an unknown length. The signature advertises an optionality the table refuses.
-- Confirmed by calling it: heat LENGTH-CHECK-3 with neither dimension returned
-- "null value in column thickness_mm ... violates not-null constraint".
--
-- The guard stays, for two reasons. `lot.thickness_mm` and `lot.width_mm` ARE
-- nullable, so a lot can legitimately reach this expression without them if the
-- insert is ever reached another way; and whichever side of the inconsistency is
-- eventually resolved, computing a length from a NULL must not produce a zero.
--
-- Which side should give is a decision for the plant, not for this migration:
-- either the parameters lose their defaults (dimensions are genuinely required
-- at the gate) or the columns become nullable (a challan may name neither).
-- Today the first is what the schema enforces and the second is what the
-- function's signature suggests, and that is the part worth fixing.
--
-- ---------------------------------------------------------------------------
-- EVERYTHING ELSE IS THE 0041 DEFINITION, UNCHANGED
-- ---------------------------------------------------------------------------
--
-- The parameter order, the grade and weight guards, idempotency on
-- (plant_id, heat_no) rather than client_uuid, received_at/received_by, and
-- letting the trigger mint lot_code are all as they were. A first draft of this
-- migration rewrote them from memory and got four of them wrong; this one is the
-- live definition with a single expression added.

create or replace function public.receive_coil(
  p_client_uuid   uuid,
  p_supplier_id   uuid,
  p_grade_id      uuid,
  p_heat_no       text,
  p_declared_kg   numeric,
  p_actual_kg     numeric,
  p_thickness_mm  numeric default null,
  p_width_mm      numeric default null,
  p_rust          public.rust_condition default 'light',
  p_vehicle_no    text default null
)
returns uuid
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_worker  public.worker%rowtype;
  v_receipt uuid;
  v_machine uuid;
begin
  select * into v_worker from public.worker
  where auth_user_id = auth.uid() and is_active;
  if not found then
    raise exception 'receive_coil: no active worker for this login' using errcode = '42501';
  end if;

  if p_grade_id is null then
    raise exception 'receive_coil: a steel grade is required — a coil whose grade nobody recorded cannot be certified or matched to an order later'
      using errcode = '23502';
  end if;
  if p_actual_kg is null or p_actual_kg <= 0 then
    raise exception 'receive_coil: the weighbridge reading must be greater than zero, got %', p_actual_kg
      using errcode = '22023';
  end if;
  if p_declared_kg is null or p_declared_kg <= 0 then
    raise exception 'receive_coil: the declared weight must be greater than zero, got %', p_declared_kg
      using errcode = '22023';
  end if;

  select id into v_receipt from public.coil_receipt
  where plant_id = v_worker.plant_id and heat_no = p_heat_no;
  if v_receipt is not null then
    return v_receipt;
  end if;

  insert into public.coil_receipt
    (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
     declared_kg, actual_kg, rust_condition, vehicle_no, received_at, received_by)
  values
    (v_worker.plant_id, p_supplier_id, p_grade_id, p_heat_no, p_thickness_mm, p_width_mm,
     p_declared_kg, p_actual_kg, p_rust, p_vehicle_no, now(), v_worker.id)
  returning id into v_receipt;

  select id into v_machine from public.machine
  where plant_id = v_worker.plant_id and process_type = 'hr_cutter' and is_active
  order by code limit 1;

  -- No lot_code column. The trigger mints it, exactly as it does for every lot
  -- fn.split_lot creates on the floor.
  insert into public.lot
    (plant_id, lot_type, weight_kg, width_mm, thickness_mm, length_m,
     status, coil_receipt_id, current_machine_id, location)
  values
    (v_worker.plant_id, 'coil',
     -- WEIGHED, never declared.
     p_actual_kg, p_width_mm, p_thickness_mm,
     -- THE LENGTH. Derived here rather than by a branch that cannot run.
     -- NULL when a dimension is missing: not computable is not zero.
     case
       when p_thickness_mm is null or p_width_mm is null then null
       else round(calc.coil_length(p_actual_kg, p_thickness_mm, p_width_mm), 3)
     end,
     'available', v_receipt, v_machine, 'plant');

  return v_receipt;
end;
$$;

comment on function public.receive_coil(uuid, uuid, uuid, text, numeric, numeric,
  numeric, numeric, public.rust_condition, text) is
$doc$Records a goods-received coil and mints its opening lot.

THE LOT IS BUILT FROM THE WEIGHED FIGURE, never the declared one. Every yield for
that coil's life is measured against what actually arrived.

length_m is derived HERE, via calc.coil_length, because receipt is where weight,
thickness and width are all known and final. fn.derive_outputs has a 'receipt'
branch that does the same thing and has never executed: it runs from the job_card
status trigger, and a receipt has no job card — correctly, since there is no
input lot to balance against. That branch is unreachable, not wrong, and is left
in place so the case statement stays total.

A missing thickness or width yields a NULL length rather than a zero -- not
computable is a different fact from no length. Note that today that guard cannot
fire from this function: the parameters default to NULL but coil_receipt.thickness_mm
and width_mm are NOT NULL, so omitting them raises 23502 instead. See the header.

Idempotent on (plant_id, heat_no).$doc$;

-- Backfill. Every coil received before this migration has a NULL length that is
-- computable from figures already on the row, and leaving them null would make
-- "we never knew" and "this predates the fix" look identical on the same screen.
--
-- Only rows where BOTH dimensions are present, and only where length is still
-- null: this must not overwrite a length any other path has established.
update public.lot l
set length_m = round(calc.coil_length(l.weight_kg, l.thickness_mm, l.width_mm), 3)
where l.length_m is null
  and l.thickness_mm is not null
  and l.width_mm is not null
  and l.weight_kg is not null
  and l.thickness_mm > 0
  and l.width_mm > 0;
