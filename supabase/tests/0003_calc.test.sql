-- 0003_calc.test.sql  --  M02, calculation engine
--
-- Three groups:
--   1. The SYSTEM_DESIGN §5 anchor case, exact values
--   2. The full chain, which must land on 316 pipes
--   3. Every guard rail, asserted to actually throw
--
-- DP-01 M02: "Any deviation is a failing build, not a rounding note."

begin;
select plan(60);

-- ===========================================================================
-- 1. Anchor case -- SYSTEM_DESIGN §5
-- ===========================================================================

select ok(
  abs(calc.coil_length(5000, 2.0, 1250) - 254.78) <= 0.01,
  'coil_length(5000, 2.0, 1250) = 254.78 m (+/-0.01), got ' ||
    round(calc.coil_length(5000, 2.0, 1250), 5)::text
);

select ok(
  abs(calc.strip_width('round', 50.8, null, null, 2.0) - 153.31) <= 0.01,
  'strip_width(round, 50.8, 2.0) = 153.31 mm (+/-0.01), got ' ||
    round(calc.strip_width('round', 50.8, null, null, 2.0), 5)::text
);

select is(
  calc.strips_per_coil(1250, 153.31, 10),
  8,
  'strips_per_coil(1250, 153.31, 10) = 8'
);

select ok(
  abs(calc.kg_per_m('round', 50.8, null, null, 2.0) - 2.4068) <= 0.0001,
  'kg_per_m(round, 50.8, 2.0) = 2.4068 (+/-0.0001), got ' ||
    round(calc.kg_per_m('round', 50.8, null, null, 2.0), 6)::text
);

-- ===========================================================================
-- 2. The full chain -- 316 pipes
-- ===========================================================================
--
--   5000 kg coil, 1250 x 2.0 mm
--     after 2% pickling loss           -> 4900 kg
--     8 strips x 153.31 mm             -> 1226.5 mm used
--     width_split(4900, 1250, 1226.5)  -> 4807.6 kg
--     side trim                        -> 92.4 kg
--     95% mill yield                   -> 4567.2 kg
--     / 2.4068 kg/m                    -> 1897.6 m
--     / 6 m                            -> 316 pipes
--
-- The intermediate figures in DP-01 are quoted to one decimal and carry ~0.2 kg
-- of rounding-path drift against exact arithmetic, so they are asserted at
-- +/-0.5. The piece count is asserted EXACTLY -- it is the number that matters,
-- and it is not marginal: the chain lands on 316.29, so it would take roughly a
-- 0.09% error to move it.

select results_eq(
  $$ with chain as (
       select 4900::numeric as after_pickling_kg,
              calc.strip_width('round', 50.8, null, null, 2.0) as strip_w,
              calc.kg_per_m('round', 50.8, null, null, 2.0) as kgm),
     sized as (select c.*, calc.strips_per_coil(1250, c.strip_w, 10) as strips from chain c),
     used  as (select s.*, (s.strips * s.strip_w) as used_mm from sized s),
     split as (select u.*, calc.width_split(u.after_pickling_kg, 1250, u.used_mm) as strip_kg from used u),
     fin   as (select sp.*, sp.strip_kg * 0.95 as mill_kg from split sp)
     select floor(mill_kg / kgm / 6)::int from fin $$,
  $$ values (316) $$,
  'THE ANCHOR: 5000 kg coil, 1250 x 2.0 mm -> 316 pipes'
);

select is(
  calc.strips_per_coil(1250, calc.strip_width('round', 50.8, null, null, 2.0), 10),
  8,
  '  chain: 8 strips across the coil'
);

select ok(
  abs((select 8 * calc.strip_width('round', 50.8, null, null, 2.0)) - 1226.5) <= 0.5,
  '  chain: 1226.5 mm of coil width used (+/-0.5)'
);

select ok(
  abs(calc.width_split(4900, 1250, 8 * calc.strip_width('round',50.8,null,null,2.0)) - 4807.6) <= 0.5,
  '  chain: strip weight 4807.6 kg (+/-0.5)'
);

select ok(
  abs((4900 - calc.width_split(4900, 1250, 8 * calc.strip_width('round',50.8,null,null,2.0))) - 92.4) <= 0.5,
  '  chain: side trim 92.4 kg (+/-0.5)'
);

select ok(
  abs(calc.width_split(4900, 1250, 8 * calc.strip_width('round',50.8,null,null,2.0)) * 0.95 - 4567.2) <= 0.5,
  '  chain: 95% mill yield = 4567.2 kg (+/-0.5)'
);

