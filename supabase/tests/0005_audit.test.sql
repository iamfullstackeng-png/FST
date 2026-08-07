-- 0005_audit.test.sql  --  M04, audit
--
-- DP-01 M04 acceptance: "Every weight change appears in audit_log with old and
-- new value. audit_log rejects UPDATE and DELETE."
--
-- The append-only tests at the bottom are the reason this file exists. A history
-- that can be edited is not a history, and the mechanism that stops it being
-- edited turned out not to work the way the M01 note assumed -- see the RULE VS
-- TRIGGER section.

begin;
select plan(40);

-- ===========================================================================
-- Fixtures
-- ===========================================================================
--
-- Fixed UUIDs so every assertion can address the row it is about without a
-- lookup. All eight weight-bearing tables get one row.

create temporary table fx as
select
  (select id from public.plant        where code = 'FSF-01')        as plant_id,
  (select id from public.supplier     where name = 'Amreli Steels') as supplier_id,
  (select id from public.steel_grade  where code = 'CR-HR')         as grade_id,
  (select id from public.machine      where code = 'PKL-01')        as machine_id,
  (select id from public.shift        where code = 'A')             as shift_id,
  (select id from public.worker       where code = 'W-OPR-01')      as worker_id,
  (select id from public.pipe_sku     where code = 'RD-25.4-18G')    as sku_id,
  (select id from public.scrap_reason where code = 'PKL-SCALE')     as scrap_reason_id;

insert into public.coil_receipt
  (id, plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
   declared_kg, actual_kg, rust_condition)
select 'a0000000-0000-4000-8000-000000000001', plant_id, supplier_id, grade_id,
       'HEAT-AUDIT-1', 2.00, 1250.00, 5000.000, 4950.000, 'light'
from fx;

insert into public.lot
  (id, plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm)
select 'a0000000-0000-4000-8000-000000000002', plant_id, 'LOT-AUDIT-COIL', 'coil',
       'a0000000-0000-4000-8000-000000000001', 4950.000, 1250.00, 2.00
from fx;

insert into public.lot
  (id, plant_id, lot_code, lot_type, parent_lot_id, sku_id, weight_kg, piece_count)
select 'a0000000-0000-4000-8000-000000000003', plant_id, 'LOT-AUDIT-BUNDLE', 'bundle',
       'a0000000-0000-4000-8000-000000000002', sku_id, 300.000, 20
from fx;

-- loss_kg is set explicitly rather than left to the column default. 0017 dropped
-- that default and made the column nullable, so relying on it would make this
-- file's expected values depend on another module's migration.
insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'a0000000-0000-4000-8000-000000000004', plant_id, 'pickling',
       machine_id, shift_id, worker_id, current_date, 0.000
from fx;

insert into public.job_input (id, plant_id, job_card_id, lot_id, weight_kg)
select 'a0000000-0000-4000-8000-000000000005', plant_id,
       'a0000000-0000-4000-8000-000000000004',
       'a0000000-0000-4000-8000-000000000002', 1000.000
from fx;

insert into public.job_output (id, plant_id, job_card_id, lot_id, weight_kg)
select 'a0000000-0000-4000-8000-000000000006', plant_id,
       'a0000000-0000-4000-8000-000000000004',
       'a0000000-0000-4000-8000-000000000003', 300.000
from fx;

insert into public.scrap_entry (id, plant_id, job_card_id, scrap_reason_id, weight_kg)
select 'a0000000-0000-4000-8000-000000000007', plant_id,
       'a0000000-0000-4000-8000-000000000004', scrap_reason_id, 12.000
from fx;

insert into public.quality_check
  (id, plant_id, job_card_id, check_type, measured_value, spec_value, tolerance_pct, passed)
select 'a0000000-0000-4000-8000-000000000008', plant_id,
       'a0000000-0000-4000-8000-000000000004', 'thickness', 2.0000, 2.0000, 5.000, true
from fx;

insert into public.production_output
  (id, plant_id, job_card_id, sku_id, bundle_lot_id, piece_count, weight_kg)
select 'a0000000-0000-4000-8000-000000000009', plant_id,
       'a0000000-0000-4000-8000-000000000004', sku_id,
       'a0000000-0000-4000-8000-000000000003', 20, 300.000
from fx;

