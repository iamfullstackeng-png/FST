-- 0008_seed_reference.sql  --  M01, reference data
--
-- Reference data the system cannot function without: scrap categories, the
-- pickling tolerance bands, balance settings, and placeholder SKUs.
--
-- This is a MIGRATION rather than supabase/seed.sql because migrations run
-- before the seed file, and because these rows are configuration the
-- application depends on, not sample data. Operational sample rows (machines,
-- shifts, worker logins) stay in supabase/seed.sql.
--
-- Every insert is idempotent via ON CONFLICT DO NOTHING, so re-running against
-- a partially seeded database is safe.
--
-- Implements: DP-01 M01 (seed reference), SYSTEM_DESIGN §4, §8.

-- The default plant carries a fixed UUID so this migration and supabase/seed.sql
-- can both address it without a lookup. Multi-plant deployments add rows; they
-- never change this one's id.
do $$
declare
  v_plant_id constant uuid := '0f5e5f52-0000-4000-8000-000000000001';
begin

  -- -------------------------------------------------------------------------
  -- Plant
  -- -------------------------------------------------------------------------
  insert into public.plant (id, code, name)
  values (v_plant_id, 'FSF-01', 'Forest Steel Factory')
  on conflict (id) do nothing;

  -- -------------------------------------------------------------------------
  -- Balance settings
  -- -------------------------------------------------------------------------
  -- DP-01 M03: epsilon "default 0.5 kg, configurable per process". The NULL
  -- process_type row is the fallback used when a process has no explicit row.
  insert into public.balance_setting (plant_id, process_type, epsilon_kg, edge_trim_mm)
  values (v_plant_id, null, 0.500, 10.00)
  on conflict do nothing;

  -- -------------------------------------------------------------------------
  -- Scrap reasons -- all six processes, both labels mandatory
  -- -------------------------------------------------------------------------
  -- is_derived_only marks scrap the engine computes and writes itself (side
  -- trim, scale loss). Those never appear in the operator's manual picker:
  -- DP-01 M12, "Derived scrap is written automatically and marked is_derived --
  -- not typed."
  insert into public.scrap_reason (plant_id, code, label_en, label_ur, process_type, is_derived_only)
  values
    -- receipt
    (v_plant_id, 'REC-DAMAGE',  'Damaged on arrival',      'آمد پر نقصان',        'receipt',   false),
    (v_plant_id, 'REC-SHORT',   'Short weight received',   'وزن میں کمی',          'receipt',   false),

    -- hr_cutter -- width reduction, so side trim is the remainder
    (v_plant_id, 'HRC-TRIM',    'Side trim',               'سائیڈ ٹرم',            'hr_cutter', true),
    (v_plant_id, 'HRC-EDGE',    'Edge damage',             'کنارے کا نقصان',      'hr_cutter', false),
    (v_plant_id, 'HRC-SETUP',   'Setup scrap',             'سیٹ اپ ضیاع',          'hr_cutter', false),

    -- pickling -- weight only; no width change, no edge trim (DP-01 M11, Q-04)
    (v_plant_id, 'PKL-SCALE',   'Scale loss',              'اسکیل ضیاع',           'pickling',  true),
    (v_plant_id, 'PKL-OVER',    'Over-pickling',           'زیادہ پکلنگ',          'pickling',  false),
    (v_plant_id, 'PKL-SURFACE', 'Surface defect',          'سطح کا نقص',           'pickling',  false),

    -- rolling -- thickness change; crop and reject are weighed
    (v_plant_id, 'ROL-CROP',    'Crop end',                'سرا کٹائی',            'rolling',   false),
    (v_plant_id, 'ROL-REJECT',  'Rolled reject',           'رولنگ مسترد',          'rolling',   false),
    (v_plant_id, 'ROL-THICK',   'Thickness out of spec',   'موٹائی غلط',           'rolling',   false),

    -- slitting -- width to strips; side trim is the remainder
    (v_plant_id, 'SLT-TRIM',    'Side trim',               'سائیڈ ٹرم',            'slitting',  true),
    (v_plant_id, 'SLT-EDGE',    'Edge wave',               'کنارہ لہر',            'slitting',  false),
    (v_plant_id, 'SLT-SETUP',   'Setup scrap',             'سیٹ اپ ضیاع',          'slitting',  false),

    -- pipe_mill -- counts pieces, never weighs a bundle
    (v_plant_id, 'MIL-WELD',    'Weld reject',             'ویلڈ مسترد',           'pipe_mill', false),
    (v_plant_id, 'MIL-ENDCROP', 'End crop',                'سرا کٹائی',            'pipe_mill', false),
    (v_plant_id, 'MIL-SETUP',   'Mill setup scrap',        'مل سیٹ اپ ضیاع',      'pipe_mill', false),
    (v_plant_id, 'MIL-SHAPE',   'Shape or dimension reject','شکل یا پیمائش مسترد', 'pipe_mill', false)
  on conflict (plant_id, code) do nothing;

  -- -------------------------------------------------------------------------
  -- Pickling tolerance bands
  -- -------------------------------------------------------------------------
  -- DP-01 M01 specifies the acceptable loss band per rust condition:
  --     light     1.0 - 1.5 %
  --     moderate  1.5 - 2.5 %
  --     heavy     2.5 - 4.0 %
  --     any loss above 5%  ->  approval_required
  --
  -- Bands flag in BOTH directions. A suspiciously LOW pickling loss usually
  -- means weight-out was copied from weight-in, which is the single easiest way
  -- to fake a balanced job card -- so the low side is seeded explicitly rather
  -- than left to a function fallback. That makes the intent visible in the data
  -- and testable without reading fn.evaluate_tolerance.
  --
  -- Priority resolves overlap at band boundaries: the ok bands sit ABOVE the
  -- flag bands (20 > 10), so exactly 1.5% on a light coil reads ok rather than
  -- being caught by the high-side band that starts at the same number. The
  -- global >5% rule sits above everything at 100.
  insert into public.tolerance_rule
    (plant_id, process_type, condition_key, min_pct, max_pct, action, priority, note)
  values
    -- ok bands, per DP-01 M01
    (v_plant_id, 'pickling', 'light',    1.000, 1.500, 'ok',                20, 'Expected loss, light rust'),
    (v_plant_id, 'pickling', 'moderate', 1.500, 2.500, 'ok',                20, 'Expected loss, moderate rust'),
    (v_plant_id, 'pickling', 'heavy',    2.500, 4.000, 'ok',                20, 'Expected loss, heavy rust'),

    -- low side -- below the expected band. Weight-out copied from weight-in.
    (v_plant_id, 'pickling', 'light',    0.000, 1.000, 'reason_required',   10, 'Loss below expected -- check weight-out was actually weighed'),
    (v_plant_id, 'pickling', 'moderate', 0.000, 1.500, 'reason_required',   10, 'Loss below expected -- check weight-out was actually weighed'),
    (v_plant_id, 'pickling', 'heavy',    0.000, 2.500, 'reason_required',   10, 'Loss below expected -- check weight-out was actually weighed'),

    -- high side -- above the expected band but under the global approval floor
    (v_plant_id, 'pickling', 'light',    1.500, 5.000, 'reason_required',   10, 'Loss above expected for light rust'),
    (v_plant_id, 'pickling', 'moderate', 2.500, 5.000, 'reason_required',   10, 'Loss above expected for moderate rust'),
    (v_plant_id, 'pickling', 'heavy',    4.000, 5.000, 'reason_required',   10, 'Loss above expected for heavy rust'),

    -- global -- any pickling loss above 5% needs a supervisor, whatever the rust
    (v_plant_id, 'pickling', '*',        5.000, 999.000, 'approval_required', 100, 'Loss above 5% requires approval regardless of rust condition')
  on conflict (plant_id, process_type, condition_key, min_pct, max_pct, action) do nothing;

  -- -------------------------------------------------------------------------
  -- Placeholder pipe SKUs
  -- -------------------------------------------------------------------------
  -- The client's real SKU list has not arrived (DP-01 Q-07, blocking M06).
  -- These five exist so lots, job cards and reports have something to reference.
  -- All are flagged is_placeholder and purge in one statement:
  --
  --     delete from public.pipe_sku where is_placeholder;
  --
  -- strip_width_mm and kg_per_m are frozen at creation (SYSTEM_DESIGN §4).
  -- They are computed here from the §5 formulas rather than by calc.* because
  -- the calc schema does not exist until 0009 (M02). M02's pgTAP suite asserts
  -- these seeded values match calc.* output, which is what stops the two
  -- definitions drifting.
  --
  --   round:  strip = pi * (od - wall)           kg/m = (od - wall) * wall * 0.02466
  --   box:    strip = 2*(a + b) - 4.3 * wall     kg/m = 0.0157 * wall * (a + b - 2.86*wall)
  insert into public.pipe_sku
    (plant_id, code, shape, od_mm, side_a_mm, side_b_mm, wall_mm, cut_length_m,
     strip_width_mm, kg_per_m, is_placeholder)
  values
    -- The SYSTEM_DESIGN §5 validation case: 50.8 OD x 2.0 wall, 6 m.
    (v_plant_id, 'RND-050-20',    'round',       50.80, null,  null,  2.00, 6.000, 153.31, 2.4068, true),
    (v_plant_id, 'RND-025-16',    'round',       25.40, null,  null,  1.60, 6.000,  74.77, 0.9391, true),
    (v_plant_id, 'SQR-025-16',    'square',      null,  25.00, 25.00, 1.60, 6.000,  93.12, 1.1411, true),
    (v_plant_id, 'SQR-038-20',    'square',      null,  38.00, 38.00, 2.00, 6.000, 143.40, 2.2068, true),
    (v_plant_id, 'RCT-050x25-18', 'rectangular', null,  50.00, 25.00, 1.80, 6.000, 142.26, 1.9740, true)
  on conflict (plant_id, code, version) do nothing;

end $$;

comment on table public.tolerance_rule is
  'Tolerance bands per process and condition, flagging both directions. Seeded for pickling at 0008; other processes get bands at M11/M18. DP-01 M01, M03.';
