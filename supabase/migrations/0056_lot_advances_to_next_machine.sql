-- 0056_lot_advances_to_next_machine.sql  --  steel moves down the line
--
-- ---------------------------------------------------------------------------
-- REPORTED: a coil disappears after the stage that produced it
-- ---------------------------------------------------------------------------
--
-- A clerk received 'batch-001', took it through the HR cutter, and it was then
-- at neither pickling nor the HR cutter. Not lost -- the child lot existed, with
-- the right weight and the right name:
--
--   COIL-2026-0229  batch-001  consumed   HRC-01
--   STRIP-0229-01   batch-001  available  HRC-01   <- the child
--
-- Two independent faults, both in fn.split_lot, and both of which made that row
-- invisible in a different picker.
--
-- ---------------------------------------------------------------------------
-- 1. THE CHILD NEVER LEFT THE MACHINE THAT MADE IT
-- ---------------------------------------------------------------------------
--
-- split_lot stamped every child with `v_card.machine_id` -- "the machine that
-- just made it" -- and nothing ever moved it on. So a coil cut at the HR cutter
-- stayed standing at the HR cutter forever, and pickling's picker, which asks
-- for lots at the PICKLING machine, correctly showed nothing.
--
-- This is old, and it was invisible until recently for a precise reason: the
-- picker used to filter on lot_type alone, so every coil in the plant appeared
-- at every coil stage regardless of where it stood. Adding the stage filter --
-- which is what stopped steel skipping three machines -- turned a latent bug
-- into a visible one. The filter is right; this was always wrong.
--
-- fn.move_lot exists for the deliberate case (a supervisor relocating steel).
-- What was missing is the ROUTINE case: finishing a stage advances the material
-- to the next one, which is what physically happens when the coil comes off the
-- machine and goes to the next bay.
--
-- The next machine is resolved from the process ORDER, not a hardcoded chain:
-- process_type is declared in route order, so the successor is the next enum
-- label with an active machine. A plant that adds a stage gets the new route
-- without this function changing.
--
-- If there is no next machine -- the pipe mill, the end of the line -- the lot
-- stays where it is. A finished bundle standing at the mill is correct; it
-- leaves via inventory, not via another process.
--
-- ---------------------------------------------------------------------------
-- 2. THE HR CUTTER WAS PRODUCING STRIPS
-- ---------------------------------------------------------------------------
--
-- The type table said:
--
--   when 'hr_cutter' then 'strip'
--
-- The HR cutter does not make strips. SD-01 §2: it narrows the coil -- "Width
-- comes down; trim comes off" -- and what comes off the machine is still a
-- coil. SLITTING is the stage that turns one coil into many strips, and it is
-- already listed separately on the next line.
--
-- The job-card config has said `outputLotType: 'coil'` for the HR cutter since
-- it was written, so the client and the database have simply disagreed. The
-- database won, because it is what mints the row.
--
-- Consequence, and the second half of the disappearance: pickling asks for
-- COILS. A child typed 'strip' would not have shown there even if it had been
-- standing at the right machine -- and it did not show at the HR cutter either,
-- because that stage also asks for coils. Two filters, both correct, and a row
-- that satisfied neither.
--
-- Existing rows are corrected below.