select ok(
  abs(
    calc.width_split(4900, 1250, 8 * calc.strip_width('round',50.8,null,null,2.0)) * 0.95
      / calc.kg_per_m('round', 50.8, null, null, 2.0)
    - 1897.6
  ) <= 0.5,
  '  chain: 1897.6 m of pipe (+/-0.5)'
);

-- ===========================================================================
-- 2b. Seeded pipe_sku values must match calc.* -- DP-01 M02 acceptance
-- ===========================================================================
--
-- GUARD -- the set under test must not be empty.
-- An is_empty() over a filter that matches nothing reports success for having
-- had nothing to check. That is exactly what happened when M06 purged the
-- is_placeholder rows these assertions used to filter on: the drift check kept
-- passing while checking zero SKUs. Assert the population first.
select cmp_ok(
  (select count(*)::int from public.pipe_sku where is_current), '>', 0,
  'GUARD: there are current SKUs to check -- the assertions below are not vacuous'
);

-- The five placeholder SKUs in 0008 carry hand-computed frozen values, because
-- the calc schema did not exist when they were seeded. This is the test that
-- stops the two definitions drifting: if a formula is ever edited, these fail.

select is_empty(
  $$ select code
     from public.pipe_sku
     where is_current
       and abs(strip_width_mm - calc.strip_width(shape, od_mm, side_a_mm, side_b_mm, wall_mm)) > 0.005 $$,
  'every current pipe_sku.strip_width_mm matches calc.strip_width (to its stored 2dp)'
);

select is_empty(
  $$ select code
     from public.pipe_sku
     where is_current
       and abs(kg_per_m - calc.kg_per_m(shape, od_mm, side_a_mm, side_b_mm, wall_mm)) > 0.00005 $$,
  'every current pipe_sku.kg_per_m matches calc.kg_per_m (to its stored 4dp)'
);

-- ===========================================================================
-- 3. NULL in -> NULL out
-- ===========================================================================
-- Never coalesced to zero: a missing width must not silently become a valid
-- calculation. Zero would make coil_length divide by zero, or width_split
-- return 0 kg, both of which look like answers.

select is(calc.coil_length(null, 2.0, 1250),  null::numeric, 'coil_length: null kg -> null');
select is(calc.coil_length(5000, null, 1250), null::numeric, 'coil_length: null thickness -> null');
select is(calc.coil_length(5000, 2.0, null),  null::numeric, 'coil_length: null width -> null');
select is(calc.width_split(null, 1250, 1200), null::numeric, 'width_split: null input -> null');
select is(calc.width_split(4900, null, 1200), null::numeric, 'width_split: null old width -> null');
select is(calc.width_split(4900, 1250, null), null::numeric, 'width_split: null new width -> null');
select is(calc.strip_width(null, 50.8, null, null, 2.0), null::numeric, 'strip_width: null shape -> null');
select is(calc.strip_width('round', null, null, null, 2.0), null::numeric, 'strip_width: null od -> null');
select is(calc.strip_width('round', 50.8, null, null, null), null::numeric, 'strip_width: null wall -> null');
select is(calc.strip_width('square', null, null, 25.0, 1.6), null::numeric, 'strip_width: null side_a -> null');
select is(calc.kg_per_m('round', null, null, null, 2.0), null::numeric, 'kg_per_m: null od -> null');
select is(calc.kg_per_m('rectangular', null, 50.0, null, 1.8), null::numeric, 'kg_per_m: null side_b -> null');
select is(calc.strips_per_coil(null, 153.31, 10), null::integer, 'strips_per_coil: null width -> null');
select is(calc.strips_per_coil(1250, null, 10),   null::integer, 'strips_per_coil: null strip width -> null');
select is(calc.strips_per_coil(1250, 153.31, null), null::integer, 'strips_per_coil: null edge trim -> null');
select is(calc.mill_output(null, 6.0, 2.4068), null::numeric, 'mill_output: null pieces -> null');
select is(calc.mill_output(316, null, 2.4068), null::numeric, 'mill_output: null cut length -> null');
select is(calc.mill_output(316, 6.0, null),    null::numeric, 'mill_output: null kg/m -> null');

-- ===========================================================================
-- 4. Guard rails -- every RAISE EXCEPTION must actually throw
-- ===========================================================================
-- DP-01 M02: "Untested guards are guards that don't work."

select throws_ok(
  $$ select calc.coil_length(5000, 0, 1250) $$, '22023', null,
  'coil_length rejects zero thickness');
select throws_ok(
  $$ select calc.coil_length(5000, -2.0, 1250) $$, '22023', null,
  'coil_length rejects negative thickness');
select throws_ok(
  $$ select calc.coil_length(5000, 2.0, 0) $$, '22023', null,
  'coil_length rejects zero width');
