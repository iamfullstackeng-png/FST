-- 0006_rls.test.sql  --  M04, row-level security
--
-- DP-01 M04 acceptance: "An operator JWT cannot read another machine's job
-- cards, cannot approve anything, and cannot update an approved card."
--
-- Written as attacks, not as happy paths. A permission test that only checks
-- what each role CAN do passes just as well against a system with no policies at
-- all. Each control ("can") assertion here exists only to prove the matching
-- denial is a policy doing its job and not a blanket lockout.
--
-- Every role is adopted through a JWT that is SIGNED with the project secret and
-- VERIFIED before its claims are trusted -- pg_temp.sign_in below. A bare
-- `set role authenticated` would prove that a database role is constrained; what
-- has to be proved is that a client holding a token is.

begin;
select plan(51);

-- ===========================================================================
-- A real JWT, signed and verified
-- ===========================================================================
--
-- This is what PostgREST does on every request: check the HS256 signature
-- against the project secret, then publish the decoded payload as
-- request.jwt.claims for auth.uid() to read. Reproducing it here means the
-- claims driving every assertion below came out of a token, not out of a
-- convenient SET.

create function pg_temp.b64url(p_data bytea)
returns text language sql immutable as $$
  -- encode() wraps at 76 chars; translate drops the newline because the source
  -- set is longer than the target set.
  select rtrim(translate(encode(p_data, 'base64'), E'+/\n', '-_'), '=')
$$;

create function pg_temp.jwt_secret()
returns text language sql stable as $$
  select coalesce(
    nullif(current_setting('app.settings.jwt_secret', true), ''),
    'super-secret-jwt-token-with-at-least-32-characters-long')
$$;

create function pg_temp.jwt_sign(p_claims jsonb)
returns text language sql as $$
  select s.signing_input || '.' ||
         pg_temp.b64url(extensions.hmac(s.signing_input, pg_temp.jwt_secret(), 'sha256'))
  from (
    select pg_temp.b64url(convert_to('{"alg":"HS256","typ":"JWT"}', 'utf8')) || '.' ||
           pg_temp.b64url(convert_to(p_claims::text, 'utf8')) as signing_input
  ) s
$$;

create function pg_temp.jwt_verify(p_token text)
returns jsonb language plpgsql as $$
declare
  parts   text[] := string_to_array(p_token, '.');
  payload text;
begin
  if array_length(parts, 1) <> 3 then
    raise exception 'malformed JWT';
  end if;

  if parts[3] <> pg_temp.b64url(
       extensions.hmac(parts[1] || '.' || parts[2], pg_temp.jwt_secret(), 'sha256')) then
    raise exception 'JWT signature does not verify';
  end if;

  payload := translate(parts[2], '-_', '+/');
  payload := rpad(payload, ((length(payload) + 3) / 4) * 4, '=');
  return convert_from(decode(payload, 'base64'), 'utf8')::jsonb;
end;
$$;

-- Mint a token, verify it, adopt its claims, become the database role the token
-- names. Returns the application role the claims resolve to, so signing in is
-- itself an assertion: a token for a deactivated or unknown worker resolves to
-- NULL and every policy below then denies.
create function pg_temp.sign_in(p_sub uuid, p_role text default 'authenticated')
returns text language plpgsql as $$
declare
  token  text;
  claims jsonb;
begin
  token := pg_temp.jwt_sign(jsonb_build_object(
    'sub',  p_sub::text,
    'role', p_role,
    'aud',  'authenticated',
    'iss',  'supabase',
    'iat',  extract(epoch from now())::bigint,
    'exp',  extract(epoch from now())::bigint + 3600));

  claims := pg_temp.jwt_verify(token);

  perform set_config('request.jwt.claims', claims::text, true);
  execute format('set local role %I', claims ->> 'role');

  begin
    return authz.user_role()::text;
  exception when insufficient_privilege then
    -- anon cannot execute the identity helpers at all. Asserted separately.
    return null;
  end;
end;
$$;

-- Every statement an attack test issues goes through this, so a denial is
-- reported rather than aborting the file. It distinguishes the two ways RLS
-- refuses, which are not interchangeable:
--
--   'affected 0'    the USING clause filtered the row away. Silent by design --
--                   a row you may not touch must not be distinguishable from a
--                   row that does not exist.
--   'error 42501'   the WITH CHECK clause, a guard trigger, or a missing GRANT
--                   refused the new row outright.
create function pg_temp.attempt(p_sql text)
returns text language plpgsql as $$
declare
  affected bigint;
