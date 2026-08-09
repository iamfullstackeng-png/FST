-- 0002_constraint_rejection.test.sql
--
-- DP-01 M01 acceptance: "Every FK and CHECK verified by a rejection test --
-- insert bad data, expect failure."
--
-- The premise of Layer 1 is that an offline client on a stale build cannot
-- write invalid data. A constraint that is declared but does not actually fire
-- gives that guarantee away silently, and nothing else in the system would
-- notice. Each test below inserts data that must be refused.

begin;
select plan(47);

-- Fixtures. Everything hangs off the seeded plant from migration 0008.
--
-- Named by CODE like every other row here. `limit 1` with no ORDER BY returns
-- whatever the heap scan reaches first, which is not the insertion order and
-- not stable: adding a second plant and then touching the first one's name --
-- an office user fixing a typo -- moves the original to the end of the heap and
-- silently repoints this fixture at the new plant. Measured on 2026-08-09: 57
-- assertions across three files failed from exactly that, and the message they
-- printed was about foreign keys.
create temporary table fx as
select
  (select id from public.plant  where code = 'FSF-01')                      as plant_id,
  (select id from public.supplier where name = 'Amreli Steels')             as supplier_id,
  (select id from public.steel_grade where code = 'CR-HR')                  as grade_id,
  (select id from public.machine where code = 'PKL-01')                     as machine_id,
  (select id from public.shift   where code = 'A')                          as shift_id,
  (select id from public.worker  where code = 'W-OPR-01')                   as worker_id,
  (select id from public.pipe_sku where code = 'RD-25.4-18G')               as sku_id,
  (select id from public.scrap_reason where code = 'PKL-SCALE')             as scrap_reason_id;

-- A valid coil receipt and root lot to hang the negative cases off.
insert into public.coil_receipt
  (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
   declared_kg, actual_kg, rust_condition)
select plant_id, supplier_id, grade_id, 'HEAT-TEST-001', 2.00, 1250.00,
       5000.000, 4950.000, 'light'
from fx;

insert into public.lot
  (plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm, status)
select f.plant_id, 'COIL-TEST-0001', 'coil', cr.id, 4950.000, 1250.00, 2.00, 'available'
from fx f, public.coil_receipt cr where cr.heat_no = 'HEAT-TEST-001';

-- A FIXED id, referenced explicitly below.
--
-- These negative cases used to hang their children off
-- `'00000002-0000-4000-8000-00000000000c'`, which is only this card while the
-- table holds nothing else. Load the demo plant and "limit 1" becomes an
-- approved card, fn.guard_child_of_approved refuses the insert for a reason
-- that has nothing to do with the constraint under test, and thirteen
-- assertions fail somewhere they are not looking.
--
-- Same family as a fixture built against a permissive validator: this one was
-- built against an empty database and encoded the emptiness.
--
-- The unqualified UPDATEs below were the worse half of it. `update job_card set
-- loss_kg = -1.000` with no WHERE rewrites EVERY card in the table; it only
-- ever tested a constraint because the table held exactly one row. With real
-- data it reaches an approved card, M03's immutability guard raises 42501
-- first, and the CHECK under test is never reached.
insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date)
select '00000002-0000-4000-8000-00000000000c', plant_id, 'pickling',
       machine_id, shift_id, worker_id, current_date from fx;

-- ===========================================================================
-- Weight CHECKs -- "Every weight column CHECK (value >= 0)"
-- ===========================================================================
-- A negative weight is how a mass balance gets faked: add a negative output
-- and any imbalance can be made to vanish.

select throws_ok(
  $$ insert into public.lot (plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm)
     select plant_id, 'COIL-NEG-001', 'coil', (select id from public.coil_receipt where heat_no='HEAT-TEST-001'), -1.000, 1250.00 from fx $$,
  '23514', null, 'lot.weight_kg rejects a negative weight');

select throws_ok(
  $$ insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
     select plant_id, '00000002-0000-4000-8000-00000000000c', (select id from public.lot where lot_code='COIL-TEST-0001'), -0.001 from fx $$,
  '23514', null, 'job_input.weight_kg rejects a negative weight');

