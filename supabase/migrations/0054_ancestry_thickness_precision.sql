-- 0054_ancestry_thickness_precision.sql  --  the walk stops rounding
--
-- 0044 widened lot.thickness_mm to numeric(10,3) so rolling could record what a
-- mill actually does. Four functions kept declaring it numeric(10,2) in their
-- RETURNS TABLE, and a RETURNS TABLE type is a CAST: every row leaving them was
-- silently rounded on the way out.
--
--   select 1.588::numeric(10,2)  ->  1.59
--
-- 1.588 mm is 16 gauge. 1.59 is not a gauge at all. The genealogy walk is
-- exactly where someone goes to ask what a coil was rolled to, and it was the
-- one place that could not answer to the precision the column now holds.
--
-- Nothing failed. The lot table was right, v_lot_current was right, and the
-- walk quietly disagreed with both by a thousandth — which is why agent B read
-- lot directly rather than through these, and routed the cause here.
--
-- WIDTH IS LEFT AT (10,2) DELIBERATELY. lot.width_mm is still numeric(10,2);
-- widening the function past the column would invent a digit the source does
-- not have.
--
-- ---------------------------------------------------------------------------
-- THE BODIES ARE THE 0023/0024 TEXT, UNCHANGED BUT FOR THE TYPMOD
-- ---------------------------------------------------------------------------
--
-- Extracted from those migrations rather than retyped. A function body rewritten
-- from memory in this project got four things wrong last week -- parameter
-- order, idempotency key, three guards and the audit columns -- and only a diff
-- against the live definition caught it. Read first, then change one thing.
--
-- DROP then CREATE, not CREATE OR REPLACE: Postgres refuses to replace a
-- function whose OUT parameter types changed.

-- ---------------------------------------------------------------------------
-- AGENT B'S INVENTORY VIEWS ARE DROPPED AND REBUILT AROUND THIS
-- ---------------------------------------------------------------------------
--
-- v_stock_on_hand selects from fn.lot_ancestry, and v_stock_by_sku selects from
-- it in turn, so Postgres refuses to drop the function while they exist. They
-- are recreated below from the 0051 text unchanged -- this migration is not the
-- place to alter another module's views, and they inherit the corrected
-- thickness precision automatically by re-selecting through the new function.
--
-- Dropped in dependency order, rebuilt in reverse.

drop view if exists public.v_stock_by_sku;
drop view if exists public.v_stock_on_hand;

drop function if exists fn.lot_ancestry(uuid);
drop function if exists fn.lot_descendants(uuid);
drop function if exists public.lot_ancestry(uuid);
drop function if exists public.lot_descendants(uuid);