begin
  execute p_sql;
  get diagnostics affected = row_count;
  return 'affected ' || affected;
exception when others then
  return 'error ' || sqlstate;
end;
$$;

select is(
  pg_temp.jwt_verify(pg_temp.jwt_sign('{"sub":"abc","role":"authenticated"}'::jsonb)) ->> 'sub',
  'abc',
  'a token signed with the project secret verifies and decodes'
);

select throws_ok(
  $$ select pg_temp.jwt_verify('eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhYmMifQ.forged') $$,
  'P0001',
  'JWT signature does not verify',
  'a forged signature is rejected -- these tests are not just trusting a string'
);

-- ===========================================================================
-- Fixtures
-- ===========================================================================
--
-- Built as postgres. Two plants, two machines in the first, and one job card for
-- each thing an attack needs to reach for.

-- authz.current_shift() reads the caller's plant from their worker row, so the
-- operator's claims are set while the fixture is built. This also proves the
-- function is what decides the open shift -- the test does not re-implement the
-- midnight-crossing logic and then agree with itself.
set local request.jwt.claims = '{"sub":"0f5e5f52-1111-4000-8000-000000000004","role":"authenticated"}';

create temporary table fx as
select
  '0f5e5f52-0000-4000-8000-000000000001'::uuid                  as plant1,
  (select id from public.machine      where code = 'PKL-01')    as machine_pkl,
  (select id from public.machine      where code = 'SLT-01')    as machine_slt,
  (select id from public.worker       where code = 'W-OPR-01')  as worker_opr,
  (select id from public.worker       where code = 'W-SUP-01')  as worker_sup,
  (select id from public.supplier     where name = 'Amreli Steels') as supplier1,
  (select id from public.steel_grade  where code = 'CR-HR')     as grade1,
  authz.current_shift()                                         as open_shift,
  (select s.id from public.shift s
    where s.plant_id = '0f5e5f52-0000-4000-8000-000000000001'
      and s.id is distinct from authz.current_shift()
    order by s.code limit 1)                                    as closed_shift;

set local request.jwt.claims = '';

-- The attack statements run as authenticated and anon, and a temp table created
-- by postgres is readable by nobody else without this.
grant select on fx to authenticated, anon;

select isnt(
  (select open_shift from fx), null,
  'authz.current_shift() resolves to exactly one open shift right now'
);

-- --- second plant, so "another plant" is a real place --------------------
insert into public.plant (id, code, name)
values ('c0000000-0000-4000-8000-000000000001', 'FSF-02', 'Second Plant');

insert into public.machine (id, plant_id, code, name_en, name_ur, process_type)
values ('c0000000-0000-4000-8000-000000000002',
        'c0000000-0000-4000-8000-000000000001', 'PKL-02',
        'Pickling line 2', 'پکلنگ لائن ۲', 'pickling');

insert into public.shift (id, plant_id, code, name_en, name_ur, start_time, end_time)
values ('c0000000-0000-4000-8000-000000000003',
        'c0000000-0000-4000-8000-000000000001', 'A',
        'Morning shift', 'صبح کی شفٹ', '06:00', '14:00');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous)
