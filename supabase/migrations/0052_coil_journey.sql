-- 0052_coil_journey.sql  --  item 8: one coil, receipt to pipe
--
-- ===========================================================================
-- THE QUESTION THE OWNER CANNOT ANSWER ABOUT HIS OWN PLANT
-- ===========================================================================
--
--   Received     2,400 kg   supplier - heat number - date
--   HR cutter    2,300 kg   -100 kg
--   Pickling     2,254 kg   -46 kg
--   Rolling      2,230 kg   -24 kg - 2.0 -> 1.6 mm
--   Slitting     2,180 kg   -50 kg trim - 12 strips
--   Pipe mill    2,050 kg   -130 kg - 340 pipes - 2,072 m
--
--   Total loss   350 kg (14.6%)
--
-- Every number above already exists in this database. What has never existed is
-- them in one column, in the order the steel moved, with the gaps between them
-- named. That is all this function is.
--
-- ===========================================================================
-- WHAT IT REUSES, AND WHY IT IS NOT A SECOND WALKER
-- ===========================================================================
--
-- The chain comes from fn.lot_descendants -- the coil downward, through the
-- strips, to the bundles. Item 8 is the "where did the coil go" direction that
-- function's own comment describes. Nothing here re-implements a recursive walk;
-- a second one would eventually disagree with the genealogy tree about what a
-- descendant is, and the disagreement would surface as a loss figure.
--
-- The per-stage detail -- who was at the machine, what the tolerance verdict
-- was, what the operator wrote -- is NOT reproduced here. v_process_log already
-- renders it and the screen calls the same <ProcessLog /> component the approval
-- queue and the lots browser call. This function returns the SHAPE of the
-- journey: six rows, the weight standing at each, and the gap.
--
-- ===========================================================================
-- THE THREE STATES A STAGE CAN BE IN, AND WHY NONE OF THEM IS ZERO
-- ===========================================================================
--
--   reached = false      the steel has not got here yet. Every figure is NULL.
--   reached = true       cards exist. The figures are what they recorded.
--   loss_kg IS NULL      cards exist and recorded no loss figure -- which is a
--                        different fact from a loss of zero, and v_process_log
--                        is built to keep them apart. So is this.
--
-- A row of zeros for a stage that has not run would tell the owner his rolling
-- mill turned 2,230 kg into nothing. Every stage always returns a row, always in
-- process order, and an unreached one carries NULLs and says so.

-- DROPPED FIRST, NOT `create or replace`. Postgres refuses to replace a function
-- whose RETURNS TABLE has changed shape -- "cannot change return type of
-- existing function" -- so a column added to the journey here would apply
-- cleanly to a fresh database and fail against one that already had the earlier
-- version. The demo database is the second kind. Dropping makes this file
-- re-runnable, which is the property a migration wants when a screen built on it
-- is still being shaped.
drop function if exists public.coil_journey(uuid);
drop function if exists fn.coil_journey(uuid);

