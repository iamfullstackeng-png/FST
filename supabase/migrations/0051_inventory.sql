-- 0051_inventory.sql  --  item 7: finished pipe, on hand and moving
--
-- ===========================================================================
-- READS. THERE IS NO INVENTORY TABLE AND THERE MUST NOT BE ONE.
-- ===========================================================================
--
-- A bundle of finished pipe arriving in the yard is already recorded, twice and
-- deliberately: as a `lot` of type bundle, and as the `production_output` row
-- fn.record_mill_output writes from the pipe mill's card. Those two carry
-- everything item 7 asks for -- SKU, piece count, weight, where it is standing,
-- which card made it, and through lot.parent_lot_id, which coil it came from.
--
-- A stock table alongside them would be the same fact written a third time, and
-- it would need someone to remember to write to it. The one that drifts is
-- always the one nothing else reads.
--
-- So these are views. They also do NOT ask the pipe mill to write anywhere new,
-- which was the contract: item 6 already produces the bundle lot and the
-- production_output row, and item 7 reads them exactly as they are.
--
-- ---------------------------------------------------------------------------
-- WHY NOT JUST v_report_stock
-- ---------------------------------------------------------------------------
--
-- 0035 has one, and it stays. It answers a different question: every lot of
-- every type grouped by where it is standing -- coils in the yard, strips at
-- the mill, tonnes and lot counts. That is "what steel is in this factory".
--
-- Item 7 is finished goods: which PRODUCT, how many PIECES, how many METRES,
-- and which coil it came off. Grouping by lot_type and location cannot answer
-- "how many 25 x 25 x 16G do we have" because it never joins the SKU.
--
-- ---------------------------------------------------------------------------
-- LENGTH IS NEVER A LITERAL
-- ---------------------------------------------------------------------------
--
-- Every length below is `pieces x cut_length`, and the cut length is
--
--     coalesce(pipe_sku.cut_length_m, fn.standard_pipe_length_m())
--
-- in that order, for a reason that matters more than it looks. The SKU's
-- cut_length_m is FROZEN at creation (SD-01 §4): it is the length those pipes
-- were actually made at, and it is what fn.derive_outputs computed their weight
-- from. Recomputing stock against today's standard would restate metres of
-- steel that left the mill last year.
--
-- The standard is the fallback, and it is item 9's editable row rather than
-- 6.096 typed into a view. 6.096 appears nowhere in this file.

-- ===========================================================================
-- 1. v_stock_on_hand -- one row per bundle standing in the yard
-- ===========================================================================
--
-- THE COIL LINK IS THE POINT. Every row carries the lot code and heat number of
-- the coil it descends from; a bundle that cannot name its coil is a bundle
-- this system has failed to trace.
--
-- The lineage comes from fn.lot_ancestry, which is the one walker -- the
-- genealogy tree, item 8's journey and this all read the same function rather
-- than three recursive CTEs that can disagree about what an ancestor is. Its
-- own comment names this use: "heat_no is non-null on the root row, so 'which
-- heat is this bundle from' is one query against one function".
--
-- It is a lateral call per bundle. At a plant's worth of stock that is a few
-- hundred four-generation walks, which is cheap; if it ever stops being cheap
-- the fix is a materialised root_lot_id on lot, not a second walker here.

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

-- ===========================================================================
-- 2. v_stock_by_sku -- what is on hand right now, by product
-- ===========================================================================
--
-- The question a clerk taking an order actually has: "how many 25 x 25 in 16
-- gauge can I promise". Aggregated from the view above so the two can never
-- disagree about what a bundle weighs.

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

-- ===========================================================================
-- 3. v_stock_movement -- what came in and what went out
-- ===========================================================================
--
-- IN is unambiguous: a production_output row is a bundle the mill finished, and
-- job_card.shift_date is the business day it belongs to.
--
-- OUT IS HONEST ABOUT WHAT IT KNOWS, and this needs saying plainly because it
-- is the weak half. There is no dispatch module in phase 1 -- nothing records a
-- truck leaving. What CAN be observed is a bundle lot that is no longer
-- `available`: it was consumed by a later card or scrapped. So:
--
--   * "out" here means LEFT STOCK, not "was sold".
--   * its date is lot.updated_at, the last time that row changed, which is when
--     it left only if nothing has touched it since.
--
-- Both are stated in the column comments and on the screen, because a movement
-- report that quietly presents "left stock" as "dispatched" would be a made-up
-- number in an accountant's hands. When a dispatch module lands it writes a
-- real event with a real date, and the out side reads that instead.

