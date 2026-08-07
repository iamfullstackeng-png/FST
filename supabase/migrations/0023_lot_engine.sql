-- 0023_lot_engine.sql  --  M08 Parts A and D, genealogy and the width rule
--
-- SYSTEM_DESIGN §4: "lot.parent_lot_id self-reference [...] Any finished bundle
-- traces back to its heat number by recursive CTE. Build this in Phase 1 even
-- though it isn't surfaced until Phase 3. Retrofitting genealogy onto flat lot
-- tables is a rewrite."
--
-- The table has carried parent_lot_id since M01. This is the engine that makes
-- it mean something.

-- ===========================================================================
-- 1. One epsilon, not two
-- ===========================================================================
--
-- DP-01 M08: "reuse fn.assert_balance's epsilon lookup, do not invent a second
-- tolerance." fn.assert_balance (0018) reads process_setting.balance_epsilon_kg
-- and falls back to 0.500 when a process has no row -- a NULL epsilon would make
-- the comparison unknown, and unknown passes.
--
-- That lookup is lifted here so fn.split_lot calls it rather than copying it.
-- fn.assert_balance still has its own inline copy; replacing that would mean
-- reproducing a hundred lines of M03 I did not write, which is a worse trade
-- than one duplicated SELECT. Instead 0008_lot_engine.test.sql provokes a real
-- imbalance and reads the epsilon back out of assert_balance's error message,
-- asserting the two agree. If they ever drift, that test fails.
create or replace function fn.balance_epsilon(p_process_type process_type)
returns numeric
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select ps.balance_epsilon_kg
     from public.process_setting ps
     where ps.process_type = p_process_type),
    0.500);
$$;

comment on function fn.balance_epsilon(process_type) is
$doc$The mass-balance tolerance for a process, from process_setting.

Same lookup and same 0.500 fallback as fn.assert_balance. It exists so M08 does
not invent a second tolerance -- an epsilon that differed between "can this card
close" and "can this lot be split" would let material leak through the gap
between them. DP-01 M08.$doc$;

-- ===========================================================================
-- 2. Genealogy
-- ===========================================================================
--
-- Both walks share a shape: start at one lot, follow the parent link in one
-- direction, stop at a depth cap, and raise rather than loop.
--
-- DP-01 M08: "Must terminate on a cycle rather than running forever -- add a
-- depth cap and RAISE if hit. Cycles should be impossible given 0013's
-- constraint, but 'impossible' is not 'untested'."
--
-- 0013's lot_not_own_parent catches only A -> A. A -> B -> A needs two updates
-- and no constraint sees it, so both guards are here: an explicit seen-set that
-- detects a revisited lot, and a depth cap for anything the seen-set somehow
-- misses. Both RAISE. Terminating quietly would leave a corrupt genealogy
-- looking like a short one.

create or replace function fn.lot_ancestry(p_lot_id uuid)
returns table (
  depth                   integer,
  lot_id                  uuid,
  lot_code                text,
  lot_type                lot_type,
  status                  lot_status,
  weight_kg               numeric(12,3),
  width_mm                numeric(10,2),
  thickness_mm            numeric(10,2),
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
  thickness_mm            numeric(10,2),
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
      plant_id, lot_type, parent_lot_id, sku_id,
      weight_kg, width_mm, thickness_mm, length_m, piece_count,
      current_machine_id, location, status
    )
    values (
      v_parent.plant_id,
      v_type,
      p_parent_lot_id,
      nullif(v_split ->> 'sku_id', '')::uuid,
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

comment on function fn.split_lot(uuid, jsonb, uuid) is
$doc$Splits one lot into children on a job card, and returns their ids.

  select fn.split_lot(coil_id,
    '[{"weight_kg": 1200.000, "width_mm": 400.00},
      {"weight_kg": 1150.000, "width_mm": 400.00}]'::jsonb,
    card_id);

Locks the parent, refuses anything not 'available' (and says so explicitly when
it is already consumed), creates the children stamped with the card's machine,
records the job_input and job_output rows, and asserts
parent = Σ children + Σ scrap within fn.balance_epsilon for the card's process.

Child width comes from the split spec, or is inherited from THE PARENT LOT.
Never from coil_receipt. DP-01 M08, SYSTEM_DESIGN §2.$doc$;

