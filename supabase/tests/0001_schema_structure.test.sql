-- 0001_schema_structure.test.sql
--
-- Structural assertions for M01: the tables, columns, types, indexes and
-- conventions DP-01 M01 requires. A column that quietly became double
-- precision, or an FK that quietly became ON DELETE CASCADE, is exactly the
-- kind of regression this catches.

begin;
select plan(74);

-- ---------------------------------------------------------------------------
-- Tables exist
-- ---------------------------------------------------------------------------
select has_table('public', 'supplier',          'supplier exists');
select has_table('public', 'steel_grade',       'steel_grade exists');
select has_table('public', 'pipe_sku',          'pipe_sku exists');
select has_table('public', 'scrap_reason',      'scrap_reason exists');
select has_table('public', 'tolerance_rule',    'tolerance_rule exists');
select has_table('public', 'coil_receipt',      'coil_receipt exists');
select has_table('public', 'lot',               'lot exists');
select has_table('public', 'job_card',          'job_card exists');
select has_table('public', 'job_input',         'job_input exists');
select has_table('public', 'job_output',        'job_output exists');
select has_table('public', 'scrap_entry',       'scrap_entry exists');
select has_table('public', 'quality_check',     'quality_check exists');
select has_table('public', 'production_output', 'production_output exists');

-- ---------------------------------------------------------------------------
-- Units and precision -- SYSTEM_DESIGN §4, DP-01 M01
-- ---------------------------------------------------------------------------
-- "Weights numeric(12,3) kg. Dimensions numeric(10,2) mm. Never floats."
-- A float here would make the epsilon comparison in fn.assert_balance
-- non-deterministic, which is the one thing the whole system rests on.
select col_type_is('public', 'lot',               'weight_kg', 'numeric(12,3)', 'lot.weight_kg is numeric(12,3)');
select col_type_is('public', 'job_input',         'weight_kg', 'numeric(12,3)', 'job_input.weight_kg is numeric(12,3)');
select col_type_is('public', 'job_output',        'weight_kg', 'numeric(12,3)', 'job_output.weight_kg is numeric(12,3)');
select col_type_is('public', 'scrap_entry',       'weight_kg', 'numeric(12,3)', 'scrap_entry.weight_kg is numeric(12,3)');
select col_type_is('public', 'job_card',          'loss_kg',   'numeric(12,3)', 'job_card.loss_kg is numeric(12,3)');
select col_type_is('public', 'production_output', 'weight_kg', 'numeric(12,3)', 'production_output.weight_kg is numeric(12,3)');
select col_type_is('public', 'coil_receipt',      'declared_kg', 'numeric(12,3)', 'coil_receipt.declared_kg is numeric(12,3)');
select col_type_is('public', 'coil_receipt',      'actual_kg',   'numeric(12,3)', 'coil_receipt.actual_kg is numeric(12,3)');

select col_type_is('public', 'lot',          'width_mm',     'numeric(10,2)', 'lot.width_mm is numeric(10,2)');
select col_type_is('public', 'lot',          'thickness_mm', 'numeric(10,2)', 'lot.thickness_mm is numeric(10,2)');
select col_type_is('public', 'coil_receipt', 'width_mm',     'numeric(10,2)', 'coil_receipt.width_mm is numeric(10,2)');
-- APPROVED EXCEPTION (0022): wall is numeric(10,3), not the numeric(10,2) every
-- other dimension uses. It appears in every §5 formula and is multiplied within
-- them, and its whole range is 0.6-1.6 mm, so a hundredth is ~1% of the value.
-- Coil and strip widths above stay at (10,2) -- this is not a general
-- relaxation, and the assertions on lot.width_mm hold it to that.
select col_type_is('public', 'pipe_sku',     'wall_mm',      'numeric(10,3)', 'pipe_sku.wall_mm is numeric(10,3) -- approved exception, see 0022');

select col_type_is('public', 'lot',      'length_m',     'numeric(10,3)', 'lot.length_m is numeric(10,3)');
select col_type_is('public', 'pipe_sku', 'cut_length_m', 'numeric(10,3)', 'pipe_sku.cut_length_m is numeric(10,3)');

-- No float or double precision anywhere in the schema.
select is_empty(
  $$ select c.relname || '.' || a.attname
     from pg_attribute a
     join pg_class c on c.oid = a.attrelid
     join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and a.attnum > 0 and not a.attisdropped
       and format_type(a.atttypid, null) in ('real', 'double precision') $$,
  'no float or double precision column exists anywhere in public'
);

