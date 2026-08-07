-- 0007_pipe_sku.test.sql  --  M06, pipe SKU master
--
-- The client's product range arrived as a photograph of a printed table with
-- four problems in it. These tests pin the decisions taken about each, so a
-- later "tidy-up" that reverses one fails loudly.

begin;
select plan(31);

-- ===========================================================================
-- ITEM 1 -- 17 usable sizes across 8 gauges, derived by calc.*
-- ===========================================================================

select is(
  (select count(*)::int from public.pipe_sku where is_current),
  136,
  '1. 136 current SKUs -- 17 usable sizes x 8 gauges'
);

select is(
  (select count(distinct size_label_mm)::int from public.pipe_sku where is_current),
  17,
  '1b. 17 distinct sizes (row 16, the L section, is absent)'
);

select is(
  (select count(*)::int from public.wall_gauge where is_active),
  8,
  '1c. 8 gauges seeded'
);

-- GUARD -- the set under test must not be empty.
-- An is_empty() over a filter that matches nothing reports success for having
-- had nothing to check. That is exactly what happened when M06 purged the
-- is_placeholder rows these assertions used to filter on: the drift check kept
-- passing while checking zero SKUs. Assert the population first.
select cmp_ok(
  (select count(*)::int from public.pipe_sku where is_current), '>', 0,
  'GUARD: there are current SKUs to check -- the assertions below are not vacuous'
);

-- The derived values must equal what calc.* returns for the stored dimensions.
-- This is what stops the seed and the formulas drifting: if calc.strip_width is
-- ever edited, every one of the 136 rows reports it.
select is_empty(
  $$ select code from public.pipe_sku
     where is_current
       and strip_width_mm
           is distinct from round(calc.strip_width(shape, od_mm, side_a_mm, side_b_mm, wall_mm), 2) $$,
  '1d. every strip_width_mm equals calc.strip_width for its own dimensions'
);

select is_empty(
  $$ select code from public.pipe_sku
     where is_current
       and kg_per_m
           is distinct from round(calc.kg_per_m(shape, od_mm, side_a_mm, side_b_mm, wall_mm), 4) $$,
  '1e. every kg_per_m equals calc.kg_per_m for its own dimensions'
);

-- 20 feet, not 6 metres. The 1.6% difference lands in every mill_output weight.
select is(
  (select count(*)::int from public.pipe_sku where is_current and cut_length_m <> 6.096),
  0,
  '1f. every SKU is 6.096 m -- 20 feet exactly, never 6.0'
);

select is(
  (select count(*)::int from public.pipe_sku where is_placeholder),
  0,
  '1g. the 0008 placeholder SKUs are purged'
);

-- ===========================================================================
-- ITEM 2 -- the L section is excluded, not invented around
-- ===========================================================================

select is_empty(
  $$ select code from public.pipe_sku
     where size_label_mm ilike '%L%' or code ilike '%L-%' $$,
  '2. no L-section SKU was seeded'
);

-- An l_section enum value would be the first step toward improvising a
-- developed-width formula for an open profile. SYSTEM_DESIGN §5 has none.
select is_empty(
  $$ select e.enumlabel::text from pg_enum e
     join pg_type t on t.oid = e.enumtypid
     where t.typname = 'pipe_shape' and e.enumlabel not in ('round','square','rectangular') $$,
  '2b. pipe_shape still has exactly three values -- no l_section was added'
);

-- ===========================================================================
-- ITEM 3 -- row 3 is a rectangle, whatever the printed table says
-- ===========================================================================

select is(
  (select distinct shape::text from public.pipe_sku where size_label_mm = '10 x 20'),
  'rectangular',
  '3. 10 x 20 is seeded rectangular -- the source marks it square, and it is not'
);

-- The 0007 constraint would have refused it as square anyway. Asserted so the
-- two defences are known to agree.
select throws_ok(
  $$ insert into public.pipe_sku
       (plant_id, code, shape, side_a_mm, side_b_mm, wall_mm, cut_length_m, strip_width_mm, kg_per_m)
     select id, 'SQ-BAD-10x20', 'square', 10, 20, 0.91, 6.096, 56.09, 0.3914
     from public.plant limit 1 $$,
  '23514', null,
  '3b. seeding 10 x 20 as square is rejected by pipe_sku_square_is_square'
);

-- ===========================================================================
-- ITEM 4 -- editing versions, it does not mutate
-- ===========================================================================

select lives_ok(
  $$ select fn.version_pipe_sku(
       (select id from public.pipe_sku where code = 'SQ-25x25-20G' and is_current),
       p_wall_mm := 1.626, p_gauge_code := '16') $$,
  '4. fn.version_pipe_sku runs'
);