-- ===========================================================================
-- Structure -- one function, eight attachments
-- ===========================================================================
--
-- DP-01 M04: "Audit trigger attached to every weight-bearing table." Eight
-- separate trigger functions would be eight places for the diff logic to drift.

select has_trigger('public', 'coil_receipt',      'trg_audit', 'coil_receipt is audited');
select has_trigger('public', 'lot',               'trg_audit', 'lot is audited');
select has_trigger('public', 'job_card',          'trg_audit', 'job_card is audited');
select has_trigger('public', 'job_input',         'trg_audit', 'job_input is audited');
select has_trigger('public', 'job_output',        'trg_audit', 'job_output is audited');
select has_trigger('public', 'scrap_entry',       'trg_audit', 'scrap_entry is audited');
select has_trigger('public', 'quality_check',     'trg_audit', 'quality_check is audited');
select has_trigger('public', 'production_output', 'trg_audit', 'production_output is audited');

select is(
  (select count(distinct t.tgfoid)::int
   from pg_trigger t
   join pg_class c on c.oid = t.tgrelid
   join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and t.tgname = 'trg_audit'
     and not t.tgisinternal),
  1,
  'all trg_audit triggers share a single function -- one implementation, not eight'
);

-- ===========================================================================
-- Every weight change is captured, with old and new value
-- ===========================================================================
--
-- One assertion per table, each reading back the exact pair of values. A test
-- that only counted rows would pass against a trigger that logged the same
-- number twice.

update public.coil_receipt set actual_kg = 4940.000
where id = 'a0000000-0000-4000-8000-000000000001';

select is(
  (select old_value || ' -> ' || new_value from public.audit_log
   where table_name = 'coil_receipt'
     and record_id = 'a0000000-0000-4000-8000-000000000001'
     and field_name = 'actual_kg' and operation = 'UPDATE'),
  '4950.000 -> 4940.000',
  'coil_receipt.actual_kg change is logged with old and new value'
);

update public.lot set weight_kg = 4900.000
where id = 'a0000000-0000-4000-8000-000000000002';

select is(
  (select old_value || ' -> ' || new_value from public.audit_log
   where table_name = 'lot'
     and record_id = 'a0000000-0000-4000-8000-000000000002'
     and field_name = 'weight_kg' and operation = 'UPDATE'),
  '4950.000 -> 4900.000',
  'lot.weight_kg change is logged with old and new value'
);

update public.job_card set loss_kg = 3.500
where id = 'a0000000-0000-4000-8000-000000000004';

select is(
  (select old_value || ' -> ' || new_value from public.audit_log
   where table_name = 'job_card'
     and record_id = 'a0000000-0000-4000-8000-000000000004'
     and field_name = 'loss_kg' and operation = 'UPDATE'),
  '0.000 -> 3.500',
  'job_card.loss_kg change is logged with old and new value'
);

update public.job_input set weight_kg = 1010.000
where id = 'a0000000-0000-4000-8000-000000000005';

select is(
  (select old_value || ' -> ' || new_value from public.audit_log
   where table_name = 'job_input'
     and record_id = 'a0000000-0000-4000-8000-000000000005'
     and field_name = 'weight_kg' and operation = 'UPDATE'),
  '1000.000 -> 1010.000',
  'job_input.weight_kg change is logged with old and new value'
);

update public.job_output set weight_kg = 310.000
where id = 'a0000000-0000-4000-8000-000000000006';

select is(
  (select old_value || ' -> ' || new_value from public.audit_log
   where table_name = 'job_output'
     and record_id = 'a0000000-0000-4000-8000-000000000006'
     and field_name = 'weight_kg' and operation = 'UPDATE'),
  '300.000 -> 310.000',
  'job_output.weight_kg change is logged with old and new value'
);

update public.scrap_entry set weight_kg = 14.500
where id = 'a0000000-0000-4000-8000-000000000007';

select is(
  (select old_value || ' -> ' || new_value from public.audit_log
   where table_name = 'scrap_entry'
     and record_id = 'a0000000-0000-4000-8000-000000000007'
     and field_name = 'weight_kg' and operation = 'UPDATE'),
  '12.000 -> 14.500',
  'scrap_entry.weight_kg change is logged with old and new value'
);

update public.quality_check set measured_value = 1.9000
where id = 'a0000000-0000-4000-8000-000000000008';