values ('00000000-0000-0000-0000-000000000000',
        'c0000000-1111-4000-8000-000000000004', 'authenticated', 'authenticated',
        'supervisor2@foreststeel.local',
        extensions.crypt('forest123', extensions.gen_salt('bf')),
        now(), now(), now(),
        '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, false);

insert into public.worker (id, plant_id, code, full_name, role, auth_user_id)
values ('c0000000-0000-4000-8000-000000000005',
        'c0000000-0000-4000-8000-000000000001', 'W-SUP-02',
        'Second Plant Supervisor', 'supervisor', 'c0000000-1111-4000-8000-000000000004');

-- --- material, staged at two different machines --------------------------
insert into public.coil_receipt
  (id, plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
   declared_kg, actual_kg, rust_condition)
select 'c0000000-0000-4000-8000-000000000020', plant1, supplier1, grade1,
       'HEAT-RLS-1', 2.00, 1250.00, 5000.000, 4950.000, 'light'
from fx;

-- Staging is current_machine_id, a foreign key. M04 shipped this as a text
-- match on lot.location and flagged it for M08, which replaced it: machine.code
-- is master data office can edit, and an authorization predicate resolved
-- through editable free text silently changes who sees what when someone
-- renames a machine. 0022_lot_location.sql, and 0007_lot_visibility.test.sql
-- for the rename that proves it.
insert into public.lot
  (id, plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm,
   current_machine_id, location)
select 'c0000000-0000-4000-8000-000000000021', plant1, 'LOT-RLS-AT-PKL', 'coil',
       'c0000000-0000-4000-8000-000000000020', 2000.000, 1250.00,
       machine_pkl, 'Bay 2'
from fx;

insert into public.lot
  (id, plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm,
   current_machine_id, location)
select 'c0000000-0000-4000-8000-000000000022', plant1, 'LOT-RLS-AT-SLT', 'coil',
       'c0000000-0000-4000-8000-000000000020', 1500.000, 1250.00,
       machine_slt, 'Bay 4'
from fx;

-- --- job cards ------------------------------------------------------------
-- The operator's own card, at their machine, in the shift that is open now.
insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'c0000000-0000-4000-8000-000000000010', plant1, 'pickling',
       machine_pkl, open_shift, worker_opr, current_date, 0.000
from fx;

-- Another machine in the same plant.
insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'c0000000-0000-4000-8000-000000000011', plant1, 'slitting',
       machine_slt, open_shift, worker_opr, current_date, 0.000
from fx;

-- Another plant entirely.
insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
values ('c0000000-0000-4000-8000-000000000012',
        'c0000000-0000-4000-8000-000000000001', 'pickling',
        'c0000000-0000-4000-8000-000000000002',
        'c0000000-0000-4000-8000-000000000003',
        'c0000000-0000-4000-8000-000000000005', current_date, 0.000);

-- The operator's own card, no longer draft.
insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'c0000000-0000-4000-8000-000000000013', plant1, 'pickling',
       machine_pkl, open_shift, worker_opr, current_date, 0.000
from fx;

update public.job_card
set status = 'rejected', rejection_note = 'weights do not add up'
where id = 'c0000000-0000-4000-8000-000000000013';

insert into public.job_input (id, plant_id, job_card_id, lot_id, weight_kg)
select 'c0000000-0000-4000-8000-000000000030', plant1,
       'c0000000-0000-4000-8000-000000000011',
       'c0000000-0000-4000-8000-000000000022', 500.000
from fx;

-- ===========================================================================
-- Structure
-- ===========================================================================

select is_empty(
  $$ select c.relname
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity $$,
  'RLS is enabled on every table in public, with no exceptions'
);

-- Every policy addresses `authenticated` and nothing else. A policy granted to
-- PUBLIC would apply to anon as well, which is how an "internal only" table
-- quietly becomes world-readable.
select is_empty(
  $$ select tablename || '.' || policyname
     from pg_policies
     where schemaname = 'public' and roles <> '{authenticated}'::name[] $$,
  'no policy addresses any role other than authenticated'
);

-- Roles inside the application are the four in SYSTEM_DESIGN §6. Policies name
-- them positively via authz.is_*(), so a fifth role added to the enum later is
-- denied until someone writes a policy for it.
select is_empty(
  $$ select tablename || '.' || policyname
     from pg_policies
     where schemaname = 'public'
       and (coalesce(qual, '') || coalesce(with_check, '')) ~ 'is_owner' $$,
  'no policy anywhere grants owner access to a base table'
);

select is_empty(
  $$ select table_name || '.' || privilege_type
     from information_schema.role_table_grants
     where table_schema = 'public' and grantee = 'anon'
       and privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE') $$,
  'anon holds no read or write privilege on any table in public'
);

-- ===========================================================================
-- OPERATOR
-- ===========================================================================
--
-- SYSTEM_DESIGN §6: "One job card at their machine. Nothing else."

reset role;
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000004'),
  'operator',
  'a signed operator token resolves to the operator role'
);

-- ATTACK: read another machine's job card.
select is(
  (select count(*)::int from public.job_card
   where id = 'c0000000-0000-4000-8000-000000000011'),
  0,
  'ATTACK operator SELECTs another machine''s job_card -> zero rows'
);

select is(
  (select count(*)::int from public.job_card
   where machine_id is distinct from (select machine_pkl from fx)),
  0,
  'and no job card from any other machine is visible either'
);

