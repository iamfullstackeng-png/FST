-- 0026_wall_precision.sql  --  M06 review: wall thickness gains a third decimal
--
-- APPROVED DEVIATION from the M01 dimension convention.
--
-- 0007 fixed every dimension at numeric(10,2), and for coil and strip widths
-- hundredths are ample -- nobody slits to a hundredth of a millimetre. Wall
-- thickness is different in kind:
--
--   * it appears in EVERY §5 formula, and in the box formulas twice
--   * it is multiplied, so the error compounds rather than staying additive
--   * its whole range is 0.6 to 1.6 mm, so a hundredth is roughly 1% of the
--     value, where a hundredth of a 1250 mm coil width is 0.0008%
--
-- At numeric(10,2), SWG 16 (1.626) stored as 1.63 -- silent precision loss in
-- the one variable least able to absorb it. This migration widens wall_mm to
-- numeric(10,3) and reseeds the true SWG figures.
--
-- The exception is recorded on the column itself as well as here, so it is
-- visible from a live database and is not "corrected" back to match the M01
-- convention by someone tidying up.

-- ---------------------------------------------------------------------------
-- 1. Widen
-- ---------------------------------------------------------------------------
alter table public.wall_gauge alter column wall_mm type numeric(10,3);
alter table public.pipe_sku   alter column wall_mm type numeric(10,3);

comment on column public.pipe_sku.wall_mm is
$doc$Wall thickness in mm, numeric(10,3).

DELIBERATE EXCEPTION to the M01 convention that every dimension is
numeric(10,2) (see the header of 0007_core_schema.sql). Wall appears in every
SYSTEM_DESIGN §5 formula and is multiplied within them, and its entire range is
0.6-1.6 mm, so a hundredth is about 1% of the value. Truncating SWG 16 from
1.626 to 1.63 was silent precision loss in the worst possible variable.

Coil and strip widths stay at numeric(10,2). This is not a general relaxation.$doc$;

-- ---------------------------------------------------------------------------
-- 2. True SWG
-- ---------------------------------------------------------------------------
update public.wall_gauge set wall_mm = v.mm
from (values ('16', 1.626), ('17', 1.422), ('18', 1.219), ('19', 1.016),
             ('20', 0.914), ('21', 0.813), ('22', 0.711), ('23', 0.610))
     as v(code, mm)
where public.wall_gauge.code = v.code;

comment on table public.wall_gauge is
$doc$Gauge label to wall thickness in mm.

===========================================================================
UNCONFIRMED. TWO CANDIDATE INTERPRETATIONS. NEITHER IS VERIFIED.
===========================================================================

The client stated "16 to 23 gauge, 0.6 - 1.6 mm" and supplied no table. That
leaves two readings, and we do not know which is right:

  (A) SWG -- SEEDED HERE
      16 = 1.626   17 = 1.422   18 = 1.219   19 = 1.016
      20 = 0.914   21 = 0.813   22 = 0.711   23 = 0.610
      Imperial Standard Wire Gauge brackets the stated range at both ends
      almost exactly, which is too close to be coincidence. US
      Manufacturers' Standard Gauge does not fit at all -- 23 MSG is 0.683,
      well above the stated 0.6.

  (B) NOMINAL round numbers
      Pakistani mills frequently use gauge as a TRADE LABEL while the coil
      actually arrives at a round number -- 0.6, 0.7, 0.8 -- because that is
      what the supplier sells. Under this reading "16 gauge" means 1.6 mm
      flat, and the stated range endpoints ARE the walls.

WHY IT MATTERS, and why it is worth confirming rather than assuming:

  At the thick end the two readings differ by ~1.5% in kg_per_m
  (48x48: 2.332 at SWG 1.626 vs 2.297 at nominal 1.600).

  kg_per_m is the ONLY bridge from what the pipe mill records -- a piece
  count -- to the kilograms the mass balance is checked against
  (SYSTEM_DESIGN §1, fn.derive_outputs at pipe_mill). A wrong wall therefore
  biases EVERY pipe mill job card, and always in the SAME DIRECTION.

  A consistent one-directional bias does not look like a units bug. It looks
  like a persistent unexplained yield gap -- steel entering and not coming
  out -- which is indistinguishable from theft. DP-01 M16 lists scrap
  reconciliation precisely because "if reported runs consistently below sold,
  steel is leaving the gate". A 1.5% systematic error would put an innocent
  reading into that report every month.

WHAT TO DO ABOUT IT:

  This blocks DP-01 M19, not Phase 1 development. M19 reconciles real
  historical coils against real pipe counts; if the wall is wrong, those coils
  will not reconcile and the gap will point straight back here. Confirm with
  the client before M19, not after.

  Switching to reading (B) is ONE UPDATE to this table plus a recompute of the
  derived pipe_sku values. That is why the mapping lives in a table and not in
  a migration -- the decision is load-bearing and expected to change.

DIRECTION OF AUTHORITY, unchanged either way: wall_mm is authoritative and
every calculation reads it. The gauge code is a label the floor speaks, and
nothing computes from it.$doc$;

-- ---------------------------------------------------------------------------
-- 3. Reseed the derived values
-- ---------------------------------------------------------------------------
--
-- `is_current` only. Retired versions are frozen by design (SYSTEM_DESIGN §4):
-- a job card produced against version 1 must keep the numbers it was made
-- with, even when those numbers are later found to be wrong. Correcting
-- history is what versioning exists to prevent.
update public.pipe_sku p
set wall_mm = g.wall_mm
from public.wall_gauge g
where g.code = p.gauge_code and p.is_current;

update public.pipe_sku
set strip_width_mm = round(calc.strip_width(shape, od_mm, side_a_mm, side_b_mm, wall_mm), 2),
    kg_per_m       = round(calc.kg_per_m(shape, od_mm, side_a_mm, side_b_mm, wall_mm), 4)
where is_current;