select throws_ok(
  $$ select calc.coil_length(-1, 2.0, 1250) $$, '22023', null,
  'coil_length rejects negative weight');

select throws_ok(
  $$ select calc.width_split(4900, 0, 1200) $$, '22023', null,
  'width_split rejects zero old width');
select throws_ok(
  $$ select calc.width_split(4900, 1250, 0) $$, '22023', null,
  'width_split rejects zero new width');
-- The one that matters: widening a coil would create mass from nothing.
select throws_ok(
  $$ select calc.width_split(4900, 1250, 1250.01) $$, '22023', null,
  'width_split rejects a new width wider than the old -- a cut cannot widen a coil');
select throws_ok(
  $$ select calc.width_split(-1, 1250, 1200) $$, '22023', null,
  'width_split rejects negative input weight');

select throws_ok(
  $$ select calc.strip_width('round', 50.8, null, null, 0) $$, '22023', null,
  'strip_width rejects zero wall');
select throws_ok(
  $$ select calc.strip_width('round', 0, null, null, 2.0) $$, '22023', null,
  'strip_width rejects zero od');
-- Two walls meeting at the centre leave no bore. Past that the formula still
-- returns a plausible number, which is exactly what makes it dangerous.
select throws_ok(
  $$ select calc.strip_width('round', 50.8, null, null, 25.4) $$, '22023', null,
  'strip_width rejects wall exactly at the radius');
select throws_ok(
  $$ select calc.strip_width('round', 50.8, null, null, 30.0) $$, '22023', null,
  'strip_width rejects wall beyond the radius');
select throws_ok(
  $$ select calc.strip_width('square', null, 25.0, 25.0, 12.5) $$, '22023', null,
  'strip_width rejects box wall at half the shortest side');
select throws_ok(
  $$ select calc.strip_width('rectangular', null, -50.0, 25.0, 1.8) $$, '22023', null,
  'strip_width rejects a negative side');

select throws_ok(
  $$ select calc.kg_per_m('round', 50.8, null, null, 25.4) $$, '22023', null,
  'kg_per_m rejects wall at the radius');
select throws_ok(
  $$ select calc.kg_per_m('round', 50.8, null, null, 0) $$, '22023', null,
  'kg_per_m rejects zero wall');
select throws_ok(
  $$ select calc.kg_per_m('square', null, 0, 25.0, 1.6) $$, '22023', null,
  'kg_per_m rejects a zero side');

select throws_ok(
  $$ select calc.strips_per_coil(0, 153.31, 10) $$, '22023', null,
  'strips_per_coil rejects zero coil width');
select throws_ok(
  $$ select calc.strips_per_coil(1250, 0, 10) $$, '22023', null,
  'strips_per_coil rejects zero strip width');
select throws_ok(
  $$ select calc.strips_per_coil(1250, 153.31, -1) $$, '22023', null,
  'strips_per_coil rejects negative edge trim');
select throws_ok(
  $$ select calc.strips_per_coil(1250, 1251, 10) $$, '22023', null,
  'strips_per_coil rejects a strip wider than the coil');
select throws_ok(
  $$ select calc.strips_per_coil(1250, 100, 1250) $$, '22023', null,
  'strips_per_coil rejects edge trim consuming the whole coil');

select throws_ok(
  $$ select calc.mill_output(-1, 6.0, 2.4068) $$, '22023', null,
  'mill_output rejects a negative piece count');
select throws_ok(
  $$ select calc.mill_output(316, 0, 2.4068) $$, '22023', null,
  'mill_output rejects zero cut length');
select throws_ok(
  $$ select calc.mill_output(316, 6.0, 0) $$, '22023', null,
  'mill_output rejects zero kg per metre');

-- Zero pieces is NOT an error: a shift that set up and produced nothing still
-- files a job card, and its inputs still have to balance against scrap.
select is(calc.mill_output(0, 6.0, 2.4068), 0::numeric,
  'mill_output(0 pieces) returns 0 -- a job that produced nothing is still a job');

-- ===========================================================================
-- 5. Function properties
-- ===========================================================================
-- IMMUTABLE is what lets these be used in generated columns, indexes and
-- CHECK constraints later. provolatile 'i' = immutable.
select is_empty(
  $$ select p.proname
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'calc' and p.provolatile <> 'i' $$,
  'every function in schema calc is IMMUTABLE'
);

-- Each must carry a COMMENT ON citing SYSTEM_DESIGN §5.
select is_empty(
  $$ select p.proname
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'calc'
       and coalesce(obj_description(p.oid, 'pg_proc'), '') = '' $$,
  'every function in schema calc has a COMMENT ON'
);

select * from finish();
rollback;