-- ---------------------------------------------------------------------------
-- Conventions on every table
-- ---------------------------------------------------------------------------
-- id / created_at / updated_at / created_by on every M01 table.
select is_empty(
  $$ select c.relname
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and c.relname in ('supplier','steel_grade','pipe_sku','scrap_reason','tolerance_rule',
                         'coil_receipt','lot','job_card','job_input','job_output',
                         'scrap_entry','quality_check','production_output')
       and not exists (
         select 1 from pg_attribute a
         where a.attrelid = c.oid and a.attname = 'created_at' and not a.attisdropped) $$,
  'every M01 table has created_at'
);

select is_empty(
  $$ select c.relname
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and c.relname in ('supplier','steel_grade','pipe_sku','scrap_reason','tolerance_rule',
                         'coil_receipt','lot','job_card','job_input','job_output',
                         'scrap_entry','quality_check','production_output')
       and not exists (
         select 1 from pg_attribute a
         where a.attrelid = c.oid and a.attname = 'plant_id' and not a.attisdropped) $$,
  'every M01 table has plant_id'
);

-- updated_at is maintained by trigger, not the application. A table missing the
-- trigger would silently keep a stale updated_at forever.
select is_empty(
  $$ select c.relname
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r'
       and c.relname in ('supplier','steel_grade','pipe_sku','scrap_reason','tolerance_rule',
                         'coil_receipt','lot','job_card','job_input','job_output',
                         'scrap_entry','quality_check','production_output')
       and not exists (
         select 1 from pg_trigger t
         where t.tgrelid = c.oid and t.tgname = 'trg_set_updated_at' and not t.tgisinternal) $$,
  'every M01 table has the updated_at trigger'
);

-- "NO ON DELETE CASCADE anywhere. Use ON DELETE RESTRICT." confdeltype 'c' is
-- CASCADE, 'n' is SET NULL, 'a' is NO ACTION.
select is_empty(
  $$ select conrelid::regclass::text || '.' || conname
     from pg_constraint
     where contype = 'f'
       and connamespace = 'public'::regnamespace
       and confdeltype <> 'r' $$,
  'every foreign key in public is ON DELETE RESTRICT -- no CASCADE, no SET NULL'
);

-- ---------------------------------------------------------------------------
-- Indexes required by DP-01 M01
-- ---------------------------------------------------------------------------
select has_index('public', 'lot',      'lot_parent_idx',            'lot(parent_lot_id) indexed');
select has_index('public', 'lot',      'lot_status_plant_idx',      'lot(status, plant_id) indexed');
select has_index('public', 'lot',      'lot_code_idx',              'lot(lot_code) indexed');
select has_index('public', 'job_card', 'job_card_machine_shift_idx','job_card(machine_id, shift_date) indexed');
select has_index('public', 'job_card', 'job_card_status_idx',       'job_card(status) indexed');
select has_index('public', 'job_card', 'job_card_client_uuid_key',  'job_card(client_uuid) indexed');
select has_index('public', 'job_input','job_input_lot_idx',         'job_input(lot_id) indexed');
select has_index('public', 'job_output','job_output_lot_idx',       'job_output(lot_id) indexed');

-- client_uuid must be UNIQUE -- it is the idempotency key the offline outbox
-- upserts on. Without uniqueness a replayed push creates a second job card.
select is(
  (select indisunique from pg_index where indexrelid = 'public.job_card_client_uuid_key'::regclass),
  true,
  'job_card(client_uuid) index is UNIQUE -- offline retries are idempotent'
);

-- ---------------------------------------------------------------------------
-- Self-referencing genealogy FK -- SYSTEM_DESIGN §4
-- ---------------------------------------------------------------------------
select has_column('public', 'lot', 'parent_lot_id', 'lot.parent_lot_id exists');
select fk_ok('public', 'lot', 'parent_lot_id', 'public', 'lot', 'id',
             'lot.parent_lot_id is a self-referencing FK -- genealogy');

-- ---------------------------------------------------------------------------
-- Phase 2-4 provisions -- DP-01 "Three columns to add now, leave null"
-- ---------------------------------------------------------------------------
select has_column('public', 'lot',      'cost_per_kg',   'lot.cost_per_kg present for Phase 3 valuation (M22)');
select has_column('public', 'job_card', 'work_order_id', 'job_card.work_order_id present for Phase 2 work orders (M24)');
select col_is_null('public', 'lot',      'cost_per_kg',   'lot.cost_per_kg is nullable');
select col_is_null('public', 'job_card', 'work_order_id', 'job_card.work_order_id is nullable');