create function fn.coil_journey(p_coil_lot_id uuid)
returns table (
  -- Display order, 0 = receipt. The enum sorts in process order too, but the
  -- receipt row is not produced by a job card and needs a place in the sequence.
  seq              integer,
  stage            process_type,
  reached          boolean,

  -- THE COLUMN THE SCREEN IS BUILT AROUND: what was standing after this stage.
  weight_kg        numeric(14,3),
  -- The gap to the previous stage that was reached. This is the point.
  delta_kg         numeric(14,3),
  delta_pct        numeric(7,3),
  -- Against the received weight, so the last row carries the headline figure.
  cumulative_kg    numeric(14,3),
  cumulative_pct   numeric(7,3),
  -- Steel the PREVIOUS stage produced that has not entered this one. Work in
  -- progress standing in the yard, which is not loss and must never be added to
  -- it. See the long note in the stage loop.
  waiting_kg       numeric(14,3),

  -- What the cards themselves recorded, kept separate from the gap above.
  -- input/output/scrap are sums over rows that exist; loss_kg is deliberately
  -- not coalesced -- see the header.
  input_kg         numeric(14,3),
  output_kg        numeric(14,3),
  scrap_kg         numeric(14,3),
  loss_kg          numeric(14,3),

  cards            integer,
  -- How many of those cards a supervisor has not approved yet. The figures on
  -- this row include them -- the steel moved whether or not the paperwork has
  -- cleared -- so the screen has to be able to mark the row as provisional.
  unapproved_cards integer,
  lots_out         integer,
  -- True when a card at this stage also consumed material from outside this
  -- coil's descent. Its scrap and loss are the CARD's, so they are attributed
  -- in full to both coils' journeys and the screen must be able to say so.
  has_mixed_cards  boolean,

  -- Stage-specific facts the demo screen names.
  piece_count      integer,
  length_m         numeric(14,3),
  thickness_in_mm  numeric(10,3),
  thickness_out_mm numeric(10,3),
  width_in_mm      numeric(10,2),
  width_out_mm     numeric(10,2),

  machine_codes    text,
  first_at         timestamptz,
  last_at          timestamptz,
  -- Handed to <ProcessLog jobCardId=... /> so the screen can open a stage
  -- without this function duplicating what that component already renders.
  job_card_ids     uuid[],

  -- Receipt row only.
  -- The coil this journey is about, so the screen titles itself from the same
  -- call rather than fetching the lot separately to learn its own subject.
  lot_code         text,
  supplier_name    text,
  heat_no          text,
  rust_condition   rust_condition,
  received_at      timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_stages constant process_type[] := array[
    'hr_cutter', 'pickling', 'rolling', 'slitting', 'pipe_mill'
  ]::process_type[];
  v_subtree uuid[];
  v_receipt record;
  v_prev    numeric(14,3);
  v_cumulative numeric(14,3);
  v_received numeric(14,3);
  v_stage   process_type;
  v_i       integer := 0;
  r         record;
begin
  -- The chain, from the one walker. Includes the coil itself at depth 0.
  select array_agg(d.lot_id) into v_subtree
  from fn.lot_descendants(p_coil_lot_id) d;

  if v_subtree is null then
    return;
  end if;

  -- -----------------------------------------------------------------------
  -- Row 0: RECEIVED
  -- -----------------------------------------------------------------------
  --
  -- The weighbridge figure from the GRN, not the lot's weight. actual_kg is
  -- what was on the truck; the lot may already have been split or corrected,
  -- and the journey has to start where the steel entered the plant.
  select cr.actual_kg, cr.heat_no, cr.rust_condition, cr.received_at, sup.name as supplier_name
    into v_receipt
  from public.lot l
  join public.coil_receipt cr on cr.id = l.coil_receipt_id
  join public.supplier sup    on sup.id = cr.supplier_id
  where l.id = p_coil_lot_id;

  seq := 0;
  stage := 'receipt'::process_type;
  reached := found;
  weight_kg := case when found then v_receipt.actual_kg end;
  delta_kg := null; delta_pct := null;
  cumulative_kg := null; cumulative_pct := null; waiting_kg := null;
  input_kg := null; output_kg := weight_kg; scrap_kg := null; loss_kg := null;
  cards := null; unapproved_cards := null; lots_out := null; has_mixed_cards := null;
  piece_count := null; length_m := null;
  thickness_in_mm := null; thickness_out_mm := null;
  width_in_mm := null; width_out_mm := null;
  machine_codes := null; first_at := null; last_at := null; job_card_ids := null;
  lot_code := (select l.lot_code from public.lot l where l.id = p_coil_lot_id);
  supplier_name := v_receipt.supplier_name;
  heat_no := v_receipt.heat_no;
  rust_condition := v_receipt.rust_condition;
  received_at := v_receipt.received_at;
  return next;

  v_received := weight_kg;
  v_prev := weight_kg;

  -- -----------------------------------------------------------------------
  -- Rows 1..5: the five processes, in the order the steel moves
  -- -----------------------------------------------------------------------
  foreach v_stage in array v_stages loop
    v_i := v_i + 1;

    -- A card belongs to THIS coil's journey when it produced a lot in this
    -- coil's descent. Attributing by INPUT instead would put the pipe mill's
    -- card on the strip's journey and lose the bundle it made.
    select
      count(distinct jc.id)::integer                        as n_cards,
      count(distinct jo.lot_id)::integer                    as n_lots_out,
      sum(jo.weight_kg)                                     as out_kg,
      max(m.code)                                           as any_machine,
      string_agg(distinct m.code, ', ')                     as codes,
      min(jc.started_at)                                    as started,
      max(coalesce(jc.ended_at, jc.started_at))             as ended,
      array_agg(distinct jc.id)                             as ids,
      max(lo.thickness_mm)                                  as t_out,
      max(lo.width_mm)                                      as w_out,
      count(distinct jc.id) filter (where jc.status <> 'approved')::integer as n_unapproved
      into r
    from public.job_output jo
    join public.job_card jc on jc.id = jo.job_card_id
    join public.lot lo      on lo.id = jo.lot_id
    left join public.machine m on m.id = jc.machine_id
    where jo.lot_id = any (v_subtree)
      and jc.process_type = v_stage
      -- A REJECTED CARD'S FIGURES ARE NOT FACTS. It was returned to the operator
      -- because a supervisor did not believe it; carrying its weights into the
      -- journey would put a number the plant has explicitly disowned into the
      -- one screen the owner reads as the truth about his steel. Draft and
      -- pending cards ARE carried -- the steel moved whether or not the
      -- paperwork has cleared -- and counted in unapproved_cards so the row can
      -- be marked provisional rather than quietly presented as settled.
      and jc.status <> 'rejected';

    seq := v_i;
    stage := v_stage;
    reached := coalesce(r.n_cards, 0) > 0;

    if not reached then
      -- NOT YET REACHED. Every figure NULL, deliberately. See the header.
      weight_kg := null; delta_kg := null; delta_pct := null;
      cumulative_kg := null; cumulative_pct := null; waiting_kg := null;
      input_kg := null; output_kg := null; scrap_kg := null; loss_kg := null;
      cards := 0; unapproved_cards := null; lots_out := null; has_mixed_cards := null;
      piece_count := null; length_m := null;
      thickness_in_mm := null; thickness_out_mm := null;
      width_in_mm := null; width_out_mm := null;
      machine_codes := null; first_at := null; last_at := null; job_card_ids := null;
      lot_code := null; supplier_name := null; heat_no := null; rust_condition := null; received_at := null;
      return next;
      continue;
    end if;

    cards            := r.n_cards;
    unapproved_cards := r.n_unapproved;
    lots_out     := r.n_lots_out;
    output_kg    := r.out_kg;
    weight_kg    := r.out_kg;
    machine_codes := r.codes;
    first_at     := r.started;
    last_at      := r.ended;
    job_card_ids := r.ids;
    thickness_out_mm := r.t_out;
    width_out_mm := r.w_out;

    -- What those cards consumed, and the section they consumed it at.
    select
      sum(ji.weight_kg),
      max(li.thickness_mm),
      max(li.width_mm),
      -- A card is "mixed" when it consumed a lot that is not in this descent.
      bool_or(not (ji.lot_id = any (v_subtree)))
      into input_kg, thickness_in_mm, width_in_mm, has_mixed_cards
    from public.job_input ji
    join public.lot li on li.id = ji.lot_id
    where ji.job_card_id = any (r.ids);

    -- Scrap is the CARD's. So is loss. Both are left un-coalesced: sum() over
    -- all-NULL returns NULL, which is exactly "these cards recorded no loss
    -- figure" and must not become 0.
    select sum(se.weight_kg) into scrap_kg
    from public.scrap_entry se
    where se.job_card_id = any (r.ids);

    select sum(jc.loss_kg) into loss_kg
    from public.job_card jc
    where jc.id = any (r.ids);

    -- The mill's own two figures. Length is pieces x the SKU's FROZEN cut
    -- length, falling back to item 9's editable standard -- never a literal,
    -- and never recomputed against today's standard for pipes already made.
    if v_stage = 'pipe_mill' then
      select
        sum(po.piece_count)::integer,
        round(sum(po.piece_count * coalesce(s.cut_length_m, fn.standard_pipe_length_m())), 3)
        into piece_count, length_m
      from public.production_output po
      join public.pipe_sku s on s.id = po.sku_id
      where po.job_card_id = any (r.ids);
    else
      piece_count := null;
      length_m := null;
    end if;

    -- =====================================================================
    -- THE GAP -- AND THE DIFFERENCE BETWEEN LOSS AND STEEL STILL IN THE YARD
    -- =====================================================================
    --
    -- This is the part that has to be right, because it is the number the owner
    -- reads off the closing screen.
    --
    -- The obvious definition -- previous stage's output minus this stage's
    -- output -- is wrong, and quietly so. It was tried, and against a real
    -- demo coil it reported an 88.6% loss on a plant that had lost 4.3%. The
    -- coil had been cut into two, and only one half went on to pickling; the
    -- other 2,480 kg was standing in the yard, available, exactly where it
    -- should be. Subtracting one stage's output from the next stage's output
    -- counts that as vanished steel.
    --
    -- That is precisely the failure this codebase keeps hunting, in its most
    -- expensive form: a confident, specific, wrong number in front of the
    -- client, on the one screen built to prove the system can be trusted.
    --
    -- So the gap at a stage is what THAT STAGE consumed minus what it produced:
    --
    --     delta_kg = input_kg - output_kg
    --
    -- which is scrap plus whatever else did not come out, and nothing else. On
    -- the worked example in the header the two definitions agree at every hop
    -- (2,400 -> 2,300 is a 100 kg loss either way) because there everything
    -- moved on. They part company the moment a plant does what plants do.
    --
    -- What the first definition was actually measuring is worth keeping, under
    -- its own name: steel the previous stage produced that has not entered this
    -- one. That is work in progress, and knowing where it is standing is useful
    -- -- it is just not loss.
    if input_kg is not null and output_kg is not null then
      delta_kg  := input_kg - output_kg;
      delta_pct := case when input_kg > 0
                        then round((input_kg - output_kg) / input_kg * 100, 3) end;
      v_cumulative := coalesce(v_cumulative, 0) + (input_kg - output_kg);
    else
      delta_kg := null; delta_pct := null;
    end if;

    -- Clamped at zero. A negative would mean this stage consumed more than the
    -- previous one produced -- steel from another coil -- and has_mixed_cards
    -- is what says so; a negative "waiting" figure would just read as a bug.
    if v_prev is not null and input_kg is not null then
      waiting_kg := greatest(0, v_prev - input_kg);
    else
      waiting_kg := null;
    end if;

    -- Accumulated LOSS, not accumulated difference. The last reached stage
    -- carries the headline, and it is the sum of what each stage actually
    -- consumed and did not return.
    cumulative_kg := v_cumulative;
    cumulative_pct := case when v_received is not null and v_received > 0 and v_cumulative is not null
                           then round(v_cumulative / v_received * 100, 3) end;

    lot_code := null; supplier_name := null; heat_no := null; rust_condition := null; received_at := null;
    return next;

    v_prev := weight_kg;
  end loop;
end;
$$;

comment on function fn.coil_journey(uuid) is
$doc$One coil, receipt to pipe: six rows in the order the steel moves, the weight
standing after each stage, and the gap between them.

Six rows ALWAYS -- receipt plus the five processes. A stage the steel has not
reached returns reached = false and NULL figures, never zeros: a rolling mill
that has not run is not a rolling mill that produced nothing.

loss_kg is not coalesced either. NULL means the cards at that stage recorded no
loss figure, which v_process_log is careful to distinguish from a loss of zero,
and so is this.

Reuses fn.lot_descendants for the chain rather than walking it again. Does NOT
reproduce the per-stage detail: v_process_log already renders that and the screen
calls the same component, which is why job_card_ids is returned.

has_mixed_cards flags a stage where a card also consumed steel from another
coil. That card's scrap and loss belong to the card, so they are attributed in
full to both journeys; the flag exists so the screen can say so rather than let
a reader assume the figure is this coil's alone.$doc$;

-- ---------------------------------------------------------------------------
-- The PostgREST surface
-- ---------------------------------------------------------------------------
--
-- Same shape and the same reasoning as 0024's wrappers. fn is not an exposed
-- schema, and it must not become one -- publishing it would make
-- fn.assert_balance and fn.reopen_job_card callable over HTTP.
--
-- fn.coil_journey is SECURITY DEFINER for the reason 0024 gives: the journey
-- crosses lots the caller may have no policy on, and one that stopped at the
-- first invisible generation would report a loss that never happened. So the
-- wrapper is INVOKER and gates on one thing -- can the caller see the coil they
-- are asking about. Visible coil, whole journey. Invisible coil, nothing, and no
-- way to tell it from a coil that does not exist.

create function public.coil_journey(p_coil_lot_id uuid)
returns table (
  seq              integer,
  stage            process_type,
  reached          boolean,
  weight_kg        numeric(14,3),
  delta_kg         numeric(14,3),
  delta_pct        numeric(7,3),
  cumulative_kg    numeric(14,3),
  cumulative_pct   numeric(7,3),
  -- Steel the PREVIOUS stage produced that has not entered this one. Work in
  -- progress standing in the yard, which is not loss and must never be added to
  -- it. See the long note in the stage loop.
  waiting_kg       numeric(14,3),
  input_kg         numeric(14,3),
  output_kg        numeric(14,3),
  scrap_kg         numeric(14,3),
  loss_kg          numeric(14,3),
  cards            integer,
  unapproved_cards integer,
  lots_out         integer,
  has_mixed_cards  boolean,
  piece_count      integer,
  length_m         numeric(14,3),
  thickness_in_mm  numeric(10,3),
  thickness_out_mm numeric(10,3),
  width_in_mm      numeric(10,2),
  width_out_mm     numeric(10,2),
  machine_codes    text,
  first_at         timestamptz,
  last_at          timestamptz,
  job_card_ids     uuid[],
  lot_code         text,
  supplier_name    text,
  heat_no          text,
  rust_condition   rust_condition,
  received_at      timestamptz
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.lot l where l.id = p_coil_lot_id) then
    return;
  end if;
  return query select * from fn.coil_journey(p_coil_lot_id);
end;
$$;

comment on function public.coil_journey(uuid) is
$doc$Item 8 -- the coil history screen's one call. PostgREST-callable wrapper over
fn.coil_journey.

SECURITY INVOKER, returning nothing unless the caller can already see the coil.
Past that check the journey is complete, including generations the caller has no
policy on -- a journey that stops early reports losses that did not happen.$doc$;

revoke all on function public.coil_journey(uuid) from public;
grant execute on function public.coil_journey(uuid) to authenticated, service_role;
