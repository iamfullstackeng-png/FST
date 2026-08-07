-- 0008_lot_engine.test.sql  --  M08 Parts A, C and D
--
-- DP-01 M08 acceptance, in order:
--   1. seed a coil, split it three times, walk from a leaf bundle back to the
--      original heat number in ONE query
--   3. a lot whose width differs from its coil_receipt resolves to the LOT
--      width through every M08 path
--   4. fn.split_lot refuses a consumed parent, and refuses an imbalanced split
--   6. the cycle guard raises rather than hanging
--
-- Acceptance 2 (operator visibility) is 0007_lot_visibility.test.sql.
-- Acceptance 5 (lot codes under concurrent insert) needs two live sessions and
-- cannot be written in pgTAP, which runs everything in one transaction; it is
-- src/features/lots/lot-code-concurrency.test.ts.
--
-- Every assertion is scoped to the fixtures below. The database this runs
-- against is not empty -- it carries seed data, and may carry a demo lineage --
-- so a test that counts all lots would pass or fail on what somebody else left
-- behind.

begin;
select plan(50);

-- ===========================================================================
-- Fixtures -- one coil, three transformations
-- ===========================================================================
--
--   COIL 5000.000 kg, 1200.00 mm wide   <- receipt says 1250.00, see Part D
--     |
--     +-- hr_cutter: 2 strips @ 600 mm, 2400.000 kg each, 200.000 kg trim
--            |
--            +-- slitting: 2 strips @ 295 mm, 1180.000 kg each, 40.000 kg trim
--                   |
--                   +-- pipe_mill: 2 bundles, 590.000 kg each
--
-- Three splits, four generations, and a leaf bundle whose heat number is four
-- parent links away.

create temporary table fx as
select
  (select id from public.plant        where code = 'FSF-01')        as plant1,
  (select id from public.supplier     where name = 'Amreli Steels') as supplier1,
  (select id from public.steel_grade  where code = 'CR-HR')         as grade1,
  (select id from public.shift        where code = 'A')             as shift1,
  (select id from public.worker       where code = 'W-OPR-01')      as worker1,
  (select id from public.pipe_sku     where code = 'RD-25.4-18G')    as sku1,
  (select id from public.machine      where code = 'HRC-01')        as machine_hrc,
  (select id from public.machine      where code = 'SLT-01')        as machine_slt,
  (select id from public.machine      where code = 'MIL-01')        as machine_mil,
  (select id from public.scrap_reason where code = 'HRC-EDGE')      as reason_hrc,
  (select id from public.scrap_reason where code = 'SLT-EDGE')      as reason_slt;

-- PART D SETUP. The receipt says the coil is 1250.00 mm. The lot says 1200.00.
-- In the real plant these diverge the moment anything is trimmed; here they are
-- made to diverge at the root so that every assertion below can tell which of
-- the two numbers a code path actually read.
insert into public.coil_receipt
  (id, plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
   declared_kg, actual_kg, rust_condition)
select 'f0000000-0000-4000-8000-000000000001', plant1, supplier1, grade1,
       'HEAT-GEN-4471', 2.00, 1250.00, 5000.000, 5000.000, 'light'
from fx;

-- No lot_code supplied: the database mints it. That is Part C.
insert into public.lot
  (id, plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm,
   current_machine_id)
select 'f0000000-0000-4000-8000-000000000010', plant1, 'coil',
       'f0000000-0000-4000-8000-000000000001', 5000.000, 1200.00, 2.00,
       machine_hrc
from fx;

insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'f0000000-0000-4000-8000-000000000021', plant1, 'hr_cutter',
       machine_hrc, shift1, worker1, current_date, 0.000 from fx;

insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'f0000000-0000-4000-8000-000000000022', plant1, 'slitting',
       machine_slt, shift1, worker1, current_date, 0.000 from fx;

insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'f0000000-0000-4000-8000-000000000023', plant1, 'pipe_mill',
       machine_mil, shift1, worker1, current_date, 0.000 from fx;

-- Trim on the first two cards, so the splits have something to balance against.
insert into public.scrap_entry (plant_id, job_card_id, scrap_reason_id, weight_kg)
select plant1, 'f0000000-0000-4000-8000-000000000021', reason_hrc, 200.000 from fx;