-- ---------------------------------------------------------------------------
-- Shift-based reporting -- SYSTEM_DESIGN §4
-- ---------------------------------------------------------------------------
select col_type_is('public', 'job_card', 'shift_date', 'date',
                   'job_card.shift_date is a DATE -- the shift business day, not a timestamp');
select col_not_null('public', 'job_card', 'shift_id',   'job_card.shift_id is mandatory');
select col_not_null('public', 'job_card', 'shift_date', 'job_card.shift_date is mandatory');
select fk_ok('public', 'job_card', 'shift_id', 'public', 'shift', 'id',
             'job_card references shift');

-- ---------------------------------------------------------------------------
-- Generated columns
-- ---------------------------------------------------------------------------
select is(
  (select attgenerated from pg_attribute
   where attrelid = 'public.coil_receipt'::regclass and attname = 'variance_pct'),
  's',
  'coil_receipt.variance_pct is a stored generated column -- cannot disagree with its inputs'
);
select is(
  (select attgenerated from pg_attribute
   where attrelid = 'public.shift'::regclass and attname = 'crosses_midnight'),
  's',
  'shift.crosses_midnight is generated -- a night shift cannot be mislabelled'
);

-- pipe_sku's frozen values must NOT be generated: SYSTEM_DESIGN §4 requires
-- them frozen at creation so historic job cards keep what they were produced
-- against. A generated column would silently rewrite history if a formula
-- were ever corrected.
select is(
  (select attgenerated from pg_attribute
   where attrelid = 'public.pipe_sku'::regclass and attname = 'kg_per_m'),
  '',
  'pipe_sku.kg_per_m is a plain column -- frozen at creation, never recomputed'
);
select is(
  (select attgenerated from pg_attribute
   where attrelid = 'public.pipe_sku'::regclass and attname = 'strip_width_mm'),
  '',
  'pipe_sku.strip_width_mm is a plain column -- frozen at creation'
);

-- ---------------------------------------------------------------------------
-- RLS enabled everywhere -- SYSTEM_DESIGN §6
-- ---------------------------------------------------------------------------
select is_empty(
  $$ select c.relname
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity $$,
  'RLS is enabled on every table in public, no exceptions'
);

-- ---------------------------------------------------------------------------
-- Enums -- SYSTEM_DESIGN §2, §4, §6
-- ---------------------------------------------------------------------------
select has_type('public', 'process_type',     'process_type enum exists');
select has_type('public', 'lot_type',         'lot_type enum exists');
select has_type('public', 'lot_status',       'lot_status enum exists');
select has_type('public', 'job_card_status',  'job_card_status enum exists');
select has_type('public', 'user_role',        'user_role enum exists');
select has_type('public', 'rust_condition',   'rust_condition enum exists');
select has_type('public', 'pipe_shape',       'pipe_shape enum exists');
select has_type('public', 'tolerance_action', 'tolerance_action enum exists');

select enum_has_labels('public', 'process_type',
  array['receipt','hr_cutter','pickling','rolling','slitting','pipe_mill'],
  'process_type carries the six stages in physical order');
select enum_has_labels('public', 'lot_type',
  array['coil','strip','bundle'], 'lot_type labels');
select enum_has_labels('public', 'lot_status',
  array['available','in_process','consumed','scrapped'], 'lot_status labels');
select enum_has_labels('public', 'job_card_status',
  array['draft','pending_approval','approved','rejected'], 'job_card_status labels');
select enum_has_labels('public', 'user_role',
  array['owner','office','supervisor','operator'], 'user_role labels');
select enum_has_labels('public', 'rust_condition',
  array['light','moderate','heavy'], 'rust_condition labels');
select enum_has_labels('public', 'pipe_shape',
  array['round','square','rectangular'], 'pipe_shape labels');
select enum_has_labels('public', 'tolerance_action',
  array['ok','reason_required','approval_required'],
  'tolerance_action labels in severity order');

-- ---------------------------------------------------------------------------
-- Audit log is append-only -- SYSTEM_DESIGN §4
-- ---------------------------------------------------------------------------
select has_table('public', 'audit_log', 'audit_log exists');
select is(
  (select count(*)::int from pg_rewrite
   where ev_class = 'public.audit_log'::regclass and rulename in ('audit_log_no_update','audit_log_no_delete')),
  2,
  'audit_log carries DO INSTEAD NOTHING rules for UPDATE and DELETE'
);

select * from finish();
rollback;
