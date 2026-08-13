-- 0044_production_standards.sql  --  items 4-6: the shared groundwork
--
-- Three things the next three migrations all need, kept together because they
-- are one idea: values and precisions that production arithmetic depends on
-- should be named once.
--
-- ===========================================================================
-- 1. THE STANDARD PIPE LENGTH
-- ===========================================================================
--
-- Every pipe this plant makes is 20 feet. 20 ft = 6.096 m EXACTLY, and the
-- client confirmed it: 6.0 is wrong by 96 mm a pipe, which on a 340-pipe shift
-- is 32 metres of steel unaccounted for.
--
-- It was already correct in the data — all 136 SKUs carry cut_length_m = 6.096
-- — but the NUMBER itself was written into 0025 as a literal, and into the
-- client's preview screen as another literal. Two copies of a constant is one
-- copy too many; if the plant ever runs a 6 m line, one of them gets changed.
--
-- So it is named here, once.
--
-- WHY THE SKU KEEPS ITS OWN COPY ANYWAY. cut_length_m stays a frozen column on
-- pipe_sku and fn.derive_outputs keeps reading it from there. This function is
-- the DEFAULT a new SKU is created with, not a value existing cards are
-- recomputed against — SD-01 §4 freezes the SKU's figures precisely so that
-- correcting a standard later cannot restate what a card was produced against.
-- A pipe made last year was 6.096 m long whatever this function returns today.
--
-- ITEM 9 REPLACES THIS. The standards module makes it a row a plant owner can
-- edit; this function is where that lookup goes, so no caller changes. Until
-- then it is a constant with a name and a reason rather than a literal in six
-- places.
create or replace function fn.standard_pipe_length_m()
returns numeric
language sql
immutable
as $$ select 6.096::numeric $$;

comment on function fn.standard_pipe_length_m() is
$doc$The standard finished pipe length in metres: 20 feet = 6.096 m exactly.

NOT 6.0. The client confirmed 20 feet, and the 96 mm difference is 32 m of steel
across a 340-pipe shift.

This is the DEFAULT for a new pipe_sku. It is NOT what existing cards are
computed against -- fn.derive_outputs reads pipe_sku.cut_length_m, which SD-01 §4
freezes at creation so that correcting a standard cannot restate history.

ITEM 9 (standards module) replaces the body with a lookup against a plant-editable
row. Every caller already goes through this name, so nothing else changes.$doc$;

-- ===========================================================================
-- 2. THICKNESS PRECISION -- numeric(10,2) -> numeric(10,3)
-- ===========================================================================
--
-- Item 4 records the coil thickness AFTER rolling, and two decimals cannot
-- express what a rolling mill does. A mill reducing 2.00 mm to 1.85 mm is fine
-- at (10,2); one reducing 1.606 to 1.588 rounds to 1.61 and 1.59, and the
-- reduction — the entire point of recording it — is distorted.
--
-- The precedent is already in this schema and was made for the same reason:
-- pipe_sku.wall_mm and wall_gauge.wall_mm are numeric(10,3) because wall
-- thickness at 16 gauge is 1.588 mm and 1.59 is a different pipe. Rolling
-- output thickness IS the wall thickness of everything made from it, so the
-- two precisions have to agree or the chain loses a digit at rolling and can
-- never get it back.
--
-- Widening is lossless: every existing (10,2) value is exactly representable.
-- The dependent views are dropped FIRST. Postgres refuses to alter the type of
-- a column a view selects, and both of these project lot.thickness_mm.
-- v_lot_current is recreated at the bottom of this file; v_process_log is
-- recreated by 0048, which is also where it gains the items 4-6 values.
drop view if exists public.v_process_log;
drop view if exists public.v_lot_current;

alter table public.lot
  alter column thickness_mm type numeric(10,3);

alter table public.coil_receipt
  alter column thickness_mm type numeric(10,3);

comment on column public.lot.thickness_mm is
$doc$This lot's own thickness in mm, to three decimals.

READ THIS, NEVER coil_receipt.thickness_mm. Thickness changes at ROLLING, so
from that stage onward a lot's thickness is not the thickness on its GRN --
exactly the rule SD-01 §2 states for width, which changes at the HR cutter and
at slitting. Slitting and the pipe mill read the lot.

Three decimals, matching pipe_sku.wall_mm: 16 gauge is 1.588 mm and rounding it
to 1.59 makes a different pipe.$doc$;

-- v_lot_current re-projects lot.thickness_mm, so it inherits the new precision
-- when it is rebuilt. Recreating it here keeps the view's declared types in step
-- with the column rather than leaving them to drift until someone regenerates.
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
$doc$Every available lot with the machine it is standing at.

WIDTH AND THICKNESS COME FROM THE LOT. This view deliberately does not join
coil_receipt: width changes at the HR cutter and at slitting, thickness changes
at rolling, and by the pipe mill none of the three matches the GRN. Reading the
receipt would still return numbers and every card would still balance -- the
figures would just be wrong, silently. SD-01 §2.$doc$;

grant select on public.v_lot_current to authenticated, service_role;
