-- 0004_balance.test.sql  --  M03 Part D, THE HARD GATE
--
-- SYSTEM_DESIGN §1: "If a job card doesn't balance, it cannot close."
--
-- Every module above M03 inherits whatever holds here. A failure in tests 1-6
-- is a stop, not a bug to note: if the balance can be bypassed, then every
-- future feature, migration script and well-meaning hotfix is a hole.
--
-- HOW AN "UNBALANCED CARD" IS BUILT HERE, and why it is not the obvious thing:
-- fn.derive_outputs writes the physical residual as derived scrap, so a card
-- with 5000 kg in and 4000 kg out is NOT unbalanced -- it is a card with a 20%
-- scale loss, which the tolerance engine routes to approval. That is correct
-- behaviour. A genuinely unbalanced card is one whose loss_kg contradicts its
-- weights, which is what a stale client sending its own arithmetic produces.

begin;
select plan(56);

-- ===========================================================================
-- Fixtures
-- ===========================================================================

create temporary table fx as
select
  (select id from public.plant limit 1)                          as plant_id,
  (select id from public.supplier where name = 'Amreli Steels')  as supplier_id,
  (select id from public.steel_grade where code = 'CR-HR')       as grade_id,
  (select id from public.shift where code = 'A')                 as shift_id,
  (select id from public.worker where code = 'W-OPR-01')         as worker_id,
  (select id from public.worker where code = 'W-SUP-01')         as supervisor_id,
  (select id from public.machine where code = 'PKL-01')          as pkl_machine,
  (select id from public.machine where code = 'HRC-01')          as hrc_machine,
  (select id from public.machine where code = 'SLT-01')          as slt_machine,
  (select id from public.machine where code = 'ROL-01')          as rol_machine,
  (select id from public.machine where code = 'MIL-01')          as mil_machine,
  (select id from public.pipe_sku where code = 'RD-25.4-18G')    as sku_id;

-- Named card ids. `order by created_at desc limit 1` would be non-deterministic
-- here: every row in one transaction shares now(), so the ordering is arbitrary.
create temporary table cards (name text primary key, id uuid not null);

grant select on fx to public;
grant select on cards to public;

-- Root coils. Light rust for the ordinary cases, heavy for the band cases.
insert into public.coil_receipt
  (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
   declared_kg, actual_kg, rust_condition)
select plant_id, supplier_id, grade_id, 'HEAT-M03-LGT', 2.00, 1250.00,
       5000.000, 5000.000, 'light' from fx;

insert into public.lot
  (plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm, status)
select f.plant_id, 'COIL-M03-LGT', 'coil', cr.id, 5000.000, 1250.00, 2.00, 'available'
from fx f, public.coil_receipt cr where cr.heat_no = 'HEAT-M03-LGT';

