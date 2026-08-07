-- 0013_m01_corrections.sql  --  M01 review corrections
--
-- Two changes from the M01 review. A patch migration rather than an edit to
-- 0007, because migrations are forward-only.

-- ---------------------------------------------------------------------------
-- 1. lot -- root XOR child
-- ---------------------------------------------------------------------------
--
-- A lot is either a root carrying a receipt, or a child carrying a parent.
-- Never both, never neither.
--
--   parent NULL, receipt NOT NULL  -> root coil, straight off a GRN      ok
--   parent NOT NULL, receipt NULL  -> produced by a transformation       ok
--   parent NULL, receipt NULL      -> orphan, genealogy walks to nothing  rejected
--   parent NOT NULL, receipt NOT NULL -> two conflicting origins          rejected
--
-- The fourth case is the one 0007's lot_root_has_receipt did not catch: a child
-- lot that also claims a receipt gives fn_lot_ancestry (M08) two contradictory
-- roots and no reason to prefer either.
--
-- This subsumes lot_root_has_receipt. That constraint is deliberately kept:
-- it is cheap, and it names the root case explicitly for anyone reading the
-- schema.
alter table public.lot
  add constraint lot_root_xor_child
  check ((parent_lot_id is null) = (coil_receipt_id is not null));

comment on constraint lot_root_xor_child on public.lot is
  'A lot is either a root carrying a receipt or a child carrying a parent -- never both, never neither. M08 genealogy relies on exactly one origin per lot.';

-- ---------------------------------------------------------------------------
-- 2. tolerance_rule -- record why the bands are what they are
-- ---------------------------------------------------------------------------
--
-- Resolved in M01's favour at review: the heavy-rust floor stays at 2.5%.
comment on table public.tolerance_rule is
$doc$Tolerance bands per process and condition, resolved by fn.evaluate_tolerance (M03).

These bands are a STARTING HYPOTHESIS, not a measured constant. They are
editable from the M18 admin screen and take effect on the next job card with
no deploy. Expect them to move once M19 reconciles real historical coils.

Why the pickling bands are asymmetric, and why the heavy floor is NOT widened:
rust condition is a prediction of how much scale is available to dissolve. A
coil graded heavy that loses only 2% means one of three things -- the grading
was wrong, the acid is spent, or weight-out was copied from weight-in. All
three deserve a supervisor's eye. Widening the band to swallow that 2% would
swallow the exact signal the low-side check exists to catch.

So, for pickling on a heavy-rust coil:
  2.0% loss -> reason_required   (below the 2.5% floor -- one of the three above)
  3.0% loss -> ok                (inside the 2.5-4.0% band)

DP-01 M01, M03, M18. SYSTEM_DESIGN §4.$doc$;