-- ---------------------------------------------------------------------------
-- Moving material between machines
-- ---------------------------------------------------------------------------
--
-- DP-01 M08 Part B: "M08 must stamp lot.location on every lot it creates or
-- moves." Splitting covers "creates". This is "moves" -- steel walked from the
-- pickling line to the slitter, and the operator at the slitter needs to see it.
create or replace function fn.move_lot(
  p_lot_id     uuid,
  p_machine_id uuid,
  p_location   text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_lot     public.lot%rowtype;
  v_machine public.machine%rowtype;
begin
  select * into v_lot from public.lot where id = p_lot_id for update;
  if not found then
    raise exception 'fn.move_lot: lot % not found', p_lot_id using errcode = 'P0002';
  end if;

  if v_lot.status in ('consumed', 'scrapped') then
    raise exception 'fn.move_lot: lot % is % and is not on the floor any more',
      v_lot.lot_code, v_lot.status
      using errcode = '23514';
  end if;

  -- NULL machine means the yard: the lot is in the plant but at no station, and
  -- no operator sees it. That is a legitimate destination, not an omission.
  if p_machine_id is not null then
    select * into v_machine from public.machine where id = p_machine_id;
    if not found then
      raise exception 'fn.move_lot: machine % not found', p_machine_id using errcode = 'P0002';
    end if;
    if v_machine.plant_id <> v_lot.plant_id then
      raise exception 'fn.move_lot: machine % is in a different plant from lot %',
        v_machine.code, v_lot.lot_code
        using errcode = '23514';
    end if;
  end if;

  update public.lot
  set current_machine_id = p_machine_id,
      location           = coalesce(p_location, location)
  where id = p_lot_id;
end;
$$;

comment on function fn.move_lot(uuid, uuid, text) is
  'Moves a lot to a machine, or to the yard when p_machine_id is null. The audit trigger records the move, so where a lot has stood is answerable after the fact. DP-01 M08 Part B.';

-- Callable by server-side code and by the office/supervisor screens. RLS still
-- applies to everything these functions read, except where they are SECURITY
-- DEFINER by necessity -- genealogy has to cross a lot the caller may not see
-- directly, or a bundle's ancestry would stop at the first lot outside their
-- machine.
grant execute on function fn.lot_ancestry(uuid)          to authenticated, service_role;
grant execute on function fn.lot_descendants(uuid)       to authenticated, service_role;
grant execute on function fn.balance_epsilon(process_type) to authenticated, service_role;
grant execute on function fn.split_lot(uuid, jsonb, uuid) to service_role;
grant execute on function fn.move_lot(uuid, uuid, text)   to service_role;

-- ===========================================================================
-- 4. v_lot_current  --  and THE WIDTH RULE
-- ===========================================================================
--
-- SYSTEM_DESIGN §2, "Width chain -- critical", and EP-01 P1-36:
--
--   "Every stage must read width from ITS OWN INPUT LOT, never from the
--    original coil record. A stale width produces wrong pipe yield figures
--    silently, with no error raised."
--
-- Width changes TWICE in this plant -- at the HR cutter and again at slitting.
-- By the time steel reaches the pipe mill its width has nothing to do with the
-- number on its GRN. Read coil_receipt.width_mm anywhere in that chain and the
-- arithmetic still succeeds, every job card still balances, and every yield
-- figure is quietly wrong.
--
-- M03's fn.derive_outputs is careful about this in code. This view makes it
-- STRUCTURAL: the operator's lot picker cannot read the receipt width because
-- the view does not join coil_receipt at all. There is no column to reach for.
-- Heat number, which is the one thing worth having from the receipt, comes from
-- fn.lot_ancestry instead -- a separate call, so nobody adds "and while we're
-- joining, take the width too".
--
-- security_invoker = true: without it this view would run as postgres, bypass
-- the RLS on lot entirely, and hand every operator every lot in the plant. See
-- the comment on schema authz (0020).
drop view if exists public.v_lot_current;
create view public.v_lot_current
with (security_invoker = true)
as
select
  l.id              as lot_id,
  l.plant_id,
  l.lot_code,
  l.lot_type,
  l.status,
  l.weight_kg,
  -- FROM THE LOT. Not from l.coil_receipt_id -> coil_receipt.width_mm.
  l.width_mm,
  l.thickness_mm,
  l.length_m,
  l.piece_count,
  l.sku_id,
  l.parent_lot_id,
  l.location,
  m.id              as machine_id,
  m.code            as machine_code,
  m.name_en         as machine_name_en,
  m.name_ur         as machine_name_ur,
  m.process_type    as stage,
  l.created_at,
  l.updated_at
from public.lot l
left join public.machine m on m.id = l.current_machine_id
where l.status = 'available';

comment on view public.v_lot_current is
$doc$Available lots, by machine and stage. The operator's lot picker reads this.

WIDTH COMES FROM THE LOT. This view does not join coil_receipt, and must not be
made to. Width changes twice on the route -- HR cutter and slitting
(SYSTEM_DESIGN §2) -- so a receipt width is stale for every lot past the first
stage. Reading it raises no error and produces wrong yield figures for every
pipe made from that lot. The join is absent rather than merely unused, so the
mistake needs a schema change instead of a typo.

Heat number is deliberately NOT here. It lives in fn.lot_ancestry, one call
away, so that nobody adds a coil_receipt join for the heat number and takes the
width along with it.

security_invoker = true, so the caller's own policies on lot still apply: an
operator sees the lots at their machine and nothing else. A default view here
would be SECURITY DEFINER and would hand them the whole plant. DP-01 M08 Part D,
EP-01 P1-36.$doc$;

grant select on public.v_lot_current to authenticated, service_role;

comment on column public.lot.width_mm is
$doc$Strip width in mm, as this lot actually is.

READ THIS, NEVER coil_receipt.width_mm. Width changes twice on the route -- at
the HR cutter and again at slitting (SYSTEM_DESIGN §2, "Width chain --
critical") -- so the width on a lot's originating GRN is stale for everything
past the first stage.

The failure is silent: substituting the receipt width still returns a number,
the strip-width and kg/m formulas still evaluate, the job card still balances,
and every pipe yield derived from it is wrong with nothing raised. EP-01 P1-36.

Enforced structurally where it can be: v_lot_current does not join coil_receipt,
and fn.split_lot inherits width from the parent LOT.$doc$;
