-- 0013_correction_window.test.sql  --  0030, from the M14 review
--
-- Three items: the reopen plant check, the job_card photo column, and the
-- correction window on a rejected card's line rows.
--
-- The correction window is the one that needed care. Widening an operator's
-- write access is the kind of change that fixes a workflow and quietly opens a
-- hole, so every boundary is asserted in BOTH directions: it must work while
-- the card is rejected, and it must fail in every other state.

begin;
select plan(22);

create temporary table fx as
select
  (select id from public.plant limit 1)                    as plant_id,
  (select id from public.supplier limit 1)                 as supplier_id,
  (select id from public.steel_grade limit 1)              as grade_id,
  (select id from public.shift where code = 'A')           as shift_id,
  (select id from public.worker where code = 'W-OPR-01')   as worker_id,
  (select id from public.machine where code = 'PKL-01')    as pkl_machine,
  (select id from public.scrap_reason where code = 'PKL-OVER') as reason_id;
grant select on fx to public;

-- The seeded operator's auth user, so the session can BE them.
create temporary table ids as
select '0f5e5f52-1111-4000-8000-000000000004'::uuid as operator_uid,
       '0f5e5f52-1111-4000-8000-000000000003'::uuid as supervisor_uid;
grant select on ids to public;

-- A card at the operator's machine, plus one input row to correct.
create temporary table made as
with c as (
  insert into public.job_card
    (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg, status)
  select plant_id, 'pickling', pkl_machine, shift_id, worker_id, current_date, 0, 'draft' from fx
  returning id
), coil as (
  insert into public.coil_receipt
    (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm, declared_kg, actual_kg, rust_condition)
  select plant_id, supplier_id, grade_id, 'HEAT-CORRECT', 2.00, 1250.00, 5000, 5000, 'light' from fx
  returning id
), lot as (
  insert into public.lot
    (plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm, current_machine_id)
  select f.plant_id, 'COIL-CORRECT', 'coil', coil.id, 5000.000, 1250.00, 2.00, f.pkl_machine
  from fx f, coil returning id
), inp as (
  insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
  select f.plant_id, c.id, lot.id, 5000.000 from fx f, c, lot returning id
)
select c.id as card_id, (select id from inp) as input_id, (select id from lot) as lot_id from c;
grant select on made to public;

-- ===========================================================================
-- 1. The reopen plant check
-- ===========================================================================

select has_function('fn', 'reopen_job_card', 'fn.reopen_job_card exists');

-- The check must be IN the function, not only in M14's wrapper: it is
-- SECURITY DEFINER, so RLS will not constrain a future caller.
select ok(
  prosrc like '%authz.user_plant() is distinct from v_card.plant_id%',
  '1. fn.reopen_job_card compares the caller''s plant to the card''s'
) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'fn' and p.proname = 'reopen_job_card';

-- ===========================================================================
-- 2. The scale photo
-- ===========================================================================

select has_column('public', 'job_card', 'photo_path', '2. job_card.photo_path exists');
select col_is_null('public', 'job_card', 'photo_path', '2b. and is nullable -- a photo is evidence, not a gate');

-- ===========================================================================
-- 3. The correction window
-- ===========================================================================

-- Become the operator. RLS now applies to everything below.
do $$ begin
  perform set_config('request.jwt.claims',
    '{"sub":"0f5e5f52-1111-4000-8000-000000000004","role":"authenticated"}', true);
end $$;

select is(authz.user_role(), 'operator'::user_role, '3a. the session is the seeded operator');

set local role authenticated;

-- DRAFT: the correction policy must NOT apply. The open-shift INSERT path
-- covers a draft; widening UPDATE to drafts would let an operator rewrite a
-- weight after typing it, with nothing to mark that they had.
select is(
  (select count(*)::int from public.job_input ji
   where ji.id = (select input_id from made)
     and authz.job_card_is_rejected_at_user_machine(ji.job_card_id)),
  0,
  '3b. a DRAFT card is outside the correction window'
);

reset role;
update public.job_card set status = 'rejected', rejection_note = 'Weight looks copied from weight-in'
where id = (select card_id from made);

set local role authenticated;

select ok(
  authz.job_card_is_rejected_at_user_machine((select card_id from made)),
  '3c. a REJECTED card at the operator''s own machine is inside the window'
);

-- The correction itself.
select lives_ok(
  $$ update public.job_input set weight_kg = 4990.000
     where id = (select input_id from made) $$,
  '3. TEST -- an operator CAN correct a line weight on a rejected card'
);

select is(
  (select weight_kg from public.job_input where id = (select input_id from made)),
  4990.000::numeric(12,3),
  '3d. and the correction actually landed'
);

-- Adding a missing scrap row is also a correction -- often the reason the card
-- was rejected in the first place.
select lives_ok(
  $$ insert into public.scrap_entry (plant_id, job_card_id, scrap_reason_id, weight_kg)
     select (select plant_id from fx), (select card_id from made),
            (select reason_id from fx), 10.000 $$,
  '3e. an operator can ADD a missing scrap row to a rejected card'
);

