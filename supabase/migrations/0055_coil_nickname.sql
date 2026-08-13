-- 0055_coil_nickname.sql  --  a name the floor can actually say
--
-- ---------------------------------------------------------------------------
-- WHY A LOT CODE IS NOT ENOUGH
-- ---------------------------------------------------------------------------
--
-- The picker shows COIL-2026-0027 and COIL-2026-0227 one above the other. They
-- differ by a single digit in the middle of eleven characters, on a scratched
-- screen, to a man in gloves who is about to type a weight against one of them.
-- Picking the wrong one is not a typo -- it attributes a whole stage's
-- production to the wrong steel, and every figure downstream inherits it.
--
-- Lot codes are for the SYSTEM: unique, sortable, minted under a lock, traceable
-- to the sibling index. They were never meant to be how a person tells two coils
-- apart, and asking them to is how the wrong coil gets picked.
--
-- So: an optional name, typed once at the gate. 'Blue truck Monday'. 'Agha big
-- one'. Whatever the yard already calls it -- the point is that the floor names
-- it, not that the name is structured.
--
-- ---------------------------------------------------------------------------
-- IT LIVES ON THE LOT, NOT JUST THE RECEIPT
-- ---------------------------------------------------------------------------
--
-- The obvious place is coil_receipt, and that is where it is entered. But
-- fn.split_lot does NOT copy coil_receipt_id onto children -- deliberately, so
-- nothing downstream can read the GRN's width instead of the lot's -- which
-- means a strip three stages later has no route back to the receipt without
-- walking its ancestry on every row of a picker.
--
-- So the name is denormalised onto lot and INHERITED at every split. A strip cut
-- from 'Blue truck Monday' is still 'Blue truck Monday', all the way to the
-- bundle. That is the whole requirement: one name, the entire journey.
--
-- Nullable, and never generated. A coil that nobody named shows its code, which
-- is what it does today. An auto-generated name would be a second identifier
-- with none of the memorability that justifies the first.

alter table public.coil_receipt add column if not exists nickname text;
alter table public.lot          add column if not exists nickname text;

comment on column public.coil_receipt.nickname is
  'Optional human name for this coil, typed at the gate. For recognition, never identity -- the lot code is identity.';

comment on column public.lot.nickname is
  'The coil human name, inherited from the parent at every split. Denormalised from coil_receipt because fn.split_lot does not copy coil_receipt_id to children, so a strip has no cheap route back to the receipt. NOT an identifier: two coils may share a name, lot_code is what is unique.';

-- Blank is not a name. '' and NULL would both mean 'unnamed' and every reader
-- would have to check for two things.
alter table public.coil_receipt drop constraint if exists coil_receipt_nickname_not_blank;
alter table public.coil_receipt add constraint coil_receipt_nickname_not_blank
  check (nickname is null or length(btrim(nickname)) > 0);
alter table public.lot drop constraint if exists lot_nickname_not_blank;
alter table public.lot add constraint lot_nickname_not_blank
  check (nickname is null or length(btrim(nickname)) > 0);

-- The picker reads this view, so the name has to reach it. Appended LAST:
-- create or replace view can add columns at the end and nowhere else.
create or replace view public.v_lot_current
with (security_invoker = true)
as
select
  l.id as lot_id, l.plant_id, l.lot_code, l.lot_type, l.status, l.weight_kg,
  l.width_mm, l.thickness_mm, l.length_m, l.piece_count, l.sku_id,
  l.parent_lot_id, l.location,
  m.id as machine_id, m.code as machine_code,
  m.name_en as machine_name_en, m.name_ur as machine_name_ur,
  m.process_type as stage,
  l.created_at, l.updated_at,
  l.nickname
from public.lot l
left join public.machine m on m.id = l.current_machine_id
where l.status = 'available';

grant select on public.v_lot_current to authenticated, service_role;

-- ===========================================================================
-- fn.split_lot, from the 0023 text, with the name inherited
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
        when 'hr_cutter' then 'strip'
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
      -- DP-01 M08 Part B: every lot this function creates is stamped with where
      -- it is standing, which is the machine that just made it.
      v_card.machine_id,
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
-- receive_coil, from the 0054 text, taking the name at the gate
-- ===========================================================================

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
  p_vehicle_no    text default null,
  -- The name the floor will use. Optional: a coil with no name is still a coil.
  p_nickname      text default null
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
     declared_kg, actual_kg, rust_condition, vehicle_no, received_at, received_by,
     nickname)
  values
    (v_worker.plant_id, p_supplier_id, p_grade_id, p_heat_no, p_thickness_mm, p_width_mm,
     p_declared_kg, p_actual_kg, p_rust, p_vehicle_no, now(), v_worker.id,
     nullif(btrim(p_nickname), ''))
  returning id into v_receipt;

  select id into v_machine from public.machine
  where plant_id = v_worker.plant_id and process_type = 'hr_cutter' and is_active
  order by code limit 1;

  -- No lot_code column. The trigger mints it, exactly as it does for every lot
  -- fn.split_lot creates on the floor.
  insert into public.lot
    (plant_id, lot_type, weight_kg, width_mm, thickness_mm, length_m,
     status, coil_receipt_id, current_machine_id, location, nickname)
  values
    (v_worker.plant_id, 'coil',
     -- WEIGHED, never declared.
     p_actual_kg, p_width_mm, p_thickness_mm,
     -- THE LENGTH. Derived here rather than by a branch that cannot run.
     -- NULL when a dimension is missing: not computable is not zero.
     case
       when p_thickness_mm is null or p_width_mm is null then null
       else round(calc.coil_length(p_actual_kg, p_thickness_mm, p_width_mm,
                            fn.steel_density()), 3)
     end,
     'available', v_receipt, v_machine, 'plant',
     -- Carried onto the lot as well as the receipt, so every stage can show it
     -- without walking back to the GRN -- and so fn.split_lot can pass it down.
     nullif(btrim(p_nickname), ''));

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