insert into public.scrap_entry (plant_id, job_card_id, scrap_reason_id, weight_kg)
select plant1, 'f0000000-0000-4000-8000-000000000022', reason_slt, 40.000 from fx;

-- ===========================================================================
-- Part C -- lot codes
-- ===========================================================================

select matches(
  (select lot_code from public.lot where id = 'f0000000-0000-4000-8000-000000000010'),
  '^COIL-[0-9]{4}-[0-9]{4}$',
  'a root coil is minted as COIL-YYYY-NNNN'
);

select is(
  (select split_part(lot_code, '-', 2) from public.lot
   where id = 'f0000000-0000-4000-8000-000000000010'),
  extract(year from (now() at time zone 'Asia/Karachi'))::integer::text,
  'the year in the code is the PLANT''s year, not the server''s'
);

-- Part C: "Generated in the database, not the client."
--
-- Run as service_role, which holds BYPASSRLS and an INSERT grant on lot, so the
-- statement actually reaches the minting trigger. As plain `authenticated` this
-- would be refused by RLS first -- correct, but it would prove the policy rather
-- than the guard.
set local role service_role;
select throws_ok(
  $$ insert into public.lot (plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm)
     values ('0f5e5f52-0000-4000-8000-000000000001', 'COIL-2026-9999', 'coil',
             'f0000000-0000-4000-8000-000000000001', 1.000, 100.00) $$,
  '42501',
  'lot_code is minted by the database, not supplied by the client',
  'a client cannot invent a lot code -- two offline tablets would mint the same tag'
);
reset role;

-- ===========================================================================
-- Split 1 -- coil to strips, at the HR cutter
-- ===========================================================================

create temporary table split1 as
select fn.split_lot(
  'f0000000-0000-4000-8000-000000000010',
  '[{"weight_kg": 2400.000, "width_mm": 600.00},
    {"weight_kg": 2400.000, "width_mm": 600.00}]'::jsonb,
  'f0000000-0000-4000-8000-000000000021'
) as ids;

select is(
  (select array_length(ids, 1) from split1),
  2,
  'fn.split_lot returns one id per child'
);

select is(
  (select status::text from public.lot where id = 'f0000000-0000-4000-8000-000000000010'),
  'consumed',
  'the parent is consumed by the split'
);

select is(
  (select string_agg(lot_code, ',' order by lot_code) from public.lot
   where parent_lot_id = 'f0000000-0000-4000-8000-000000000010'),
  (select format('STRIP-%s-01,STRIP-%s-02', split_part(lot_code, '-', 3), split_part(lot_code, '-', 3))
   from public.lot where id = 'f0000000-0000-4000-8000-000000000010'),
  'children are minted as STRIP-<parent serial>-NN, carrying the lineage'
);

-- The year appears once, on the coil, and is dropped from every descendant --
-- the tag a supervisor reads aloud is COIL-2026-0847 then STRIP-0847-03, not
-- STRIP-2026-0847-03.
select matches(
  (select lot_code from public.lot
   where parent_lot_id = 'f0000000-0000-4000-8000-000000000010'
   order by lot_code limit 1),
  '^STRIP-[0-9]{4}-01$',
  'and the strip tag drops the year, so it stays short enough to read aloud'
);

select is(
  (select count(*)::int from public.job_output
   where job_card_id = 'f0000000-0000-4000-8000-000000000021'),
  2,
  'each child is recorded as an output of the card that made it'
);

select is(
  (select weight_kg from public.job_input
   where job_card_id = 'f0000000-0000-4000-8000-000000000021'),
  5000.000,
  'and the parent is recorded as the card''s input'
);

select is(
  (select count(distinct current_machine_id)::int from public.lot
   where parent_lot_id = 'f0000000-0000-4000-8000-000000000010'),
  1,
  'PART B every lot the split creates is stamped with the machine that made it'
);

select is(
  (select l.current_machine_id from public.lot l
   where l.parent_lot_id = 'f0000000-0000-4000-8000-000000000010' limit 1),
  (select machine_hrc from fx),
  'and that machine is the one on the job card'
);

-- ===========================================================================
-- Split 2 -- strip to narrower strips, at the slitter
-- ===========================================================================