select is(
  (select old_value || ' -> ' || new_value from public.audit_log
   where table_name = 'quality_check'
     and record_id = 'a0000000-0000-4000-8000-000000000008'
     and field_name = 'measured_value' and operation = 'UPDATE'),
  '2.0000 -> 1.9000',
  'quality_check.measured_value change is logged with old and new value'
);

update public.production_output set weight_kg = 295.000
where id = 'a0000000-0000-4000-8000-000000000009';

select is(
  (select old_value || ' -> ' || new_value from public.audit_log
   where table_name = 'production_output'
     and record_id = 'a0000000-0000-4000-8000-000000000009'
     and field_name = 'weight_kg' and operation = 'UPDATE'),
  '300.000 -> 295.000',
  'production_output.weight_kg change is logged with old and new value'
);

-- INSERT and DELETE are recorded as well as UPDATE. The INSERT rows were written
-- by the fixtures above.
select is(
  (select new_value from public.audit_log
   where table_name = 'job_input'
     and record_id = 'a0000000-0000-4000-8000-000000000005'
     and field_name = 'weight_kg' and operation = 'INSERT'),
  '1000.000',
  'an INSERT is logged with the new value'
);

select is(
  (select old_value from public.audit_log
   where table_name = 'job_input'
     and record_id = 'a0000000-0000-4000-8000-000000000005'
     and field_name = 'weight_kg' and operation = 'INSERT'),
  null::text,
  'an INSERT logs a null old value -- there was nothing there before'
);

delete from public.quality_check where id = 'a0000000-0000-4000-8000-000000000008';

select is(
  (select old_value || ' / ' || coalesce(new_value, 'null') from public.audit_log
   where table_name = 'quality_check'
     and record_id = 'a0000000-0000-4000-8000-000000000008'
     and field_name = 'measured_value' and operation = 'DELETE'),
  '1.9000 / null',
  'a DELETE is logged with the value that was destroyed'
);

-- plant_id is denormalised onto every audit row so the audit_log policy can
-- scope by plant without joining back to a table that is itself filtered.
select is(
  (select count(distinct plant_id)::int from public.audit_log
   where record_id = 'a0000000-0000-4000-8000-000000000004'),
  1,
  'audit rows carry the plant of the record they describe'
);

-- ===========================================================================
-- No noise
-- ===========================================================================
--
-- "An UPDATE that sets a column to its existing value should not produce audit
-- noise." An audit log nobody can skim is one nobody reads -- and the offline
-- outbox (SYSTEM_DESIGN §7) replays the same row more than once by design.

create temporary table noise_baseline as
select count(*) as n from public.audit_log;

update public.scrap_entry
set weight_kg = weight_kg, note = note
where id = 'a0000000-0000-4000-8000-000000000007';

select is(
  (select count(*) from public.audit_log) - (select n from noise_baseline),
  0::bigint,
  'a no-op UPDATE writes no audit row, even though updated_at moved'
);

-- One row per changed FIELD, not per changed row. Two columns move here, and
-- updated_at moves with them; updated_at is excluded by the trigger because it
-- changes on every update by definition and would double the log for nothing.
create temporary table multi_baseline as
select coalesce(max(id), 0) as max_id from public.audit_log;

update public.job_card
set loss_kg = 7.250, ended_at = now()
where id = 'a0000000-0000-4000-8000-000000000004';

select is(
  (select count(*) from public.audit_log where id > (select max_id from multi_baseline)),
  2::bigint,
  'a two-column UPDATE writes exactly two audit rows -- one per changed field'
);

select is(
  (select string_agg(field_name, ',' order by field_name) from public.audit_log
   where id > (select max_id from multi_baseline)),
  'ended_at,loss_kg',
  'the two rows name the two changed columns, and updated_at is not among them'
);

-- ===========================================================================
-- Actor and device
-- ===========================================================================
--
-- SYSTEM_DESIGN §7: an offline device must be traceable. DP-01 M04: device_id
-- comes from a request header, and null is acceptable for server-side changes.

set local request.headers = '{"x-device-id":"TAB-07"}';

update public.lot set weight_kg = 4890.000
where id = 'a0000000-0000-4000-8000-000000000002';

select is(
  (select device_id from public.audit_log
   where table_name = 'lot' and field_name = 'weight_kg' and old_value = '4900.000'),
  'TAB-07',
  'device_id is read from the X-Device-Id request header'
);