create or replace function fn.next_machine_after(p_process process_type, p_plant_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select m.id
  from public.machine m
  where m.plant_id = p_plant_id
    and m.is_active
    -- Enum ordering IS route order: receipt, hr_cutter, pickling, rolling,
    -- slitting, pipe_mill. Comparing the labels' positions is what makes this
    -- a lookup rather than a hardcoded chain of six cases.
    and array_position(enum_range(null::process_type), m.process_type)
      > array_position(enum_range(null::process_type), p_process)
  order by array_position(enum_range(null::process_type), m.process_type), m.code
  limit 1;
$$;

comment on function fn.next_machine_after(process_type, uuid) is
$doc$The machine a lot goes to when this process finishes.

Resolved from the process_type enum's declaration order, which is the route
order, so adding a stage to the enum extends the route without changing this.

NULL at the end of the line. A bundle finished at the pipe mill stays there and
leaves via inventory, not via another process.$doc$;

-- ===========================================================================
-- fn.split_lot, from the 0055 text, with both faults corrected
-- ===========================================================================

create or replace function fn.split_lot(
  p_parent_lot_id uuid,
  p_splits        jsonb,
  p_job_card_id   uuid
)
returns uuid[]
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_parent    public.lot%rowtype;
  v_card      public.job_card%rowtype;
  v_split     jsonb;
  v_child_id  uuid;
  v_children  uuid[] := '{}';
  v_type      lot_type;
  v_weight    numeric(12,3);
  v_children_kg numeric(12,3) := 0;
  v_scrap_kg  numeric(12,3);
  v_epsilon   numeric;
  v_imbalance numeric(12,3);
begin
  if p_splits is null
     or jsonb_typeof(p_splits) <> 'array'
     or jsonb_array_length(p_splits) = 0 then
    raise exception 'fn.split_lot: p_splits must be a non-empty JSON array of child lots'
      using errcode = '22023',
            hint = 'Each element: {"weight_kg": 1200.5, "width_mm": 400, "lot_type": "strip"}.';
  end if;

  -- FOR UPDATE, not a plain read. Two operators splitting the same coil at the
  -- same moment is the race that would otherwise create two sets of children
  -- from one parent and double the steel in the system. The loser blocks here,
  -- then finds the lot consumed and is refused below.
  select * into v_parent
  from public.lot
  where id = p_parent_lot_id
  for update;

  if not found then
    raise exception 'fn.split_lot: lot % not found', p_parent_lot_id
      using errcode = 'P0002';
  end if;

  -- SYSTEM_DESIGN §4: "consumed is terminal for inputs -- a consumed lot can
  -- never be an input again."
  if v_parent.status = 'consumed' then
    raise exception 'fn.split_lot: lot % is already consumed and cannot be split again',
      v_parent.lot_code
      using
        errcode = '23514',
        hint    = 'Consumed is terminal. If the split was wrong, correct it on the job card that made it -- the children are still there.';
  end if;

  if v_parent.status <> 'available' then
    raise exception 'fn.split_lot: lot % is % -- only an available lot can be split',
      v_parent.lot_code, v_parent.status
      using errcode = '23514';
  end if;

  select * into v_card from public.job_card where id = p_job_card_id;
  if not found then
    raise exception 'fn.split_lot: job card % not found', p_job_card_id
      using errcode = 'P0002';
  end if;

  if v_card.plant_id <> v_parent.plant_id then
    raise exception 'fn.split_lot: job card % is in a different plant from lot %',
      p_job_card_id, v_parent.lot_code
      using errcode = '23514';
  end if;

  if v_card.status = 'approved' then
    raise exception 'fn.split_lot: job card % is approved and immutable',
      p_job_card_id
      using errcode = '23514',
            hint = 'Use fn.reopen_job_card(id, reason) first.';
  end if;

  -- The card consumed this lot. Idempotent, so calling split_lot after the
  -- operator has already recorded the input is not an error.
  insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
  values (v_parent.plant_id, p_job_card_id, p_parent_lot_id, v_parent.weight_kg)
  on conflict (job_card_id, lot_id) do nothing;

  for v_split in select * from jsonb_array_elements(p_splits)
  loop
    -- What comes out is decided by the OPERATION, not by what went in.
    -- SYSTEM_DESIGN §2: pickling and rolling change mass and thickness but not
    -- form, so a coil stays a coil; the two width operations produce strip; the
    -- mill produces bundles. Guessing from the parent's type instead would make
    -- slitting a strip into narrower strips produce bundles, which is what the
    -- first draft of this function did.
    --
    -- An explicit lot_type in the split always wins -- the caller knows the
    -- physical outcome better than a lookup table does.
    v_type := coalesce(
      nullif(v_split ->> 'lot_type', ''),
      case v_card.process_type
        when 'receipt'   then 'coil'
        when 'pickling'  then v_parent.lot_type::text
        when 'rolling'   then v_parent.lot_type::text
        -- The HR cutter NARROWS a coil (SD-01 section 2). What comes off it is
        -- still a coil, which is what hr-cutter.ts has always declared.
        -- Slitting is the stage that makes strips: the next line down.
        when 'hr_cutter' then v_parent.lot_type::text
        when 'slitting'  then 'strip'
        when 'pipe_mill' then 'bundle'
      end
    )::lot_type;

    v_weight := round((v_split ->> 'weight_kg')::numeric, 3);
    if v_weight is null then
      raise exception 'fn.split_lot: every split needs a weight_kg; got %', v_split
        using errcode = '22023';
    end if;

    insert into public.lot (
      plant_id, lot_type, parent_lot_id, sku_id, nickname,
      weight_kg, width_mm, thickness_mm, length_m, piece_count,
      current_machine_id, location, status
    )
    values (
      v_parent.plant_id,
      v_type,
      p_parent_lot_id,
      nullif(v_split ->> 'sku_id', '')::uuid,
      -- THE NAME THE FLOOR USES, inherited from the parent so it survives every
      -- split. A strip cut from 'Blue truck Monday' is still that coil.
      v_parent.nickname,
      v_weight,
      -- WIDTH: from the split spec if the operation changed it, otherwise
      -- inherited from THE PARENT LOT. Never from the parent's coil_receipt --
      -- see the width rule at the bottom of this file. A bundle has no width.
      coalesce(
        (v_split ->> 'width_mm')::numeric,
        case when v_type = 'bundle' then null else v_parent.width_mm end
      ),
      coalesce((v_split ->> 'thickness_mm')::numeric, v_parent.thickness_mm),
      (v_split ->> 'length_m')::numeric,
      (v_split ->> 'piece_count')::integer,
      -- WHERE IT IS STANDING NOW, which is the NEXT machine -- not the one
      -- that just made it. Finishing a stage moves the material on; that is
      -- what physically happens when the coil comes off and goes to the next
      -- bay. Stamping the producing machine left every child standing where
      -- it was made, so the following picker correctly showed nothing.
      -- NULL at the end of the line keeps a finished bundle where it is.
      coalesce(fn.next_machine_after(v_card.process_type, v_parent.plant_id),
               v_card.machine_id),
      nullif(v_split ->> 'location', ''),
      'available'
    )
    returning id into v_child_id;

    insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
    values (v_parent.plant_id, p_job_card_id, v_child_id, v_weight);

    v_children    := v_children || v_child_id;
    v_children_kg := v_children_kg + v_weight;
  end loop;

  -- -------------------------------------------------------------------------
  -- The balance, at the lot level
  -- -------------------------------------------------------------------------
  --
  -- parent = Σ children + Σ scrap, within the process epsilon. This is the same
  -- equation fn.assert_balance enforces on the whole card at approval, applied
  -- here to the one transformation, so an impossible split is refused at the
  -- moment it is attempted rather than at the end of the shift.
  --
  -- Weights supplied here are provisional for hr_cutter and slitting:
  -- fn.derive_outputs recomputes them from the width ratio when the card moves
  -- to approval. This check is what stops a split that could not have happened
  -- from being recorded at all.
  select coalesce(sum(se.weight_kg), 0) into v_scrap_kg
  from public.scrap_entry se
  where se.job_card_id = p_job_card_id;

  v_epsilon   := fn.balance_epsilon(v_card.process_type);
  v_imbalance := round(v_parent.weight_kg - (v_children_kg + v_scrap_kg), 3);

  if abs(v_imbalance) > v_epsilon then
    raise exception
      'fn.split_lot: lot % does not split. parent % kg = children % kg + scrap % kg (= % kg). Imbalance % kg, epsilon % kg',
      v_parent.lot_code, v_parent.weight_kg, v_children_kg, v_scrap_kg,
      v_children_kg + v_scrap_kg, v_imbalance, v_epsilon
      using
        errcode = '23514',
        hint    = 'Steel does not appear or vanish in a split. Record the difference as scrap on this card, or reweigh.';
  end if;

  update public.lot set status = 'consumed' where id = p_parent_lot_id;

  return v_children;
end;
$$;

-- ===========================================================================
-- Correcting the rows the two faults already produced
-- ===========================================================================
--
-- Only lots that fn.split_lot minted (they have a parent) and only where the
-- producing card is known, so nothing seeded or hand-placed is touched.

-- 1. HR cutter output is a coil, not a strip. Scoped to children of an
--    hr_cutter card so a genuine strip from slitting is never re-typed.
update public.lot l
set lot_type = 'coil'
from public.job_output jo
join public.job_card jc on jc.id = jo.job_card_id
where jo.lot_id = l.id
  and jc.process_type = 'hr_cutter'
  and l.lot_type = 'strip';

-- 2. Move anything still standing at the machine that made it. Only
--    'available' lots: a consumed one has already been through its next stage
--    and moving it now would rewrite history rather than correct it.
update public.lot l
set current_machine_id = fn.next_machine_after(jc.process_type, l.plant_id)
from public.job_output jo
join public.job_card jc on jc.id = jo.job_card_id
where jo.lot_id = l.id
  and l.status = 'available'
  and l.current_machine_id = jc.machine_id
  and fn.next_machine_after(jc.process_type, l.plant_id) is not null;