create temporary table strip1 as
select id from public.lot
where parent_lot_id = 'f0000000-0000-4000-8000-000000000010'
order by lot_code limit 1;

create temporary table split2 as
select fn.split_lot(
  (select id from strip1),
  '[{"weight_kg": 1180.000, "width_mm": 295.00},
    {"weight_kg": 1180.000, "width_mm": 295.00}]'::jsonb,
  'f0000000-0000-4000-8000-000000000022'
) as ids;

select is(
  (select array_length(ids, 1) from split2),
  2,
  'the second split cuts one strip into two'
);

select matches(
  (select lot_code from public.lot where id = (select ids[1] from split2)),
  '^STRIP-[0-9]{4}-01-01$',
  'a third-generation tag reads coil, strip, strip'
);

-- ===========================================================================
-- Split 3 -- strip to bundles, at the pipe mill
-- ===========================================================================

create temporary table split3 as
select fn.split_lot(
  (select ids[1] from split2),
  format(
    '[{"weight_kg": 590.000, "lot_type": "bundle", "piece_count": 245, "sku_id": "%s"},
      {"weight_kg": 590.000, "lot_type": "bundle", "piece_count": 245, "sku_id": "%s"}]',
    (select sku1 from fx), (select sku1 from fx)
  )::jsonb,
  'f0000000-0000-4000-8000-000000000023'
) as ids;

select matches(
  (select lot_code from public.lot where id = (select ids[1] from split3)),
  '^BDL-[0-9]{4}-01-01-01$',
  'a bundle tag reads coil, strip, strip, bundle -- BDL-0847-01-01-01'
);

select is(
  (select lot_type::text from public.lot where id = (select ids[1] from split3)),
  'bundle',
  'the bundle is typed as one'
);

select is(
  (select width_mm from public.lot where id = (select ids[1] from split3)),
  null::numeric,
  'a bundle has no width -- it is pipe now, not strip'
);

-- ===========================================================================
-- ACCEPTANCE 1 -- leaf bundle to heat number, in ONE query
-- ===========================================================================

select is(
  (select a.heat_no
   from fn.lot_ancestry((select ids[1] from split3)) a
   where a.heat_no is not null),
  'HEAT-GEN-4471',
  'ACCEPTANCE 1 a leaf bundle resolves to its original heat number in one query'
);

select is(
  (select max(depth)::int from fn.lot_ancestry((select ids[1] from split3))),
  3,
  'and the walk is four generations deep -- bundle, strip, strip, coil'
);

select is(
  (select string_agg(lot_type::text, ' <- ' order by depth)
   from fn.lot_ancestry((select ids[1] from split3))),
  'bundle <- strip <- strip <- coil',
  'the ancestry reads back up the physical route'
);

select is(
  (select string_agg(coalesce(machine_code, 'none'), ',' order by depth)
   from fn.lot_ancestry((select ids[1] from split3))),
  'MIL-01,SLT-01,HRC-01,none',
  'each generation names the machine whose card produced it'
);

select is(
  (select weight_kg from fn.lot_ancestry((select ids[1] from split3)) where depth = 3),
  5000.000,
  'and the weight at each generation is carried, so the missing kilograms are visible'
);

-- Descendants, the other direction: one coil, two strips, two sub-strips, two
-- bundles -- seven lots including the coil itself.
select is(
  (select count(*)::int from fn.lot_descendants('f0000000-0000-4000-8000-000000000010')),
  7,
  'fn.lot_descendants walks the whole tree down from the coil'
);

select is(
  (select count(*)::int from fn.lot_descendants('f0000000-0000-4000-8000-000000000010')
   where lot_type = 'bundle'),
  2,
  'and finds the bundles at the bottom of it'
);

select is(
  (select sum(weight_kg) from fn.lot_descendants('f0000000-0000-4000-8000-000000000010')
   where depth = 1),
  4800.000,
  'the first generation accounts for 4800 of the coil''s 5000 kg -- 200 went to trim'
);

-- ===========================================================================
-- ACCEPTANCE 3 -- THE WIDTH RULE
-- ===========================================================================
--
-- SYSTEM_DESIGN §2 and EP-01 P1-36. The coil lot is 1200.00 mm; its receipt says
-- 1250.00. Every path M08 offers must answer 1200.