set local request.headers = '';
set local app.device_id = 'PIN-SESSION-2';

update public.lot set weight_kg = 4880.000
where id = 'a0000000-0000-4000-8000-000000000002';

select is(
  (select device_id from public.audit_log
   where table_name = 'lot' and field_name = 'weight_kg' and old_value = '4890.000'),
  'PIN-SESSION-2',
  'device_id falls back to the app.device_id GUC when there is no request header'
);

set local app.device_id = '';

-- A migration, an Edge Function or a psql session has no device and no
-- auth.uid(). Recording null must not abort the write it is describing.
update public.lot set weight_kg = 4870.000
where id = 'a0000000-0000-4000-8000-000000000002';

select is(
  (select coalesce(device_id, '<null>') || '/' || coalesce(actor_id::text, '<null>')
   from public.audit_log
   where table_name = 'lot' and field_name = 'weight_kg' and old_value = '4880.000'),
  '<null>/<null>',
  'a server-side change with no device and no actor is logged as null, not refused'
);

set local request.jwt.claims = '{"sub":"0f5e5f52-1111-4000-8000-000000000004","role":"authenticated"}';

update public.lot set weight_kg = 4860.000
where id = 'a0000000-0000-4000-8000-000000000002';

select is(
  (select actor_id from public.audit_log
   where table_name = 'lot' and field_name = 'weight_kg' and old_value = '4870.000'),
  '0f5e5f52-1111-4000-8000-000000000004'::uuid,
  'actor_id is taken from auth.uid()'
);

set local request.jwt.claims = '';

-- ===========================================================================
-- RULE VS TRIGGER -- the interaction, measured
-- ===========================================================================
--
-- FINDING. Rules are applied by the query rewriter; row triggers fire during
-- execution of the plan the rewriter produced. A `DO INSTEAD NOTHING` rule
-- therefore removes the statement before any trigger can fire, and a BEFORE
-- UPDATE trigger on audit_log NEVER RUNS. Measured on this database:
--
--     update probe set v = 'c' where id = 1;   ->  UPDATE 0, no error
--     select * from probe;                     ->  row unchanged
--
-- Silence. For an offline tablet that treats a 200 as "saved", silence is the
-- worst answer available: the operator believes the edit landed.
--
-- 0015 therefore keeps the rules -- rewriting is what makes them apply to the
-- service role, which holds BYPASSRLS and would walk through any policy -- but
-- gives them an action that raises. The trigger stays alongside for the day
-- someone drops them.
--
-- The two assertions the brief asks for are made in ONE call, because they are
-- one property: the caller was told, AND nothing moved. Asserting them apart
-- would pass a mechanism that raises after destroying the row, and would also
-- pass one that protects the row in silence.

create function pg_temp.append_only_outcome(p_sql text)
returns text
language plpgsql
as $$
declare
  rows_before   bigint;
  digest_before text;
  rows_after    bigint;
  digest_after  text;
  outcome       text;
begin
  select count(*),
         coalesce(md5(string_agg(a.id || ':' || a.field_name || ':' ||
                                 coalesce(a.old_value, '') || ':' ||
                                 coalesce(a.new_value, ''), '|' order by a.id)), 'empty')
    into rows_before, digest_before
  from public.audit_log a;

  begin
    execute p_sql;
    outcome := 'accepted silently';
  exception when others then
    outcome := 'raised ' || sqlstate;
  end;

  select count(*),
         coalesce(md5(string_agg(a.id || ':' || a.field_name || ':' ||
                                 coalesce(a.old_value, '') || ':' ||
                                 coalesce(a.new_value, ''), '|' order by a.id)), 'empty')
    into rows_after, digest_after
  from public.audit_log a;

  return outcome
      || '; rows '     || case when rows_before   = rows_after   then 'unchanged' else 'CHANGED' end
      || '; contents ' || case when digest_before = digest_after then 'unchanged' else 'CHANGED' end;
end;
$$;

select is(
  pg_temp.append_only_outcome($$ update public.audit_log set new_value = '0' $$),
  'raised 42501; rows unchanged; contents unchanged',
  'UPDATE on audit_log raises AND leaves every row exactly as it was'
);

select is(
  pg_temp.append_only_outcome($$ delete from public.audit_log $$),
  'raised 42501; rows unchanged; contents unchanged',
  'DELETE on audit_log raises AND leaves every row exactly as it was'
);