select throws_ok(
  $$ insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
     select plant_id, '00000002-0000-4000-8000-00000000000c', (select id from public.lot where lot_code='COIL-TEST-0001'), -500.000 from fx $$,
  '23514', null, 'job_output.weight_kg rejects a negative weight');

select throws_ok(
  $$ insert into public.scrap_entry (plant_id, job_card_id, scrap_reason_id, weight_kg)
     select plant_id, '00000002-0000-4000-8000-00000000000c', scrap_reason_id, -10.000 from fx $$,
  '23514', null, 'scrap_entry.weight_kg rejects a negative weight');

select throws_ok(
  $$ update public.job_card set loss_kg = -1.000 where id = '00000002-0000-4000-8000-00000000000c' $$,
  '23514', null, 'job_card.loss_kg rejects a negative weight');

select throws_ok(
  $$ insert into public.coil_receipt (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm, declared_kg, actual_kg, rust_condition)
     select plant_id, supplier_id, grade_id, 'HEAT-NEG', 2.00, 1250.00, 5000.000, -1.000, 'light' from fx $$,
  '23514', null, 'coil_receipt.actual_kg rejects a negative weight');

select throws_ok(
  $$ insert into public.coil_receipt (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm, declared_kg, actual_kg, rust_condition)
     select plant_id, supplier_id, grade_id, 'HEAT-ZERO', 2.00, 1250.00, 0.000, 100.000, 'light' from fx $$,
  '23514', null, 'coil_receipt.declared_kg rejects zero -- variance_pct would divide by it');

select throws_ok(
  $$ insert into public.production_output (plant_id, job_card_id, sku_id, bundle_lot_id, piece_count, weight_kg)
     select plant_id, '00000002-0000-4000-8000-00000000000c', sku_id, (select id from public.lot where lot_code='COIL-TEST-0001'), 10, -1.000 from fx $$,
  '23514', null, 'production_output.weight_kg rejects a negative weight');

select throws_ok(
  $$ insert into public.production_output (plant_id, job_card_id, sku_id, bundle_lot_id, piece_count, weight_kg)
     select plant_id, '00000002-0000-4000-8000-00000000000c', sku_id, (select id from public.lot where lot_code='COIL-TEST-0001'), 0, 100.000 from fx $$,
  '23514', null, 'production_output.piece_count rejects zero pieces');

-- ===========================================================================
-- Dimension CHECKs
-- ===========================================================================

select throws_ok(
  $$ insert into public.coil_receipt (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm, declared_kg, actual_kg, rust_condition)
     select plant_id, supplier_id, grade_id, 'HEAT-T0', 0.00, 1250.00, 5000.000, 4950.000, 'light' from fx $$,
  '23514', null, 'coil_receipt.thickness_mm rejects zero -- coil_length would divide by it');

select throws_ok(
  $$ insert into public.coil_receipt (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm, declared_kg, actual_kg, rust_condition)
     select plant_id, supplier_id, grade_id, 'HEAT-W0', 2.00, 0.00, 5000.000, 4950.000, 'light' from fx $$,
  '23514', null, 'coil_receipt.width_mm rejects zero -- coil_length would divide by it');

select throws_ok(
  $$ insert into public.lot (plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm)
     select plant_id, 'COIL-W0', 'coil', (select id from public.coil_receipt where heat_no='HEAT-TEST-001'), 100.000, 0.00 from fx $$,
  '23514', null, 'lot.width_mm rejects zero');

-- ===========================================================================
-- lot -- genealogy and the width chain (SYSTEM_DESIGN §2)
-- ===========================================================================

select throws_ok(
  $$ update public.lot set parent_lot_id = id where lot_code = 'COIL-TEST-0001' $$,
  '23514', null, 'lot rejects being its own parent');