-- Control. Without this the assertion above passes against a policy that hides
-- everything, which would be a broken system rather than a secure one.
select is(
  (select count(*)::int from public.job_card
   where id = 'c0000000-0000-4000-8000-000000000010'),
  1,
  'CONTROL operator does see their own card -- the denials above are not a blanket deny'
);

select is(
  (select count(*)::int from public.job_input
   where id = 'c0000000-0000-4000-8000-000000000030'),
  0,
  'ATTACK operator SELECTs another machine''s job_input -> zero rows'
);

select is(
  (select count(*)::int from public.lot
   where id = 'c0000000-0000-4000-8000-000000000021'),
  1,
  'CONTROL operator sees the lot staged at their own machine'
);

select is(
  (select count(*)::int from public.lot
   where id = 'c0000000-0000-4000-8000-000000000022'),
  0,
  'ATTACK operator SELECTs a lot staged at another machine -> zero rows'
);

select is(
  (select count(*)::int from public.coil_receipt),
  0,
  'ATTACK operator reads coil_receipt -- supplier and cost are not theirs -> zero rows'
);

-- ATTACK: approve.
--
-- Two statements, because they fail at different layers and both matter. The
-- second is pure RLS: stamping the approval columns while leaving status alone
-- is refused by this module's WITH CHECK and by nothing else. The first is the
-- literal attack from the brief; it is intercepted earlier, by M03's balance
-- gate on the status transition, which is a stricter barrier than RLS -- so the
-- assertion is that it errors and the card does not move, not which layer said no.
select alike(
  pg_temp.attempt($$ update public.job_card set status = 'approved'
                     where id = 'c0000000-0000-4000-8000-000000000010' $$),
  'error%',
  'ATTACK operator UPDATEs job_card SET status = ''approved'' -> refused'
);

select is(
  (select status::text from public.job_card
   where id = 'c0000000-0000-4000-8000-000000000010'),
  'draft',
  'and the card is still draft afterwards'
);

select is(
  pg_temp.attempt($$ update public.job_card
                     set approved_by = (select worker_sup from fx), approved_at = now()
                     where id = 'c0000000-0000-4000-8000-000000000010' $$),
  'error 42501',
  'ATTACK operator stamps the approval columns without touching status -> refused by RLS'
);

select is(
  pg_temp.attempt($$ update public.job_card
                     set status = 'rejected', rejection_note = 'nothing to see here'
                     where id = 'c0000000-0000-4000-8000-000000000010' $$),
  'error 42501',
  'ATTACK operator decides their own card''s verdict -> refused by RLS'
);

-- ATTACK: file a card somewhere they are not.
select is(
  pg_temp.attempt($$ insert into public.job_card
                       (plant_id, process_type, machine_id, shift_id, worker_id, shift_date)
                     select plant1, 'slitting', machine_slt, open_shift, worker_opr, current_date
                     from fx $$),
  'error 42501',
  'ATTACK operator INSERTs a job_card for a different machine -> refused'
);

select is(
  pg_temp.attempt($$ insert into public.job_card
                       (plant_id, process_type, machine_id, shift_id, worker_id, shift_date)
                     select plant1, 'pickling', machine_pkl, closed_shift, worker_opr, current_date
                     from fx $$),
  'error 42501',
  'ATTACK operator INSERTs into a shift that is not currently open -> refused'
);

select is(
  pg_temp.attempt($$ insert into public.job_card
                       (plant_id, process_type, machine_id, shift_id, worker_id, shift_date)
                     select plant1, 'pickling', machine_pkl, open_shift, worker_sup, current_date
                     from fx $$),
  'error 42501',
  'ATTACK operator files a card under another worker''s name -> refused'
);

-- ATTACK: edit a card that has left draft. The USING clause filters it away, so
-- this is the silent form of denial -- correct, because a row an operator may
-- not edit should look the same as a row that is not there.
-- M14 (0028) widened the USING clause to let an operator reach a card that was
-- REJECTED back to them -- rejection is the one transition whose purpose is to
-- return work. The WITH CHECK still refuses to leave it there, so a correction
-- that does not resubmit is denied outright rather than silently filtered.
select is(
  pg_temp.attempt($$ update public.job_card set loss_kg = 999.000
                     where id = 'c0000000-0000-4000-8000-000000000013' $$),
  'error 42501',
  'ATTACK operator edits a rejected card without sending it back -> refused'
);

select is(
  (select loss_kg from public.job_card where id = 'c0000000-0000-4000-8000-000000000013'),
  0.000,
  'and that card''s weight is untouched'
);