select is(
  (select cr.width_mm from public.coil_receipt cr
   where cr.id = 'f0000000-0000-4000-8000-000000000001'),
  1250.00,
  'setup: the receipt says 1250.00 mm'
);

select is(
  (select l.width_mm from public.lot l
   where l.id = 'f0000000-0000-4000-8000-000000000010'),
  1200.00,
  'setup: the lot says 1200.00 mm'
);

select is(
  (select a.width_mm from fn.lot_ancestry((select ids[1] from split3)) a where a.depth = 3),
  1200.00,
  'ACCEPTANCE 3 fn.lot_ancestry reports the LOT width, not the receipt width'
);

select is(
  (select d.width_mm from fn.lot_descendants('f0000000-0000-4000-8000-000000000010') d
   where d.depth = 0),
  1200.00,
  'ACCEPTANCE 3 fn.lot_descendants reports the LOT width'
);

-- A fresh available coil, since the one above is now consumed and v_lot_current
-- shows only available lots.
insert into public.lot
  (id, plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm,
   current_machine_id)
select 'f0000000-0000-4000-8000-000000000011', plant1, 'coil',
       'f0000000-0000-4000-8000-000000000001', 3000.000, 1180.00, 2.00,
       machine_hrc
from fx;

select is(
  (select v.width_mm from public.v_lot_current v
   where v.lot_id = 'f0000000-0000-4000-8000-000000000011'),
  1180.00,
  'ACCEPTANCE 3 v_lot_current reports the LOT width, not the receipt width'
);

-- The structural half of Part D. The assertion above can be satisfied by a view
-- that reads the lot today and is edited tomorrow; this one cannot be satisfied
-- at all by a view that knows what a coil_receipt is.
select is(
  (select position('coil_receipt' in pg_get_viewdef('public.v_lot_current'::regclass))),
  0,
  'v_lot_current does not join coil_receipt at all -- the wrong width is not reachable from it'
);

select is(
  (select c.reloptions::text from pg_class c where c.oid = 'public.v_lot_current'::regclass),
  '{security_invoker=true}',
  'and the view is security_invoker, so it cannot leak past the lot policies either'
);

-- Width inheritance through a split, with no width given. The child must take
-- 1180.00 from its parent LOT, never 1250.00 from the receipt that parent came
-- from.
insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'f0000000-0000-4000-8000-000000000024', plant1, 'hr_cutter',
       machine_hrc, shift1, worker1, current_date, 0.000 from fx;

create temporary table split_inherit as
select fn.split_lot(
  'f0000000-0000-4000-8000-000000000011',
  '[{"weight_kg": 3000.000}]'::jsonb,
  'f0000000-0000-4000-8000-000000000024'
) as ids;

select is(
  (select width_mm from public.lot where id = (select ids[1] from split_inherit)),
  1180.00,
  'ACCEPTANCE 3 fn.split_lot inherits width from the PARENT LOT when none is given'
);

-- ===========================================================================
-- ACCEPTANCE 4 -- what fn.split_lot refuses
-- ===========================================================================

select throws_ok(
  format($$ select fn.split_lot('%s',
              '[{"weight_kg": 100.000, "width_mm": 100.00}]'::jsonb, '%s') $$,
         'f0000000-0000-4000-8000-000000000010',
         'f0000000-0000-4000-8000-000000000021'),
  '23514',
  null,
  'ACCEPTANCE 4 fn.split_lot refuses a parent that is already consumed'
);

select throws_matching(
  format($$ select fn.split_lot('%s',
              '[{"weight_kg": 100.000, "width_mm": 100.00}]'::jsonb, '%s') $$,
         'f0000000-0000-4000-8000-000000000010',
         'f0000000-0000-4000-8000-000000000021'),
  'already consumed',
  'and says so in those words, rather than failing as a generic constraint'
);

-- An imbalanced split: 2400 kg of parent, 1000 kg of children, no scrap.
insert into public.lot
  (id, plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm,
   current_machine_id)
select 'f0000000-0000-4000-8000-000000000012', plant1, 'coil',
       'f0000000-0000-4000-8000-000000000001', 2400.000, 900.00, 2.00, machine_hrc