select throws_ok(
  $$ insert into public.lot (plant_id, lot_code, lot_type, weight_kg, width_mm)
     select plant_id, 'ORPHAN-001', 'coil', 100.000, 1250.00 from fx $$,
  '23514', null, 'a root lot with no parent must carry a coil_receipt_id -- genealogy cannot be orphaned');

-- §2 "Width chain -- critical": a coil or strip with no width is unreadable by
-- the next stage, so it must never be storable.
select throws_ok(
  $$ insert into public.lot (plant_id, lot_code, lot_type, coil_receipt_id, weight_kg)
     select plant_id, 'COIL-NOWIDTH', 'coil', (select id from public.coil_receipt where heat_no='HEAT-TEST-001'), 100.000 from fx $$,
  '23514', null, 'a coil lot without width_mm is rejected -- stale width fails loudly, not silently');

select throws_ok(
  $$ insert into public.lot (plant_id, lot_code, lot_type, parent_lot_id, weight_kg)
     select plant_id, 'STRIP-NOWIDTH', 'strip', (select id from public.lot where lot_code='COIL-TEST-0001'), 100.000 from fx $$,
  '23514', null, 'a strip lot without width_mm is rejected');

select throws_ok(
  $$ insert into public.lot (plant_id, lot_code, lot_type, parent_lot_id, weight_kg)
     select plant_id, 'BDL-NOPIECES', 'bundle', (select id from public.lot where lot_code='COIL-TEST-0001'), 100.000 from fx $$,
  '23514', null, 'a bundle lot without piece_count and sku_id is rejected');

select throws_ok(
  $$ insert into public.lot (plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm)
     select plant_id, 'COIL-TEST-0001', 'coil', (select id from public.coil_receipt where heat_no='HEAT-TEST-001'), 100.000, 1250.00 from fx $$,
  '23505', null, 'lot_code is unique -- a scanned QR must resolve to exactly one lot');

-- ===========================================================================
-- job_card
-- ===========================================================================

select throws_ok(
  $$ update public.job_card set status = 'approved' where id = '00000002-0000-4000-8000-00000000000c' $$,
  '23514', null, 'a job card cannot be approved without approved_by and approved_at');

select throws_ok(
  $$ update public.job_card set status = 'rejected' where id = '00000002-0000-4000-8000-00000000000c' $$,
  '23514', null, 'a job card cannot be rejected without a rejection_note');

select throws_ok(
  $$ update public.job_card set ended_at = started_at - interval '1 hour' where id = '00000002-0000-4000-8000-00000000000c' $$,
  '23514', null, 'job_card rejects ended_at before started_at');

select throws_ok(
  $$ insert into public.job_card (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, client_uuid)
     select plant_id, 'pickling', machine_id, shift_id, worker_id, current_date,
            (select client_uuid from public.job_card where id = '00000002-0000-4000-8000-00000000000c') from fx $$,
  '23505', null, 'job_card.client_uuid is unique -- a replayed offline push cannot create a second card');

-- ===========================================================================
-- Foreign keys -- every one must reject a dangling reference
-- ===========================================================================

select throws_ok(
  $$ insert into public.job_card (plant_id, process_type, machine_id, shift_id, worker_id, shift_date)
     select plant_id, 'pickling', '00000000-0000-4000-8000-ffffffffffff', shift_id, worker_id, current_date from fx $$,
  '23503', null, 'job_card.machine_id rejects a non-existent machine');

select throws_ok(
  $$ insert into public.job_card (plant_id, process_type, machine_id, shift_id, worker_id, shift_date)
     select plant_id, 'pickling', machine_id, '00000000-0000-4000-8000-ffffffffffff', worker_id, current_date from fx $$,
  '23503', null, 'job_card.shift_id rejects a non-existent shift');

select throws_ok(
  $$ insert into public.job_card (plant_id, process_type, machine_id, shift_id, worker_id, shift_date)
     select plant_id, 'pickling', machine_id, shift_id, '00000000-0000-4000-8000-ffffffffffff', current_date from fx $$,
  '23503', null, 'job_card.worker_id rejects a non-existent worker');