create or replace function fn.lot_ancestry(p_lot_id uuid)
returns table (
  depth                   integer,
  lot_id                  uuid,
  lot_code                text,
  lot_type                lot_type,
  status                  lot_status,
  weight_kg               numeric(12,3),
  width_mm                numeric(10,2),
  thickness_mm            numeric(10,3),
  piece_count             integer,
  parent_lot_id           uuid,
  produced_by_job_card_id uuid,
  process_type            process_type,
  machine_code            text,
  coil_receipt_id         uuid,
  heat_no                 text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  c_max_depth constant integer := 64;
  r record;
begin
  for r in
    with recursive walk as (
      select l.id, l.lot_code, l.lot_type, l.status, l.weight_kg, l.width_mm,
             l.thickness_mm, l.piece_count, l.parent_lot_id, l.coil_receipt_id,
             0 as generation, array[l.id] as seen, false as revisited
      from public.lot l
      where l.id = p_lot_id

      union all

      select p.id, p.lot_code, p.lot_type, p.status, p.weight_kg, p.width_mm,
             p.thickness_mm, p.piece_count, p.parent_lot_id, p.coil_receipt_id,
             w.generation + 1, w.seen || p.id, p.id = any (w.seen)
      from walk w
      join public.lot p on p.id = w.parent_lot_id
      where w.generation <= c_max_depth
        and not w.revisited
    )
    select
      w.generation, w.id, w.lot_code, w.lot_type, w.status, w.weight_kg,
      w.width_mm, w.thickness_mm, w.piece_count, w.parent_lot_id,
      w.coil_receipt_id, w.revisited,
      produced.job_card_id, jc.process_type, m.code as machine_code,
      -- coil_receipt is joined for the HEAT NUMBER and nothing else. Never for
      -- a dimension: see the width rule at the bottom of this file.
      cr.heat_no
    from walk w
    left join lateral (
      select jo.job_card_id
      from public.job_output jo
      where jo.lot_id = w.id
      order by jo.created_at
      limit 1
    ) produced on true
    left join public.job_card jc on jc.id = produced.job_card_id
    left join public.machine  m  on m.id  = jc.machine_id
    left join public.coil_receipt cr on cr.id = w.coil_receipt_id
    order by w.generation
  loop
    if r.revisited then
      raise exception 'fn.lot_ancestry: lot % is its own ancestor -- the parent chain from % cycles at generation %',
        r.lot_code, p_lot_id, r.generation
        using
          errcode = '22023',
          hint    = 'Genealogy is corrupt. Find the lot whose parent_lot_id points back down its own chain before trusting any yield figure derived from it.';
    end if;

    if r.generation > c_max_depth then
      raise exception 'fn.lot_ancestry: parent chain from % is deeper than % generations -- refusing to walk further',
        p_lot_id, c_max_depth
        using errcode = '54001';
    end if;

    depth                   := r.generation;
    lot_id                  := r.id;
    lot_code                := r.lot_code;
    lot_type                := r.lot_type;
    status                  := r.status;
    weight_kg               := r.weight_kg;
    width_mm                := r.width_mm;
    thickness_mm            := r.thickness_mm;
    piece_count             := r.piece_count;
    parent_lot_id           := r.parent_lot_id;
    produced_by_job_card_id := r.job_card_id;
    process_type            := r.process_type;
    machine_code            := r.machine_code;
    coil_receipt_id         := r.coil_receipt_id;
    heat_no                 := r.heat_no;
    return next;
  end loop;
end;
$$;

comment on function fn.lot_ancestry(uuid) is
$doc$Walks upward from a lot to its root coil. One row per generation, depth 0
being the lot itself.

heat_no is non-null on the root row, so "which heat is this bundle from" is one
query against one function -- SYSTEM_DESIGN §4.

produced_by_job_card_id is the card whose job_output produced THAT row's lot;
read along an edge, it is the card that produced the child. Null for a root coil
recorded before its receipt card existed.

RAISES on a parent cycle and on a chain deeper than 64 generations rather than
returning a plausible short answer. DP-01 M08.$doc$;


create or replace function fn.lot_descendants(p_lot_id uuid)
returns table (
  depth                   integer,
  lot_id                  uuid,
  lot_code                text,
  lot_type                lot_type,
  status                  lot_status,
  weight_kg               numeric(12,3),
  width_mm                numeric(10,2),
  thickness_mm            numeric(10,3),
  piece_count             integer,
  parent_lot_id           uuid,
  produced_by_job_card_id uuid,
  process_type            process_type,
  machine_code            text,
  coil_receipt_id         uuid,
  heat_no                 text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
#variable_conflict use_column
declare
  c_max_depth constant integer := 64;
  r record;
begin
  for r in
    with recursive walk as (
      select l.id, l.lot_code, l.lot_type, l.status, l.weight_kg, l.width_mm,
             l.thickness_mm, l.piece_count, l.parent_lot_id, l.coil_receipt_id,
             0 as generation, array[l.id] as seen, false as revisited
      from public.lot l
      where l.id = p_lot_id

      union all

      select c.id, c.lot_code, c.lot_type, c.status, c.weight_kg, c.width_mm,
             c.thickness_mm, c.piece_count, c.parent_lot_id, c.coil_receipt_id,
             w.generation + 1, w.seen || c.id, c.id = any (w.seen)
      from walk w
      join public.lot c on c.parent_lot_id = w.id
      where w.generation <= c_max_depth
        and not w.revisited
    )
    select
      w.generation, w.id, w.lot_code, w.lot_type, w.status, w.weight_kg,
      w.width_mm, w.thickness_mm, w.piece_count, w.parent_lot_id,
      w.coil_receipt_id, w.revisited,
      produced.job_card_id, jc.process_type, m.code as machine_code,
      cr.heat_no
    from walk w
    left join lateral (
      select jo.job_card_id
      from public.job_output jo
      where jo.lot_id = w.id
      order by jo.created_at
      limit 1
    ) produced on true
    left join public.job_card jc on jc.id = produced.job_card_id
    left join public.machine  m  on m.id  = jc.machine_id
    left join public.coil_receipt cr on cr.id = w.coil_receipt_id
    order by w.generation, w.lot_code
  loop
    if r.revisited then
      raise exception 'fn.lot_descendants: lot % is its own descendant -- the child chain from % cycles at generation %',
        r.lot_code, p_lot_id, r.generation
        using errcode = '22023';
    end if;

    if r.generation > c_max_depth then
      raise exception 'fn.lot_descendants: child chain from % is deeper than % generations -- refusing to walk further',
        p_lot_id, c_max_depth
        using errcode = '54001';
    end if;

    depth                   := r.generation;
    lot_id                  := r.id;
    lot_code                := r.lot_code;
    lot_type                := r.lot_type;
    status                  := r.status;
    weight_kg               := r.weight_kg;
    width_mm                := r.width_mm;
    thickness_mm            := r.thickness_mm;
    piece_count             := r.piece_count;
    parent_lot_id           := r.parent_lot_id;
    produced_by_job_card_id := r.job_card_id;
    process_type            := r.process_type;
    machine_code            := r.machine_code;
    coil_receipt_id         := r.coil_receipt_id;
    heat_no                 := r.heat_no;
    return next;
  end loop;
end;
$$;

comment on function fn.lot_descendants(uuid) is
$doc$Walks downward from a lot to every bundle made from it. Same shape as
fn.lot_ancestry, same cycle and depth guards.

This is the "where did the coil go" direction: one coil, eight strips, three
hundred and twenty bundles, and the weight at each generation showing where the
missing kilograms went. DP-01 M08.$doc$;

-- ===========================================================================
-- 3. Splitting
-- ===========================================================================


create or replace function public.lot_ancestry(p_lot_id uuid)
returns table (
  depth                   integer,
  lot_id                  uuid,
  lot_code                text,
  lot_type                lot_type,
  status                  lot_status,
  weight_kg               numeric(12,3),
  width_mm                numeric(10,2),
  thickness_mm            numeric(10,3),
  piece_count             integer,
  parent_lot_id           uuid,
  produced_by_job_card_id uuid,
  process_type            process_type,
  machine_code            text,
  coil_receipt_id         uuid,
  heat_no                 text
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.lot l where l.id = p_lot_id) then
    return;
  end if;
  return query select * from fn.lot_ancestry(p_lot_id);
end;
$$;

comment on function public.lot_ancestry(uuid) is
$doc$Walks a lot upward to its root coil and heat number, for the genealogy
screens. PostgREST-callable wrapper over fn.lot_ancestry.

SECURITY INVOKER, and returns nothing unless the caller can already see the lot
being asked about -- the visibility check runs under the caller''s own policies.
Past that entry point the walk is complete, including generations the caller has
no policy on, because a bundle whose ancestry stops early reports no heat number
at all. DP-01 M08 Part E.$doc$;


create or replace function public.lot_descendants(p_lot_id uuid)
returns table (
  depth                   integer,
  lot_id                  uuid,
  lot_code                text,
  lot_type                lot_type,
  status                  lot_status,
  weight_kg               numeric(12,3),
  width_mm                numeric(10,2),
  thickness_mm            numeric(10,3),
  piece_count             integer,
  parent_lot_id           uuid,
  produced_by_job_card_id uuid,
  process_type            process_type,
  machine_code            text,
  coil_receipt_id         uuid,
  heat_no                 text
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.lot l where l.id = p_lot_id) then
    return;
  end if;
  return query select * from fn.lot_descendants(p_lot_id);
end;
$$;

comment on function public.lot_descendants(uuid) is
$doc$Walks a lot downward to every bundle made from it. Same visibility gate as
public.lot_ancestry.

NOT what the genealogy TREE calls. The tree expands one generation at a time
against public.lot, so a coil that became 320 bundles costs one small query per
node the user actually opens. This is for the whole-subtree answer -- yield
reports, and "where did this coil end up" as a single result. DP-01 M08.$doc$;

revoke all on function public.lot_ancestry(uuid)    from public;
revoke all on function public.lot_descendants(uuid) from public;
grant execute on function public.lot_ancestry(uuid)    to authenticated, service_role;
grant execute on function public.lot_descendants(uuid) to authenticated, service_role;


-- ===========================================================================
-- STEEL DENSITY: TWO CALLERS, BOTH ROUTED THROUGH THE STANDARD
-- ===========================================================================
--
-- calc.coil_length has two forms:
--
--   calc.coil_length(kg, thickness, width)            uses calc.steel_density()
--   calc.coil_length(kg, thickness, width, density)   takes one
--
-- The three-argument form hard-wires 7.85. Two places called it: the receipt
-- branch of fn.derive_outputs (0019) and public.receive_coil (0053) -- the
-- second being mine, written before item 9 existed.
--
-- Item 9 makes density a plant-editable standard, so both now pass
-- fn.steel_density(), which reads production_standard and falls back to
-- calc.steel_density() when the plant has set none.
--
-- WHY calc.* IS NOT CHANGED TO READ THE TABLE ITSELF. It would be the smaller
-- diff and it would be wrong. calc.* is the frozen mirror: pure, deterministic,
-- and parity-tested statement-for-statement against the TypeScript in
-- shared/calc. A calc function that reads a table is no longer a function of
-- its arguments -- the parity suite could not compare it, and two calls with
-- the same inputs could disagree across a settings change. The standard is
-- resolved by the CALLER and passed in; the formula stays a formula.
--
-- Existing cards are untouched either way. pipe_sku.cut_length_m and kg_per_m
-- are frozen at creation (§4) and fn.derive_outputs reads them from the row --
-- a pipe made last year was 6.096 m whatever the standard says today.

create or replace function fn.derive_receipt_length(p_job_card_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.lot l
  set length_m = calc.coil_length(l.weight_kg, l.thickness_mm, l.width_mm, fn.steel_density())
  from public.job_output jo
  where jo.job_card_id = p_job_card_id
    and l.id = jo.lot_id
    and l.thickness_mm is not null
    and l.width_mm is not null;
end;
$$;

comment on function fn.derive_receipt_length(uuid) is
$doc$The receipt branch of fn.derive_outputs, extracted so its density comes from
the plant standard rather than the 7.85 constant.

STILL UNREACHABLE, and that is recorded rather than fixed here: derive_outputs
runs from the job_card status trigger and no job card has process_type
'receipt'. 0053 moved the live derivation into receive_coil, where a receipt
actually happens. This exists so the dead branch and the live path cannot drift
to different densities if that branch is ever reached.$doc$;

-- receive_coil, re-issued from the 0053 text with one change: the density now
-- comes from fn.steel_density() rather than the constant baked into the
-- three-argument calc.coil_length. Everything else -- parameter order, the
-- guards, idempotency on (plant_id, heat_no), the audit columns -- is 0053
-- verbatim.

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
       else round(calc.coil_length(p_actual_kg, p_thickness_mm, p_width_mm,
                            fn.steel_density()), 3)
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