from fx;

insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'f0000000-0000-4000-8000-000000000025', plant1, 'hr_cutter',
       machine_hrc, shift1, worker1, current_date, 0.000 from fx;

select throws_ok(
  $$ select fn.split_lot('f0000000-0000-4000-8000-000000000012',
       '[{"weight_kg": 1000.000, "width_mm": 450.00}]'::jsonb,
       'f0000000-0000-4000-8000-000000000025') $$,
  '23514',
  null,
  'ACCEPTANCE 4 fn.split_lot refuses a split where the steel does not add up'
);

select is(
  (select status::text from public.lot where id = 'f0000000-0000-4000-8000-000000000012'),
  'available',
  'and the refused parent is left untouched, not half-consumed'
);

select is(
  (select count(*)::int from public.lot where parent_lot_id = 'f0000000-0000-4000-8000-000000000012'),
  0,
  'and no orphan children survive the refusal'
);

-- Within epsilon is not an imbalance. 0.400 kg of drift on a 0.500 kg epsilon is
-- scale least-count, which is exactly what epsilon exists to absorb.
select lives_ok(
  $$ select fn.split_lot('f0000000-0000-4000-8000-000000000012',
       '[{"weight_kg": 2399.600, "width_mm": 450.00}]'::jsonb,
       'f0000000-0000-4000-8000-000000000025') $$,
  'a split inside the process epsilon is accepted -- scales have a least count'
);

-- ===========================================================================
-- One epsilon, not two
-- ===========================================================================
--
-- fn.balance_epsilon is M08's lookup; fn.assert_balance (M03) has its own inline
-- copy. If they ever disagree, material leaks through the gap between "this
-- split is allowed" and "this card may close". assert_balance prints its epsilon
-- in the failure message, so the two can be compared without reimplementing
-- either.

select is(
  (select fn.balance_epsilon('hr_cutter')),
  (select balance_epsilon_kg from public.process_setting where process_type = 'hr_cutter'),
  'fn.balance_epsilon returns process_setting.balance_epsilon_kg'
);

select is(
  (select fn.balance_epsilon('receipt')),
  0.500::numeric,
  'and falls back to 0.500 the way fn.assert_balance does -- a null epsilon would pass everything'
);

-- A clean pickling card to provoke it on: one input, one weighed output, and
-- the scale loss derived as the residual. Pickling is used because
-- fn.derive_outputs does not recompute output weights there -- it takes them as
-- weighed -- so the only thing being tested is the balance comparison.
insert into public.lot
  (id, plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm)
select 'f0000000-0000-4000-8000-000000000030', plant1, 'coil',
       'f0000000-0000-4000-8000-000000000001', 1000.000, 500.00, 2.00 from fx;