select throws_ok(
  $$ insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
     select plant_id, '00000000-0000-4000-8000-ffffffffffff', (select id from public.lot where lot_code='COIL-TEST-0001'), 100.000 from fx $$,
  '23503', null, 'job_input.job_card_id rejects a non-existent job card');

select throws_ok(
  $$ insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
     select plant_id, '00000002-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-ffffffffffff', 100.000 from fx $$,
  '23503', null, 'job_input.lot_id rejects a non-existent lot');

select throws_ok(
  $$ insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
     select plant_id, '00000002-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-ffffffffffff', 100.000 from fx $$,
  '23503', null, 'job_output.lot_id rejects a non-existent lot');

select throws_ok(
  $$ insert into public.scrap_entry (plant_id, job_card_id, scrap_reason_id, weight_kg)
     select plant_id, '00000002-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-ffffffffffff', 10.000 from fx $$,
  '23503', null, 'scrap_entry.scrap_reason_id rejects a non-existent reason');

select throws_ok(
  $$ insert into public.lot (plant_id, lot_code, lot_type, parent_lot_id, weight_kg, width_mm)
     select plant_id, 'STRIP-BADPARENT', 'strip', '00000000-0000-4000-8000-ffffffffffff', 100.000, 150.00 from fx $$,
  '23503', null, 'lot.parent_lot_id rejects a non-existent parent');

select throws_ok(
  $$ insert into public.coil_receipt (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm, declared_kg, actual_kg, rust_condition)
     select plant_id, '00000000-0000-4000-8000-ffffffffffff', grade_id, 'HEAT-BADSUP', 2.00, 1250.00, 5000.000, 4950.000, 'light' from fx $$,
  '23503', null, 'coil_receipt.supplier_id rejects a non-existent supplier');

select throws_ok(
  $$ insert into public.quality_check (plant_id, job_card_id, check_type, measured_value, spec_value, tolerance_pct, passed)
     select plant_id, '00000000-0000-4000-8000-ffffffffffff', 'thickness', 2.0, 2.0, 5.0, true from fx $$,
  '23503', null, 'quality_check.job_card_id rejects a non-existent job card');

select throws_ok(
  $$ insert into public.production_output (plant_id, job_card_id, sku_id, bundle_lot_id, piece_count, weight_kg)
     select plant_id, '00000002-0000-4000-8000-00000000000c', '00000000-0000-4000-8000-ffffffffffff', (select id from public.lot where lot_code='COIL-TEST-0001'), 10, 100.000 from fx $$,
  '23503', null, 'production_output.sku_id rejects a non-existent SKU');

-- ON DELETE RESTRICT actually restricts: a referenced row cannot be deleted.
-- SYSTEM_DESIGN §4, "No hard deletes anywhere."
select throws_ok(
  $$ delete from public.machine where code = 'PKL-01' $$,
  '23503', null, 'a machine referenced by a job card cannot be deleted -- RESTRICT, not CASCADE');

select throws_ok(
  $$ delete from public.coil_receipt where heat_no = 'HEAT-TEST-001' $$,
  '23503', null, 'a coil receipt referenced by a lot cannot be deleted');

-- ===========================================================================
-- pipe_sku -- shape/dimension coherence
-- ===========================================================================
-- A round SKU carrying side_a would feed the wrong branch of calc.strip_width
-- and produce a plausible but wrong strip width, with no error raised.

select throws_ok(
  $$ insert into public.pipe_sku (plant_id, code, shape, od_mm, side_a_mm, side_b_mm, wall_mm, cut_length_m, strip_width_mm, kg_per_m)
     select plant_id, 'BAD-ROUND-1', 'round', 50.80, 25.00, 25.00, 2.00, 6.000, 153.31, 2.4068 from fx $$,
  '23514', null, 'a round SKU rejects side_a_mm/side_b_mm');

select throws_ok(
  $$ insert into public.pipe_sku (plant_id, code, shape, od_mm, wall_mm, cut_length_m, strip_width_mm, kg_per_m)
     select plant_id, 'BAD-ROUND-2', 'round', null, 2.00, 6.000, 153.31, 2.4068 from fx $$,
  '23514', null, 'a round SKU requires od_mm');