-- Targeting one row rather than the whole table changes nothing.
select is(
  pg_temp.append_only_outcome(
    $$ update public.audit_log set actor_id = null
       where table_name = 'job_card' and field_name = 'loss_kg' $$),
  'raised 42501; rows unchanged; contents unchanged',
  'a targeted UPDATE on audit_log raises AND leaves every row exactly as it was'
);

select throws_ok(
  $$ update public.audit_log set new_value = '0' $$,
  '42501',
  'audit_log is append-only: UPDATE is not permitted',
  'the append-only error names the operation rather than failing anonymously'
);

-- Both mechanisms are present, and it matters which is doing the work.
select is(
  (select count(*)::int from pg_rewrite
   where ev_class = 'public.audit_log'::regclass
     and is_instead
     and ev_type in ('2', '4')),
  2,
  'INSTEAD rules exist for both UPDATE and DELETE on audit_log'
);

select has_trigger('public', 'audit_log', 'trg_audit_log_append_only',
  'the raising trigger is attached -- dormant behind the rules, ready if they are dropped');

-- ===========================================================================
-- The statement the rules cannot see
-- ===========================================================================
--
-- TRUNCATE is not rewritten and fires no row trigger. Before 0015 every Data API
-- role held it on every table in public, so an authenticated tablet could have
-- emptied the audit log without either mechanism noticing. Only the privilege
-- closes it.

-- The table owner is excluded: postgres owns audit_log and its privileges are
-- inherent, not granted. What matters is the roles a client can arrive as.
select is_empty(
  $$ select grantee, privilege_type
     from information_schema.role_table_grants
     where table_schema = 'public' and table_name = 'audit_log'
       and grantee in ('anon', 'authenticated', 'service_role')
       and privilege_type in ('UPDATE', 'DELETE', 'TRUNCATE', 'TRIGGER', 'REFERENCES') $$,
  'no client role holds UPDATE, DELETE, TRUNCATE, TRIGGER or REFERENCES on audit_log'
);

-- ===========================================================================
-- Forged history
-- ===========================================================================
--
-- Blocking UPDATE and DELETE protects what is already written; it does nothing
-- about a row that was never true. A fabricated audit row is worse than a
-- missing one, because it reads as evidence.
--
-- Belt: no client role holds the privilege. 0018 granted INSERT here while
-- fixing the missing-DML gap and 0019 revoked it again, which is the right
-- answer -- but a guarantee that depends on which migration lands last is not a
-- guarantee, so the braces are tested immediately below.
select is_empty(
  $$ select grantee from information_schema.role_table_grants
     where table_schema = 'public' and table_name = 'audit_log'
       and grantee in ('anon', 'authenticated', 'service_role')
       and privilege_type = 'INSERT' $$,
  'no client role holds INSERT on audit_log'
);

-- Braces. The privilege is handed back for the length of this transaction so the
-- attempt reaches the table, and run as service_role -- the hardest case, since
-- it holds BYPASSRLS and no policy would ever have stopped it. This is what a
-- leaked service key can do.
grant insert on public.audit_log to service_role;
set local role service_role;

select throws_ok(
  $$ insert into public.audit_log
       (table_name, record_id, field_name, old_value, new_value, operation)
     values ('job_card', 'a0000000-0000-4000-8000-000000000004', 'loss_kg',
             '9999.000', '0.000', 'UPDATE') $$,
  '42501',
  'audit_log rows are written server-side only',
  'service_role cannot forge an audit row even when it holds INSERT and BYPASSRLS'
);

reset role;
revoke insert on public.audit_log from service_role;

select is(
  (select count(*)::int from public.audit_log
   where table_name = 'job_card' and old_value = '9999.000'),
  0,
  'and the forged row is not there afterwards'
);

-- Meanwhile the legitimate path still works: the assertions above this point all
-- read rows that arrived through the trigger, so the guard is not simply
-- blocking everything.
select has_trigger('public', 'audit_log', 'trg_audit_log_no_forgery',
  'the anti-forgery trigger is attached to audit_log');

select is_empty(
  $$ select policyname from pg_policies
     where schemaname = 'public' and tablename = 'audit_log'
       and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL') $$,
  'audit_log has no INSERT, UPDATE or DELETE policy -- the absent policy is a further barrier'
);

select * from finish();
rollback;