-- The 0051 definitions, verbatim.
create or replace view public.v_stock_on_hand
with (security_invoker = true)
as
select
  l.id                as bundle_lot_id,
  l.plant_id,
  l.lot_code,
  l.status,

  -- WHAT IT IS.
  s.id                as sku_id,
  s.code              as sku_code,
  s.shape,
  s.size_label_mm,
  s.size_label_inch,
  s.gauge_code,
  s.wall_mm,

  -- HOW MUCH. Piece count and weight come from the LOT, not from
  -- production_output: production_output records what the mill made, the lot
  -- records what is standing there now. They are equal today and would diverge
  -- the moment a bundle is split or part-dispatched, and this view is the one
  -- that has to say "now".
  l.piece_count,
  l.weight_kg,
  round(
    coalesce(l.piece_count, 0) * coalesce(s.cut_length_m, fn.standard_pipe_length_m()),
    3
  )::numeric(14,3) as total_length_m,
  coalesce(s.cut_length_m, fn.standard_pipe_length_m()) as cut_length_m,

  -- WHEN. The shift's business day, not a timestamp -- a night shift crossing
  -- midnight keeps one shift_date so stock produced on it does not split across
  -- two days.
  jc.shift_date       as produced_on,
  po.job_card_id,

  -- WHERE.
  l.location,
  m.code              as machine_code,

  -- WHICH COIL. The whole point of the module.
  root.lot_id         as coil_lot_id,
  root.lot_code       as coil_lot_code,
  root.heat_no,
  root.coil_receipt_id

from public.lot l
join public.production_output po on po.bundle_lot_id = l.id
join public.pipe_sku s           on s.id = po.sku_id
join public.job_card jc          on jc.id = po.job_card_id
left join public.machine m       on m.id = l.current_machine_id
left join lateral (
  select a.lot_id, a.lot_code, a.heat_no, a.coil_receipt_id
  from fn.lot_ancestry(l.id) a
  where a.coil_receipt_id is not null
  order by a.depth desc
  limit 1
) root on true
-- ON HAND MEANS AVAILABLE. A consumed or scrapped bundle is history; it belongs
-- in the movement view below, not in the count of what the plant is holding.
where l.status = 'available';

comment on view public.v_stock_on_hand is
$doc$Item 7 -- every bundle of finished pipe currently on hand, one row each.

Reads the bundle `lot` and the `production_output` row the pipe mill already
writes. There is no inventory table: a third copy of "this bundle exists" would
be a third thing to keep in step.

Piece count and weight are the LOT's, because this view answers "what is
standing there now"; production_output answers "what the mill made", and the two
diverge as soon as a bundle is split.

total_length_m is pieces x the SKU's FROZEN cut_length_m, falling back to
fn.standard_pipe_length_m(). Never a literal: those pipes were made at the length
frozen on their SKU, and restating them against today's standard would rewrite
history.

coil_lot_code and heat_no come from fn.lot_ancestry -- the same walker the
genealogy tree and item 8 use. Every entry traces to its coil.$doc$;

grant select on public.v_stock_on_hand to authenticated, service_role;

create or replace view public.v_stock_by_sku
with (security_invoker = true)
as
select
  v.plant_id,
  v.sku_id,
  v.sku_code,
  v.shape,
  v.size_label_mm,
  v.size_label_inch,
  v.gauge_code,
  v.wall_mm,
  count(*)                                       as bundles,
  sum(coalesce(v.piece_count, 0))                as pieces,
  sum(v.weight_kg)::numeric(14,3)                as weight_kg,
  sum(v.total_length_m)::numeric(14,3)           as total_length_m,
  -- How many distinct coils this product on hand came off. A supervisor
  -- chasing a complaint starts here.
  count(distinct v.coil_lot_id)                  as source_coils,
  min(v.produced_on)                             as oldest_produced_on,
  max(v.produced_on)                             as newest_produced_on
from public.v_stock_on_hand v
group by
  v.plant_id, v.sku_id, v.sku_code, v.shape,
  v.size_label_mm, v.size_label_inch, v.gauge_code, v.wall_mm;

comment on view public.v_stock_by_sku is
$doc$Item 7 -- current stock by SKU. What is on hand right now, per product.

Built on v_stock_on_hand rather than re-joining the tables, so the total and the
bundles it is made of cannot disagree.

A SKU with no bundles on hand does not appear. That is deliberate: this view
reports stock, and the catalogue is what lists products. A screen wanting "every
SKU, zero included" should left-join the catalogue to this and render the
missing side as zero itself -- with a query that succeeded.$doc$;

grant select on public.v_stock_by_sku to authenticated, service_role;