select throws_ok(
  $$ insert into public.pipe_sku (plant_id, code, shape, side_a_mm, side_b_mm, wall_mm, cut_length_m, strip_width_mm, kg_per_m)
     select plant_id, 'BAD-SQ-1', 'square', 25.00, 30.00, 1.60, 6.000, 93.12, 1.1411 from fx $$,
  '23514', null, 'a square SKU with unequal sides is rejected');

select throws_ok(
  $$ insert into public.pipe_sku (plant_id, code, shape, od_mm, wall_mm, cut_length_m, strip_width_mm, kg_per_m)
     select plant_id, 'BAD-WALL', 'round', 50.80, 30.00, 6.000, 153.31, 2.4068 from fx $$,
  '23514', null, 'a wall thicker than half the OD is rejected -- strip width would go negative');

select throws_ok(
  $$ insert into public.pipe_sku (plant_id, code, shape, od_mm, wall_mm, cut_length_m, strip_width_mm, kg_per_m)
     select plant_id, 'BAD-KGM', 'round', 50.80, 2.00, 6.000, 153.31, 0.0000 from fx $$,
  '23514', null, 'pipe_sku.kg_per_m rejects zero');

-- Only one current version per SKU code, so "the current SKU" is never ambiguous.
select throws_ok(
  $$ insert into public.pipe_sku (plant_id, code, shape, od_mm, wall_mm, cut_length_m, version, is_current, strip_width_mm, kg_per_m)
     select plant_id, 'RD-25.4-18G', 'round', 25.40, 1.219, 6.096, 2, true, 75.97, 0.7269 from fx $$,
  '23505', null, 'a second is_current version of the same SKU code is rejected');

-- ===========================================================================
-- Mandatory Urdu labels -- SYSTEM_DESIGN §8 principle 4
-- ===========================================================================

select throws_ok(
  $$ insert into public.scrap_reason (plant_id, code, label_en, label_ur, process_type)
     select plant_id, 'NO-URDU', 'Test reason', '   ', 'pickling' from fx $$,
  '23514', null, 'scrap_reason rejects a blank Urdu label -- Urdu is not an afterthought');

select throws_ok(
  $$ insert into public.machine (plant_id, code, name_en, name_ur, process_type)
     select plant_id, 'NO-URDU-M', 'Test machine', '', 'pickling' from fx $$,
  '23514', null, 'machine rejects a blank Urdu name');

-- ===========================================================================
-- worker -- PIN handling (SYSTEM_DESIGN §6)
-- ===========================================================================

select throws_ok(
  $$ insert into public.worker (plant_id, code, full_name, role, pin_hash, machine_id)
     select plant_id, 'W-PLAIN', 'Plaintext PIN', 'operator', '123456', machine_id from fx $$,
  '23514', null, 'worker rejects a plaintext PIN -- only a bcrypt hash is storable');

select throws_ok(
  $$ insert into public.worker (plant_id, code, full_name, role, machine_id)
     select plant_id, 'W-NOCRED', 'No credential', 'operator', machine_id from fx $$,
  '23514', null, 'an operator without a PIN or badge is rejected');

select throws_ok(
  $$ insert into public.worker (plant_id, code, full_name, role, pin_hash)
     select plant_id, 'W-NOMACHINE', 'No machine', 'operator', '$2a$06$abcdefghijklmnopqrstuv' from fx $$,
  '23514', null, 'an operator without a machine is rejected -- RLS would have nothing to scope to');

-- ===========================================================================
-- tolerance_rule
-- ===========================================================================

select throws_ok(
  $$ insert into public.tolerance_rule (plant_id, process_type, condition_key, min_pct, max_pct, action)
     select plant_id, 'pickling', 'light', 5.000, 1.000, 'ok' from fx $$,
  '23514', null, 'a tolerance band with max below min is rejected');

select * from finish();
rollback;