insert into public.lot
  (id, plant_id, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
select 'f0000000-0000-4000-8000-000000000031', plant1, 'coil',
       'f0000000-0000-4000-8000-000000000030', 900.000, 500.00, 2.00 from fx;

insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'f0000000-0000-4000-8000-000000000026', plant1, 'pickling',
       (select id from public.machine where code = 'PKL-01'),
       shift1, worker1, current_date, 0.000 from fx;

insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
select plant1, 'f0000000-0000-4000-8000-000000000026',
       'f0000000-0000-4000-8000-000000000030', 1000.000 from fx;

insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
select plant1, 'f0000000-0000-4000-8000-000000000026',
       'f0000000-0000-4000-8000-000000000031', 900.000 from fx;

create function pg_temp.epsilon_from_assert_balance(p_card uuid)
returns numeric
language plpgsql
as $$
declare
  msg text;
begin
  perform fn.derive_outputs(p_card);
  perform fn.assert_balance(p_card, 9999.000);
  return null;  -- unreachable: that loss cannot balance
exception when others then
  msg := sqlerrm;
  return (regexp_match(msg, 'epsilon ([0-9.]+) kg'))[1]::numeric;
end;
$$;

select is(
  pg_temp.epsilon_from_assert_balance('f0000000-0000-4000-8000-000000000026'),
  fn.balance_epsilon('pickling'),
  'and it is the same number fn.assert_balance uses -- one tolerance, not two'
);

-- ===========================================================================
-- ACCEPTANCE 6 -- the cycle guard
-- ===========================================================================
--
-- 0013's lot_not_own_parent catches A -> A. A -> B -> A needs two statements and
-- no constraint sees it. "Impossible" is not "untested".

insert into public.lot
  (id, plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm)
select 'f0000000-0000-4000-8000-0000000000a1', plant1, 'coil',
       'f0000000-0000-4000-8000-000000000001', 10.000, 100.00, 2.00 from fx;

insert into public.lot
  (id, plant_id, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
select 'f0000000-0000-4000-8000-0000000000a2', plant1, 'strip',
       'f0000000-0000-4000-8000-0000000000a1', 10.000, 100.00, 2.00 from fx;

-- Close the loop. The XOR constraint is satisfied -- A now has a parent and no
-- receipt -- which is precisely why no constraint catches this.
update public.lot
set parent_lot_id = 'f0000000-0000-4000-8000-0000000000a2',
    coil_receipt_id = null
where id = 'f0000000-0000-4000-8000-0000000000a1';

select throws_ok(
  $$ select * from fn.lot_ancestry('f0000000-0000-4000-8000-0000000000a2') $$,
  '22023',
  null,
  'ACCEPTANCE 6 fn.lot_ancestry raises on a parent cycle instead of hanging'
);

select throws_matching(
  $$ select * from fn.lot_ancestry('f0000000-0000-4000-8000-0000000000a2') $$,
  'is its own ancestor',
  'and names the corruption rather than reporting a plausible short chain'
);

select throws_ok(
  $$ select * from fn.lot_descendants('f0000000-0000-4000-8000-0000000000a1') $$,
  '22023',
  null,
  'ACCEPTANCE 6 fn.lot_descendants raises on the same cycle walking the other way'
);

-- Break the loop again so the depth-cap fixture below is not walking a cycle.
update public.lot
set parent_lot_id = null,
    coil_receipt_id = 'f0000000-0000-4000-8000-000000000001'
where id = 'f0000000-0000-4000-8000-0000000000a1';

-- The depth cap is the guard for a chain that is acyclic but absurd -- 64 is far
-- past the six stages this plant has.
do $$
declare
  v_parent uuid := 'f0000000-0000-4000-8000-0000000000a1';
  v_child  uuid;
  v_plant  uuid := (select id from public.plant where code = 'FSF-01');
begin
  for i in 1..70 loop
    insert into public.lot (plant_id, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
    values (v_plant, 'strip', v_parent, 1.000, 10.00, 1.00)
    returning id into v_child;
    v_parent := v_child;
  end loop;
  perform set_config('m08.deep_leaf', v_parent::text, true);
end $$;

select throws_ok(
  $$ select * from fn.lot_ancestry(current_setting('m08.deep_leaf')::uuid) $$,
  '54001',
  null,
  'ACCEPTANCE 6 a chain deeper than the cap raises rather than walking forever'
);

-- ===========================================================================
-- fn.move_lot
-- ===========================================================================

select lives_ok(
  format($$ select fn.move_lot('f0000000-0000-4000-8000-0000000000a1', '%s', 'Bay 4, rack 1') $$,
         (select machine_slt from fx)),
  'fn.move_lot walks a lot to another machine'
);

select is(
  (select current_machine_id from public.lot where id = 'f0000000-0000-4000-8000-0000000000a1'),
  (select machine_slt from fx),
  'and the lot is standing there afterwards'
);

select is(
  (select count(*)::int from public.audit_log
   where table_name = 'lot'
     and record_id = 'f0000000-0000-4000-8000-0000000000a1'
     and field_name = 'current_machine_id'),
  1,
  'and the move is in the audit log -- where a lot has stood is answerable after the fact'
);

select lives_ok(
  $$ select fn.move_lot('f0000000-0000-4000-8000-0000000000a1', null) $$,
  'a lot can be moved to the yard, which is a destination and not an omission'
);

select throws_ok(
  format($$ select fn.move_lot('f0000000-0000-4000-8000-000000000010', '%s') $$,
         (select machine_slt from fx)),
  '23514',
  null,
  'fn.move_lot refuses to move a consumed lot -- it is not on the floor any more'
);

select * from finish();
rollback;