-- Builds a pickling card and records its id under a name.
create or replace function pg_temp.make_pickling(
  p_name text, p_in_kg numeric, p_out_kg numeric, p_loss numeric
) returns uuid language plpgsql as $$
declare v_card uuid; v_out uuid; f record; v_in uuid;
begin
  select * into f from fx;
  select id into v_in from public.lot where lot_code = 'COIL-M03-LGT';

  insert into public.job_card
    (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
  values (f.plant_id, 'pickling', f.pkl_machine, f.shift_id, f.worker_id, current_date, p_loss)
  returning id into v_card;

  insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
  values (f.plant_id, v_card, v_in, p_in_kg);

  insert into public.lot
    (plant_id, lot_code, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
  values (f.plant_id, p_name || '-OUT', 'coil', v_in, p_out_kg, 1250.00, 2.00)
  returning id into v_out;

  insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
  values (f.plant_id, v_card, v_out, p_out_kg);

  insert into cards values (p_name, v_card);
  return v_card;
end;
$$;

-- ===========================================================================
-- 1-6. UNBYPASSABILITY -- the ones that matter most
-- ===========================================================================

-- UNBAL: 5000 in, 4900 out. Derivation writes 100 kg of scale loss, so the
-- scrap side is already complete -- and the card also claims 500 kg of
-- unexplained loss. 5000 vs 4900 + 100 + 500 = 5500. 500 kg short on the input
-- side, which is a client doing its own arithmetic and getting it wrong.
select lives_ok(
  $$ select pg_temp.make_pickling('UNBAL', 5000.000, 4900.000, 500.000) $$,
  '1a. an unbalanced card can be CREATED -- recording reality is never blocked'
);

select throws_ok(
  $$ update public.job_card set status = 'approved',
       approved_by = (select supervisor_id from fx), approved_at = now()
     where id = (select id from cards where name = 'UNBAL') $$,
  '23514', null,
  '1. TEST 1 -- an unbalanced card cannot reach approved by a normal UPDATE'
);

-- 2. Same, as service_role. The gate is a trigger, not a policy, so BYPASSRLS
--    buys nothing. service_role also cannot switch it off: ALTER TABLE ...
--    DISABLE TRIGGER needs table ownership, which it does not have.
set local role service_role;

select throws_ok(
  $$ update public.job_card set status = 'approved',
       approved_by = (select supervisor_id from fx), approved_at = now()
     where id = (select id from cards where name = 'UNBAL') $$,
  '23514', null,
  '2. TEST 2 -- an unbalanced card cannot reach approved as service_role'
);

select throws_ok(
  $$ alter table public.job_card disable trigger trg_job_card_status $$,
  '42501', null,
  '2b. service_role cannot disable the balance trigger -- it does not own the table'
);

reset role;

-- 3. Not via a CTE-wrapped UPDATE. A BEFORE ROW trigger fires per affected row
--    per statement, so wrapping changes nothing -- asserted rather than assumed.
select throws_ok(
  $$ with bump as (
       update public.job_card set status = 'pending_approval'
       where id = (select id from cards where name = 'UNBAL')
       returning id
     )
     update public.job_card set status = 'approved',
       approved_by = (select supervisor_id from fx), approved_at = now()
     where id in (select id from bump) $$,
  '23514', null,
  '3a. TEST 3 -- a CTE-wrapped UPDATE cannot smuggle an unbalanced card through'
);

select throws_ok(
  $$ update public.job_card set status = 'pending_approval'
     where id = (select id from cards where name = 'UNBAL') $$,
  '23514', null,
  '3b. even the first hop, draft -> pending_approval, is gated'
);

select is(
  (select status from public.job_card where id = (select id from cards where name = 'UNBAL')),
  'draft'::job_card_status,
  '3c. after every attempt the unbalanced card is still draft -- nothing leaked through'
);

-- A balanced card: 5000 in, 4900 out, 100 kg derived scale loss, no unexplained
-- loss. 2% on a light-rust coil is reason_required, not approval_required, so
-- it is allowed to reach approved.
select lives_ok(
  $$ select pg_temp.make_pickling('GOOD', 5000.000, 4900.000, 0.000) $$,
  '4a. a balanced pickling card is created'
);

select lives_ok(
  $$ update public.job_card set status = 'approved',
       approved_by = (select supervisor_id from fx), approved_at = now()
     where id = (select id from cards where name = 'GOOD') $$,
  '4b. a BALANCED card reaches approved -- the gate is not simply refusing everything'
);

select is(
  (select status from public.job_card where id = (select id from cards where name = 'GOOD')),
  'approved'::job_card_status,
  '4b2. and it really is approved'
);

-- 4. An approved card is immutable.
select throws_ok(
  $$ update public.job_card set loss_kg = 999
     where id = (select id from cards where name = 'GOOD') $$,
  '42501', null,
  '4. TEST 4 -- an approved card cannot be UPDATEd without fn.reopen_job_card'
);

select throws_ok(
  $$ update public.job_card set status = 'draft'
     where id = (select id from cards where name = 'GOOD') $$,
  '42501', null,
  '4c. an approved card cannot be pushed back to draft directly'
);

set local role service_role;
select throws_ok(
  $$ update public.job_card set loss_kg = 999
     where id = (select id from cards where name = 'GOOD') $$,
  '42501', null,
  '4d. not even as service_role'
);
reset role;

select throws_ok(
  $$ select fn.reopen_job_card((select id from cards where name = 'GOOD'), '') $$,
  '22023', null,
  '4e. fn.reopen_job_card refuses an empty reason'
);

select throws_ok(
  $$ select fn.reopen_job_card((select id from cards where name = 'UNBAL'), 'not approved') $$,
  '22023', null,
  '4f. fn.reopen_job_card refuses a card that is not approved'
);

-- 6. Children of an approved card are frozen. Asserted as FAILS, not as
--    "re-runs the balance": letting a certified card change underneath an
--    approval that already happened is the thing to prevent.
select throws_ok(
  $$ delete from public.scrap_entry
     where job_card_id = (select id from cards where name = 'GOOD') $$,
  '42501', null,
  '6. TEST 6 -- a scrap_entry on an approved card cannot be DELETEd (it FAILS, it does not re-check)'
);

select throws_ok(
  $$ update public.job_input set weight_kg = 1
     where job_card_id = (select id from cards where name = 'GOOD') $$,
  '42501', null,
  '6b. nor can a job_input weight be edited underneath an approved card'
);

select throws_ok(
  $$ insert into public.scrap_entry (plant_id, job_card_id, scrap_reason_id, weight_kg)
     select (select plant_id from fx), (select id from cards where name = 'GOOD'),
            (select id from public.scrap_reason where code = 'PKL-OVER'), 5 $$,
  '42501', null,
  '6c. nor can new scrap be added to an approved card'
);

-- The reopen path, and only it, unlocks the card. authz.user_role() resolves
-- through auth.uid(), which reads the request.jwt.claims GUC that PostgREST
-- sets per request -- so a psql session has to supply it the same way.
-- Wrapped in DO blocks because a bare set_config would print a result row into
-- the TAP stream.
-- First as the OPERATOR, who must be refused.
do $$ begin
  perform set_config('request.jwt.claims',
    '{"sub":"0f5e5f52-1111-4000-8000-000000000004","role":"authenticated"}', true);
end $$;

select is(authz.user_role(), 'operator'::user_role,
  '4g0. the session resolves as the seeded operator');

select throws_ok(
  $$ select fn.reopen_job_card((select id from cards where name = 'GOOD'),
                               'operator trying to reopen') $$,
  '42501', null,
  '4g1. an OPERATOR cannot reopen an approved card -- no approve path, ever'
);

-- Now as the supervisor.
do $$ begin
  perform set_config('request.jwt.claims',
    '{"sub":"0f5e5f52-1111-4000-8000-000000000003","role":"authenticated"}', true);
end $$;

select is(authz.user_role(), 'supervisor'::user_role,
  '4g2. the session now resolves as the seeded supervisor');

select lives_ok(
  $$ select fn.reopen_job_card((select id from cards where name = 'GOOD'),
                               'Supervisor recount after scale recalibration') $$,
  '4g. fn.reopen_job_card succeeds for a supervisor with a reason'
);

select is(
  (select status from public.job_card where id = (select id from cards where name = 'GOOD')),
  'pending_approval'::job_card_status,
  '4h. a reopened card returns to pending_approval with the approval cleared'
);

select isnt_empty(
  $$ select 1 from public.audit_log
     where table_name = 'job_card' and field_name = 'reopen_reason'
       and new_value = 'Supervisor recount after scale recalibration' $$,
  '4i. the reopen reason is written to audit_log'
);

-- ===========================================================================
-- 5. Epsilon boundary
-- ===========================================================================
-- Pickling epsilon is 0.500 kg. assert_balance is called directly so the
-- boundary is what is under test and nothing else.

select lives_ok(
  $$ do $inner$
     declare v_card uuid;
     begin
       v_card := pg_temp.make_pickling('EPS_OK', 1000.000, 500.000, 499.500);
       perform fn.derive_outputs(v_card);
       delete from public.scrap_entry where job_card_id = v_card;
       -- 1000 vs 500 + 0 + 499.5 = 999.5 -> exactly 0.500 short
       perform fn.assert_balance(v_card, 499.500);
     end $inner$ $$,
  '5. TEST 5a -- balance PASSES at exactly epsilon (0.500 kg)'
);

select throws_ok(
  $$ do $inner$
     declare v_card uuid;
     begin
       v_card := pg_temp.make_pickling('EPS_BAD', 1000.000, 500.000, 499.499);
       perform fn.derive_outputs(v_card);
       delete from public.scrap_entry where job_card_id = v_card;
       -- 0.501 short -- one thousandth past epsilon
       perform fn.assert_balance(v_card, 499.499);
     end $inner$ $$,
  '23514', null,
  '5. TEST 5b -- balance FAILS at epsilon + 0.001'
);

-- Degenerate cards balance trivially at 0 = 0 and are refused by name.
select throws_ok(
  $$ do $inner$
     declare v_card uuid; f record;
     begin
       select * into f from fx;
       insert into public.job_card
         (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
       values (f.plant_id, 'pickling', f.pkl_machine, f.shift_id, f.worker_id, current_date, 0)
       returning id into v_card;
       perform fn.derive_outputs(v_card);
       perform fn.assert_balance(v_card, 0);
     end $inner$ $$,
  '23514', null,
  '5c. a card with no input is refused -- 0 = 0 must not count as balanced'
);

-- Pickling with an unrecorded loss is an error, not a zero.
select throws_ok(
  $$ do $inner$
     declare v_card uuid;
     begin
       v_card := pg_temp.make_pickling('NULLLOSS', 1000.000, 900.000, null);
       perform fn.derive_outputs(v_card);
       perform fn.assert_balance(v_card, null);
     end $inner$ $$,
  '23514', null,
  '5d. pickling with loss_kg NULL is an error -- "not measured" is not zero'
);

-- ===========================================================================
-- 7-12. TOLERANCE -- the corrected cases from the M01 resolution
-- ===========================================================================

select is(fn.evaluate_tolerance('pickling', 'light', 6.0), 'approval_required',
  '7. TEST 7 -- 6.0% pickling loss requires approval');

select is(fn.evaluate_tolerance('pickling', 'light', 0.1), 'reason_required',
  '8. TEST 8 -- 0.1% pickling loss flags on the LOW side (weight-out copied from weight-in)');

select is(fn.evaluate_tolerance('pickling', 'light', 2.0), 'reason_required',
  '9. TEST 9 -- 2.0% loss on a LIGHT-rust coil needs a reason (above the 1.5 ceiling)');

select is(fn.evaluate_tolerance('pickling', 'heavy', 2.0), 'reason_required',
  '10. TEST 10 -- 2.0% loss on a HEAVY-rust coil needs a reason (below the 2.5 floor)');

select is(fn.evaluate_tolerance('pickling', 'heavy', 3.0), 'ok',
  '11. TEST 11 -- 3.0% loss on a HEAVY-rust coil is ok (inside 2.5-4.0)');

select is(fn.evaluate_tolerance('pickling', 'light', 1.5), 'ok',
  '11b. a band edge belongs to the ok band, not the flag band starting at the same number');

select is(fn.evaluate_tolerance('pickling', 'heavy', 5.5), 'approval_required',
  '11c. above 5% requires approval regardless of rust condition');

-- 12. A process with no configured rule returns ok AND raises a warning.
select is(fn.evaluate_tolerance('rolling', '*', 3.0), 'ok',
  '12. TEST 12 -- a process with no tolerance_rule returns ok (permissive but logged)');

select ok(
  (select count(*) from public.tolerance_rule where process_type = 'rolling' and is_active) = 0,
  '12b. rolling genuinely has no rules -- test 12 is exercising the warning path'
);

-- ===========================================================================
-- 13-16. DERIVATION
-- ===========================================================================

-- 13. hr_cutter: output by width ratio, side trim as the residual.
select lives_ok(
  $$ do $inner$
     declare v_card uuid; v_out uuid; f record; v_coil uuid;
     begin
       select * into f from fx;
       select id into v_coil from public.lot where lot_code = 'COIL-M03-LGT';

       insert into public.job_card
         (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
       values (f.plant_id, 'hr_cutter', f.hrc_machine, f.shift_id, f.worker_id, current_date, 0)
       returning id into v_card;

       insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
       values (f.plant_id, v_card, v_coil, 5000.000);

       insert into public.lot
         (plant_id, lot_code, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
       values (f.plant_id, 'HRC-M03-OUT', 'coil', v_coil, 0, 1180.00, 2.00)
       returning id into v_out;

       insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
       values (f.plant_id, v_card, v_out, 0);

       insert into cards values ('HRC', v_card);
       perform fn.derive_outputs(v_card);
     end $inner$ $$,
  '13a. hr_cutter derivation runs'
);

select is(
  (select jo.weight_kg from public.job_output jo
   join public.lot l on l.id = jo.lot_id where l.lot_code = 'HRC-M03-OUT'),
  4720.000::numeric(12,3),
  '13. TEST 13 -- hr_cutter derives 4720 kg from the width ratio 1180/1250'
);

select is(
  (select se.weight_kg from public.scrap_entry se
   where se.job_card_id = (select id from cards where name = 'HRC') and se.is_derived),
  280.000::numeric(12,3),
  '13b. side trim is the residual, 280 kg, written as derived scrap'
);

-- 16. pickling derives scale loss and does NOT change width.
select is(
  (select l.width_mm from public.lot l where l.lot_code = 'GOOD-OUT'),
  1250.00::numeric(10,2),
  '16. TEST 16 -- pickling leaves width unchanged (SYSTEM_DESIGN §2: weight only)'
);

select is(
  (select se.weight_kg from public.scrap_entry se
   where se.job_card_id = (select id from cards where name = 'GOOD') and se.is_derived),
  100.000::numeric(12,3),
  '16b. pickling derives the scale loss as the residual, 100 kg'
);

-- 15. pipe_mill derives output from the piece count; mill scrap is the residual.
select lives_ok(
  $$ do $inner$
     declare v_card uuid; v_bundle uuid; f record; v_strip uuid;
     begin
       select * into f from fx;

       insert into public.lot
         (plant_id, lot_code, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
       select f.plant_id, 'STRIP-M03-MILL', 'strip', l.id, 1000.000, 153.31, 2.00
       from public.lot l where l.lot_code = 'COIL-M03-LGT'
       returning id into v_strip;

       insert into public.job_card
         (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
       values (f.plant_id, 'pipe_mill', f.mil_machine, f.shift_id, f.worker_id, current_date, 0)
       returning id into v_card;

       insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
       values (f.plant_id, v_card, v_strip, 1000.000);

       insert into public.lot
         (plant_id, lot_code, lot_type, parent_lot_id, sku_id, weight_kg, piece_count)
       values (f.plant_id, 'BDL-M03-0001', 'bundle', v_strip, f.sku_id, 0, 60)
       returning id into v_bundle;

       insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
       values (f.plant_id, v_card, v_bundle, 0);

       insert into public.production_output
         (plant_id, job_card_id, sku_id, bundle_lot_id, piece_count, weight_kg)
       values (f.plant_id, v_card, f.sku_id, v_bundle, 60, 0);

       insert into cards values ('MILL', v_card);
       perform fn.derive_outputs(v_card);
     end $inner$ $$,
  '15a. pipe_mill derivation runs'
);

-- 60 pieces x 6.096 m x 0.7269 kg/m = 265.871 kg. The SKU changed at M06 when
-- the placeholder range was replaced by the client's real one; the arithmetic
-- is the same, the frozen kg_per_m is not.
select is(
  (select weight_kg from public.production_output
   where bundle_lot_id = (select id from public.lot where lot_code = 'BDL-M03-0001')),
  265.871::numeric(12,3),
  '15. TEST 15 -- pipe_mill derives 265.871 kg from 60 pieces (never weighs a bundle)'
);

select is(
  (select se.weight_kg from public.scrap_entry se
   where se.job_card_id = (select id from cards where name = 'MILL') and se.is_derived),
  734.129::numeric(12,3),
  '15b. mill scrap is the residual, 734.129 kg'
);

-- ===========================================================================
-- 17. THE STALE WIDTH TEST -- the important one
-- ===========================================================================
--
-- SYSTEM_DESIGN §2: "Every stage must read width from its own input lot, never
-- from the original coil record. A stale width produces wrong pipe yield
-- figures silently, with no error raised."
--
-- The setup is the real situation after the HR cutter: a lot of 1180 mm whose
-- root coil_receipt still says 1250 mm. Slitting one 500 mm strip from it:
--
--   from the LOT      4720 * 500 / 1180 = 2000.000 kg   <- correct
--   from the RECEIPT  4720 * 500 / 1250 = 1888.000 kg   <- silently wrong
--
-- Both numbers are plausible and both balance. Only the source distinguishes
-- them, which is exactly why this needs its own test.

select lives_ok(
  $$ do $inner$
     declare v_card uuid; v_narrow uuid; v_strip uuid; f record; v_root uuid;
     begin
       select * into f from fx;
       select id into v_root from public.lot where lot_code = 'COIL-M03-LGT';

       -- Child of the 1250 mm root coil, but itself 1180 mm wide.
       insert into public.lot
         (plant_id, lot_code, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
       values (f.plant_id, 'STALE-IN', 'coil', v_root, 4720.000, 1180.00, 2.00)
       returning id into v_narrow;

       insert into public.job_card
         (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
       values (f.plant_id, 'slitting', f.slt_machine, f.shift_id, f.worker_id, current_date, 0)
       returning id into v_card;

       insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
       values (f.plant_id, v_card, v_narrow, 4720.000);

       insert into public.lot
         (plant_id, lot_code, lot_type, parent_lot_id, weight_kg, width_mm, thickness_mm)
       values (f.plant_id, 'STALE-STRIP', 'strip', v_narrow, 0, 500.00, 2.00)
       returning id into v_strip;

       insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
       values (f.plant_id, v_card, v_strip, 0);

       insert into cards values ('STALE', v_card);
       perform fn.derive_outputs(v_card);
     end $inner$ $$,
  '17a. slitting runs on a lot whose width differs from its coil_receipt'
);

select is(
  (select jo.weight_kg from public.job_output jo
   join public.lot l on l.id = jo.lot_id where l.lot_code = 'STALE-STRIP'),
  2000.000::numeric(12,3),
  '17. TEST 17 -- the strip weight derives from the LOT width (1180 mm), giving 2000.000 kg'
);

-- The other half of the test: prove the two sources genuinely differ, so that
-- 17 is testing the distinction rather than passing by coincidence.
select is(
  (select cr.width_mm
   from public.lot l
   join public.lot root on root.id = l.parent_lot_id
   join public.coil_receipt cr on cr.id = root.coil_receipt_id
   where l.lot_code = 'STALE-IN'),
  1250.00::numeric(10,2),
  '17b. the input lot IS 1180 mm while its coil_receipt still says 1250 mm'
);

select is(
  round(calc.width_split(4720.000, 1250.00, 500.00), 3),
  1888.000::numeric,
  '17c. reading the RECEIPT width would have produced 1888.000 kg -- plausible, balanced, and wrong'
);

select isnt(
  (select jo.weight_kg from public.job_output jo
   join public.lot l on l.id = jo.lot_id where l.lot_code = 'STALE-STRIP'),
  1888.000::numeric(12,3),
  '17d. and the derived weight is NOT the receipt-width answer -- 112 kg of yield hangs on this line'
);

-- Side trim from the correct source: 4720 - 2000 = 2720 kg.
select is(
  (select se.weight_kg from public.scrap_entry se
   where se.job_card_id = (select id from cards where name = 'STALE') and se.is_derived),
  2720.000::numeric(12,3),
  '17e. side trim is the residual against the LOT width, 2720 kg'
);


-- ===========================================================================
-- 18. THE DERIVATION GUARD -- safety made explicit, not emergent
-- ===========================================================================
--
-- From the M03 review: balance constrains loss_kg while derivation constrains
-- the output weights, and only both together make a card trustworthy. That
-- previously held because trg_job_card_status happened to call them in the
-- right order -- which stops holding the moment a second call site appears.
--
-- fn.assert_balance now refuses to run unless fn.derive_outputs has stamped
-- its transaction-local token for the same card.

-- The cards are created OUTSIDE the failing blocks: an exception inside a DO
-- block rolls back everything that block did, including the fixture.
select lives_ok(
  $$ select pg_temp.make_pickling('NODERIVE', 5000.000, 4900.000, 0.000) $$,
  '18a. fixture: a card whose outputs have not been derived'
);

select throws_ok(
  $$ do $inner$
     begin
       -- Deliberately NO fn.derive_outputs call.
       perform fn.assert_balance((select id from cards where name = 'NODERIVE'), 0);
     end $inner$ $$,
  '55000', null,
  '18. TEST 18 -- fn.assert_balance REFUSES a card whose outputs have not been derived'
);

-- And it is refused even though the numbers would have added up, which is the
-- whole point: a clean sum over client-supplied weights proves nothing.
select lives_ok(
  $$ do $inner$
     declare v_card uuid;
     begin
       select id into v_card from cards where name = 'NODERIVE';
       perform fn.derive_outputs(v_card);
       perform fn.assert_balance(v_card, 0);
     end $inner$ $$,
  '18b. the same card passes once fn.derive_outputs has run -- the guard is not simply refusing everything'
);

-- The token names one specific card, so deriving A does not license asserting B.
select lives_ok(
  $$ select pg_temp.make_pickling('OTHERCARD', 5000.000, 4900.000, 0.000) $$,
  '18c0. fixture: a second card'
);

select throws_ok(
  $$ do $inner$
     begin
       perform fn.derive_outputs((select id from cards where name = 'NODERIVE'));
       perform fn.assert_balance((select id from cards where name = 'OTHERCARD'), 0);
     end $inner$ $$,
  '55000', null,
  '18c. the token names ONE card -- deriving A does not license asserting B'
);

select * from finish();
rollback;