-- Controls: the operator can do their actual job.
select is(
  pg_temp.attempt($$ insert into public.job_card
                       (plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
                     select plant1, 'pickling', machine_pkl, open_shift, worker_opr, current_date, 0.000
                     from fx $$),
  'affected 1',
  'CONTROL operator INSERTs a card at their own machine in the open shift'
);

select is(
  pg_temp.attempt($$ insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
                     select plant1, 'c0000000-0000-4000-8000-000000000010',
                            'c0000000-0000-4000-8000-000000000021', 100.000
                     from fx $$),
  'affected 1',
  'CONTROL operator INSERTs job_input against their own open card'
);

select is(
  pg_temp.attempt($$ insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
                     select plant1, 'c0000000-0000-4000-8000-000000000011',
                            'c0000000-0000-4000-8000-000000000021', 100.000
                     from fx $$),
  'error 42501',
  'ATTACK operator INSERTs job_input against another machine''s card -> refused'
);

-- ===========================================================================
-- SUPERVISOR
-- ===========================================================================
--
-- DP-01 M04: may change status, approved_by, approved_at and rejection_note.
-- Nothing else, and nothing outside their plant.

reset role;
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000003'),
  'supervisor',
  'a signed supervisor token resolves to the supervisor role'
);

select is(
  pg_temp.attempt($$ update public.job_card set loss_kg = 999.000
                     where id = 'c0000000-0000-4000-8000-000000000010' $$),
  'error 42501',
  'ATTACK supervisor UPDATEs a weight column on job_card -> refused'
);

select is(
  pg_temp.attempt($$ update public.job_card set machine_id = (select machine_slt from fx)
                     where id = 'c0000000-0000-4000-8000-000000000010' $$),
  'error 42501',
  'ATTACK supervisor moves a job card to another machine -> refused'
);

select is(
  pg_temp.attempt($$ update public.job_card set worker_id = (select worker_sup from fx)
                     where id = 'c0000000-0000-4000-8000-000000000010' $$),
  'error 42501',
  'ATTACK supervisor reassigns who did the work -> refused'
);

-- Another plant's card is filtered out by the USING clause, so no trigger and no
-- WITH CHECK is ever reached -- the row simply is not there.
select is(
  pg_temp.attempt($$ update public.job_card
                     set status = 'approved', approved_by = (select worker_sup from fx),
                         approved_at = now()
                     where id = 'c0000000-0000-4000-8000-000000000012' $$),
  'affected 0',
  'ATTACK supervisor approves a card in another plant -> no row matched'
);

select is(
  (select count(*)::int from public.job_card
   where id = 'c0000000-0000-4000-8000-000000000012'),
  0,
  'and that card is not even visible to them'
);

select is(
  pg_temp.attempt($$ insert into public.job_card
                       (plant_id, process_type, machine_id, shift_id, worker_id, shift_date)
                     select plant1, 'pickling', machine_pkl, open_shift, worker_opr, current_date
                     from fx $$),
  'error 42501',
  'ATTACK supervisor creates production records of their own -> refused'
);

select is(
  pg_temp.attempt($$ update public.job_card
                     set status = 'rejected', rejection_note = 'weights do not add up'
                     where id = 'c0000000-0000-4000-8000-000000000010' $$),
  'affected 1',
  'CONTROL supervisor rejects a card in their own plant -- the approve/reject transition works'
);

-- ===========================================================================
-- OFFICE
-- ===========================================================================
--
-- DP-01 M04: full CRUD on master data, SELECT on production, no approve and no
-- job_card UPDATE at all.

reset role;
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000002'),
  'office',
  'a signed office token resolves to the office role'
);

select is(
  pg_temp.attempt($$ update public.job_card set status = 'approved'
                     where id = 'c0000000-0000-4000-8000-000000000010' $$),
  'affected 0',
  'ATTACK office UPDATEs job_card.status -> no row matched, there is no office UPDATE policy'
);

select is(
  (select count(*)::int from public.job_card
   where id = 'c0000000-0000-4000-8000-000000000010'),
  1,
  'CONTROL office does read job_card -- they are denied the write, not the sight'
);

select is(
  pg_temp.attempt($$ insert into public.supplier (plant_id, name)
                     select plant1, 'Test Supplier Ltd' from fx $$),
  'affected 1',
  'CONTROL office creates master data'
);