select is(
  (select count(*)::int from public.pipe_sku where code = 'SQ-25x25-20G'),
  2,
  '4b. the SKU now has two rows'
);

-- The whole point: the old row keeps the values it was produced against.
select results_eq(
  $$ select version, is_current, wall_mm, strip_width_mm, kg_per_m
     from public.pipe_sku where code = 'SQ-25x25-20G' order by version $$,
  $$ values (1, false, 0.914::numeric(10,3), 96.07::numeric(10,2), 0.6800::numeric(12,4)),
            (2, true,  1.626::numeric(10,3), 93.01::numeric(10,2), 1.1577::numeric(12,4)) $$,
  '4c. v1 survives UNCHANGED and is retired; v2 is current with recomputed values'
);

-- Exactly one current version per code, enforced by a partial unique index.
select is_empty(
  $$ select code from public.pipe_sku where is_current
     group by plant_id, code having count(*) > 1 $$,
  '4d. no SKU code has two current versions'
);

select throws_ok(
  $$ select fn.version_pipe_sku(
       (select id from public.pipe_sku where code = 'SQ-25x25-20G' and version = 1),
       p_wall_mm := 1.219) $$,
  '22023', null,
  '4e. versioning a retired row is refused -- it would fork history'
);

-- ===========================================================================
-- ITEM 6 -- nothing computes from the inch or gauge label
-- ===========================================================================
--
-- Row 11 is the case that matters: 48 mm sold as "2 inch". 2 inch is 50.8 mm.
-- Anything deriving mm from the label widens the SKU by 2.8 mm and every strip
-- weight with it.

select is(
  (select distinct side_a_mm from public.pipe_sku where size_label_mm = '48 x 48'),
  48.00::numeric(10,2),
  '6. the "2 x 2 inch" SKU is 48 mm, not 50.8 -- mm is authoritative'
);

select is(
  (select distinct size_label_inch from public.pipe_sku where size_label_mm = '48 x 48'),
  '2 x 2',
  '6b. and it still carries the trade label the floor speaks'
);

-- Derived values must follow wall_mm, not the gauge code. Recomputing from
-- wall_mm alone reproduces them exactly, which it could not do if the label
-- were an input.
select is_empty(
  $$ select p.code from public.pipe_sku p
     join public.wall_gauge g on g.code = p.gauge_code
     where p.is_current and p.wall_mm is distinct from g.wall_mm $$,
  '6c. every SKU wall_mm matches its gauge row -- the label describes, never decides'
);

-- ===========================================================================
-- is_produced -- a hypothesis, and clearly bounded
-- ===========================================================================

select is(
  (select count(*)::int from public.pipe_sku where is_current and is_produced),
  32,
  'is_produced true for 4 highlighted sizes x 8 gauges = 32 rows'
);

select results_eq(
  $$ select distinct size_label_mm from public.pipe_sku
     where is_current and is_produced order by size_label_mm $$,
  $$ values ('20 x 20'), ('25 x 25'), ('38 x 38'), ('38 x 50') $$,
  'is_produced covers exactly the four highlighted sizes'
);

select is(
  (select count(*)::int from public.pipe_sku where is_current and price is not null),
  0,
  'price is left null -- the client supplies their own'
);

-- ===========================================================================
-- Structure
-- ===========================================================================

select has_table('public', 'wall_gauge', 'wall_gauge exists');
select has_column('public', 'pipe_sku', 'is_produced', 'pipe_sku.is_produced exists');
select has_column('public', 'pipe_sku', 'gauge_code', 'pipe_sku.gauge_code exists');
select col_is_null('public', 'pipe_sku', 'price', 'pipe_sku.price is nullable');

-- The gauge table must be replaceable without a migration, so it carries no
-- dependency beyond the FK.
select is(
  (select count(*)::int from public.wall_gauge where standard <> 'SWG'),
  0,
  'every seeded gauge is SWG -- inferred from the stated range, pending client confirmation'
);

-- The approved numeric(10,3) exception (0026). Asserted so a "tidy-up" back to
-- the M01 convention fails here rather than silently truncating SWG again.
select col_type_is('public', 'pipe_sku', 'wall_mm', 'numeric(10,3)',
  'pipe_sku.wall_mm is numeric(10,3) -- the approved exception for the one dimension that is multiplied');
select col_type_is('public', 'lot', 'width_mm', 'numeric(10,2)',
  'lot.width_mm is still numeric(10,2) -- the exception is wall only, not a general relaxation');
select is(
  (select wall_mm from public.wall_gauge where code = '16'),
  1.626::numeric(10,3),
  'SWG 16 is stored as 1.626, not truncated to 1.63');

select * from finish();
rollback;