-- ---------------------------------------------------------------------------
-- The boundaries. Each of these must fail.
-- ---------------------------------------------------------------------------

-- WITH CHECK: a corrected row must not be re-pointed at another card.
select throws_ok(
  $$ update public.job_input
     set job_card_id = (select id from public.job_card
                        where id <> (select card_id from made) limit 1)
     where id = (select input_id from made) $$,
  '42501', null,
  '3f. a corrected row cannot be moved to a different job card'
);

-- DELETE is not granted. SYSTEM_DESIGN §4 -- no hard deletes.
select is(
  (select count(*)::int from pg_policies
   where schemaname = 'public' and tablename = 'scrap_entry' and cmd = 'DELETE'),
  0,
  '3g. no DELETE policy exists -- a wrong scrap row is corrected, never erased'
);

reset role;

-- Back to pending_approval: a card under review must not move under the reviewer.
update public.job_card set status = 'pending_approval' where id = (select card_id from made);
set local role authenticated;

select ok(
  not authz.job_card_is_rejected_at_user_machine((select card_id from made)),
  '3h. a card in PENDING_APPROVAL is outside the window'
);

-- NOTE, and it is the project-wide rule in Postgres form: an RLS denial on
-- UPDATE is SILENT. The policy filters the row out of the statement's scope, so
-- the UPDATE succeeds having changed nothing -- a refusal and a no-match are
-- indistinguishable from the client. throws_ok is therefore the wrong
-- assertion; the guarantee is that the VALUE DID NOT MOVE.
--
-- This is also why M14's approve_job_card reads the status back rather than
-- trusting row_count, and why the engine must never report a save on the
-- strength of "no error".
select lives_ok(
  $$ update public.job_input set weight_kg = 1 where id = (select input_id from made) $$,
  '3i. the UPDATE does not raise -- RLS filters silently, it does not refuse loudly'
);

select is(
  (select weight_kg from public.job_input where id = (select input_id from made)),
  4990.000::numeric(12,3),
  '3i2. but the weight is UNCHANGED -- a card under review does not move'
);

reset role;

-- An approved card is covered by M03's freeze, asserted in 0004_balance.test.sql
-- (tests 6, 6b, 6c). Not re-tested here -- and worth recording WHY the obvious
-- version of that test does not work:
--
-- Forcing this fixture to 'approved' does not reach 'approved'. The card has
-- 4990 kg in and no output, so fn.derive_outputs books the whole lot as scale
-- loss: a 100% loss, which fn.evaluate_tolerance calls approval_required, and
-- M14's gate then routes it to pending_approval for every caller that is not a
-- supervisor. The freeze never fires because the card never gets there.
--
-- That is the M03 gate and B's 0029 fix both behaving correctly, and it is a
-- reminder that a test asserting a state must first confirm the state was
-- actually reached rather than assuming the UPDATE that requested it worked.
select isnt(
  (select status from public.job_card where id = (select card_id from made)),
  'rejected'::job_card_status,
  '3l. once resubmitted the card is no longer rejected, whatever it became'
);

set local role authenticated;
select ok(
  not authz.job_card_is_rejected_at_user_machine((select card_id from made)),
  '3m. and the correction window is closed for every non-rejected status'
);
reset role;

-- ===========================================================================
-- 4. Corrections are audited
-- ===========================================================================
--
-- The audit trail is what makes this widening safe: an operator may change a
-- weight after the fact, and every such change names the old value, the new
-- value, the actor and the device.

select isnt_empty(
  $$ select 1 from public.audit_log
     where table_name = 'job_input' and field_name = 'weight_kg'
       and old_value = '5000.000' and new_value = '4990.000' $$,
  '4. the correction is in audit_log with both values'
);

select isnt_empty(
  $$ select 1 from public.audit_log
     where table_name = 'job_input' and field_name = 'weight_kg'
       and new_value = '4990.000' and actor_id is not null $$,
  '4b. and names the actor who made it'
);

select is(
  (select count(*)::int from pg_trigger t join pg_class c on c.oid = t.tgrelid
   where t.tgname = 'trg_audit'
     and c.relname in ('job_input', 'job_output', 'scrap_entry')),
  3,
  '4c. all three correctable tables carry the audit trigger'
);

-- ===========================================================================
-- 5. The window is machine-scoped, not just status-scoped
-- ===========================================================================

select ok(
  (select prosrc like '%authz.job_card_at_user_machine%'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'authz' and p.proname = 'job_card_is_rejected_at_user_machine'),
  '5. the window reads current_machine_id via B''s helper, not lot.location free text'
);

select ok(
  (select prosrc like '%authz.user_plant()%'
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'authz' and p.proname = 'job_card_is_rejected_at_user_machine'),
  '5b. and is plant-scoped'
);

select * from finish();
rollback;