create or replace view public.v_stock_movement
with (security_invoker = true)
as
with produced as (
  select
    po.plant_id,
    jc.shift_date                                   as movement_date,
    po.sku_id,
    sum(po.piece_count)                             as in_pieces,
    sum(po.weight_kg)                               as in_weight_kg,
    sum(po.piece_count * coalesce(s.cut_length_m, fn.standard_pipe_length_m())) as in_length_m,
    0::numeric                                      as out_pieces,
    0::numeric                                      as out_weight_kg,
    0::numeric                                      as out_length_m
  from public.production_output po
  join public.job_card jc on jc.id = po.job_card_id
  join public.pipe_sku  s on s.id  = po.sku_id
  group by po.plant_id, jc.shift_date, po.sku_id
),
departed as (
  select
    l.plant_id,
    l.updated_at::date                              as movement_date,
    l.sku_id,
    0::numeric                                      as in_pieces,
    0::numeric                                      as in_weight_kg,
    0::numeric                                      as in_length_m,
    sum(coalesce(l.piece_count, 0))                 as out_pieces,
    sum(l.weight_kg)                                as out_weight_kg,
    sum(coalesce(l.piece_count, 0) * coalesce(s.cut_length_m, fn.standard_pipe_length_m())) as out_length_m
  from public.lot l
  join public.pipe_sku s on s.id = l.sku_id
  where l.lot_type = 'bundle'
    and l.status <> 'available'
  group by l.plant_id, l.updated_at::date, l.sku_id
),
movements as (
  select * from produced
  union all
  select * from departed
)
select
  b.plant_id,
  b.movement_date,
  b.sku_id,
  s.code            as sku_code,
  s.size_label_mm,
  s.size_label_inch,
  s.gauge_code,
  sum(b.in_pieces)::bigint             as in_pieces,
  sum(b.in_weight_kg)::numeric(14,3)   as in_weight_kg,
  round(sum(b.in_length_m), 3)::numeric(14,3)  as in_length_m,
  sum(b.out_pieces)::bigint            as out_pieces,
  sum(b.out_weight_kg)::numeric(14,3)  as out_weight_kg,
  round(sum(b.out_length_m), 3)::numeric(14,3) as out_length_m,
  (sum(b.in_weight_kg) - sum(b.out_weight_kg))::numeric(14,3) as net_weight_kg
from movements b
join public.pipe_sku s on s.id = b.sku_id
group by
  b.plant_id, b.movement_date, b.sku_id,
  s.code, s.size_label_mm, s.size_label_inch, s.gauge_code;

comment on view public.v_stock_movement is
$doc$Item 7 -- finished stock in and out, per business day and SKU.

Filter a range with `?movement_date=gte.<from>&movement_date=lte.<to>`.

IN is a production_output row dated by the card's shift_date -- the mill
finished that bundle on that business day.

OUT MEANS "LEFT STOCK", NOT "WAS DISPATCHED". Phase 1 has no dispatch module, so
nothing records a truck. What is observable is a bundle lot that is no longer
`available` -- consumed by a later card, or scrapped -- and its date is
lot.updated_at, which is when it left only if nothing has touched the row since.
The screen says so too. When dispatch lands it writes a real event with a real
date and the out side reads that instead of this approximation.

NOT v_report_movement. That one is the whole plant's mass balance for a day, in
kilograms of steel. This is finished goods, in pieces and metres, per product.$doc$;

comment on column public.v_stock_movement.out_weight_kg is
  'Bundles that LEFT STOCK (consumed or scrapped), dated by lot.updated_at. Not dispatch -- phase 1 records no dispatch event.';

grant select on public.v_stock_movement to authenticated, service_role;