-- SYSTEM_DESIGN §4: "no hard deletes anywhere". There is no DELETE policy on any
-- table in this schema, so RLS filters every row out of the DELETE's reach --
-- regardless of what a later migration grants, and 0018 does grant DELETE on
-- this table to authenticated. The denial is silent, as USING denials always
-- are, so the row itself is checked immediately after.
select is(
  pg_temp.attempt($$ delete from public.supplier where name = 'Test Supplier Ltd' $$),
  'affected 0',
  'ATTACK office hard-deletes a supplier -> no row matched, even though DELETE was granted'
);

select is(
  (select count(*)::int from public.supplier where name = 'Test Supplier Ltd'),
  1,
  'and the supplier is still there'
);

-- ===========================================================================
-- OWNER
-- ===========================================================================
--
-- SYSTEM_DESIGN §6: "Read-only dashboards. No entry." DP-01 M04 narrows that
-- further: reporting views only, no base-table access. There is no owner policy
-- anywhere, so an owner token currently reads nothing at all -- which is the
-- correct state until M16/M17 build the views.

reset role;

-- The zeros below are the point of the section, so first establish that they
-- are RLS refusing and not an empty database agreeing. Read as postgres, which
-- has BYPASSRLS: every one of these tables has rows in it right now.
--
-- Without this, the whole owner section passes unchanged against a schema with
-- no policies at all, provided nobody had inserted anything -- the instrument
-- reporting the reading it was built to expect.
select ok(
  (select count(*) from public.plant)        > 0 and
  (select count(*) from public.shift)        > 0 and
  (select count(*) from public.machine)      > 0 and
  (select count(*) from public.worker)       > 0 and
  (select count(*) from public.lot)          > 0 and
  (select count(*) from public.coil_receipt) > 0 and
  (select count(*) from public.audit_log)    > 0,
  'every table the owner attack reads is non-empty, so its zeros mean refusal'
);

select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000001'),
  'owner',
  'a signed owner token resolves to the owner role'
);

select is(
  (select count(*)::int from public.job_card),
  0,
  'ATTACK owner SELECTs from job_card directly -> zero rows'
);

select is(
  (select count(*) from public.plant)
  + (select count(*) from public.shift)
  + (select count(*) from public.machine)
  + (select count(*) from public.worker)
  + (select count(*) from public.lot)
  + (select count(*) from public.coil_receipt)
  + (select count(*) from public.audit_log),
  0::bigint,
  'ATTACK owner SELECTs any base table -> zero rows from every one of them'
);

select is(
  pg_temp.attempt($$ insert into public.supplier (plant_id, name)
                     select plant1, 'Owner Holdings' from fx $$),
  'error 42501',
  'ATTACK owner INSERTs into a master data table -> refused'
);

select is(
  pg_temp.attempt($$ insert into public.job_card
                       (plant_id, process_type, machine_id, shift_id, worker_id, shift_date)
                     select plant1, 'pickling', machine_pkl, open_shift, worker_opr, current_date
                     from fx $$),
  'error 42501',
  'ATTACK owner INSERTs a job card -> refused'
);

-- ===========================================================================
-- ANONYMOUS
-- ===========================================================================
--
-- The anon key ships inside the app bundle and is therefore public. There is no
-- unauthenticated surface in this system, so anon is refused at the privilege
-- gate -- before any policy is consulted.

reset role;
select is(
  pg_temp.sign_in(null, 'anon'),
  null::text,
  'an anonymous token resolves to no application role at all'
);

select is(
  pg_temp.attempt($$ select 1 from public.job_card $$),
  'error 42501',
  'ATTACK anonymous JWT reads job_card -> refused'
);

-- anon cannot even ask the database who it is. authz holds SECURITY DEFINER
-- functions that read the worker table past its RLS; execute is granted to
-- authenticated and service_role, and deliberately not to the key that ships
-- inside the app bundle.
select is(
  pg_temp.attempt($$ select authz.user_role() $$),
  'error 42501',
  'ATTACK anonymous JWT calls the identity helpers -> refused'
);

select is(
  pg_temp.attempt($$ select 1 from public.plant $$) || ' / ' ||
  pg_temp.attempt($$ select 1 from public.audit_log $$) || ' / ' ||
  pg_temp.attempt($$ select 1 from public.supplier $$),
  'error 42501 / error 42501 / error 42501',
  'ATTACK anonymous JWT reads master data, the audit log and reference data -> all refused'
);

reset role;
select * from finish();
rollback;
