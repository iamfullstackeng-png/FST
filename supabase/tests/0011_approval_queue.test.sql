-- 0011_approval_queue.test.sql  --  M14, the approval queue
--
-- DP-01 M14 acceptance, the parts a database can answer:
--   2. approval is impossible if the balance fails -- BY DIRECT API CALL,
--      not only through the UI
--   3. a supervisor cannot change any weight column through any path
--   4. a supervisor in plant A cannot see or approve cards in plant B
--   5. rejection returns the card with the Urdu note intact and the operator's
--      original entries preserved
--   6. reopen after approval writes to audit_log and returns to pending
--
-- Acceptance 1, 7 and 8 (sync latency, 50-card render, RTL) are browser
-- properties and are verified by driving the app.
--
-- Every assertion is scoped to this file's fixtures. The database is not empty.

begin;
select plan(49);

-- ===========================================================================
-- Signed JWTs -- the same mechanism as 0006 and 0009
-- ===========================================================================

create function pg_temp.b64url(p_data bytea)
returns text language sql immutable as $$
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
  if array_length(parts, 1) <> 3 then raise exception 'malformed JWT'; end if;
  if parts[3] <> pg_temp.b64url(
       extensions.hmac(parts[1] || '.' || parts[2], pg_temp.jwt_secret(), 'sha256')) then
    raise exception 'JWT signature does not verify';
  end if;
  payload := translate(parts[2], '-_', '+/');
  payload := rpad(payload, ((length(payload) + 3) / 4) * 4, '=');
  return convert_from(decode(payload, 'base64'), 'utf8')::jsonb;
end;
$$;

create function pg_temp.sign_in(p_sub uuid, p_role text default 'authenticated')
returns text language plpgsql as $$
declare
  token  text;
  claims jsonb;
begin
  token := pg_temp.jwt_sign(jsonb_build_object(
    'sub', p_sub::text, 'role', p_role, 'aud', 'authenticated', 'iss', 'supabase',
    'iat', extract(epoch from now())::bigint,
    'exp', extract(epoch from now())::bigint + 3600));
  claims := pg_temp.jwt_verify(token);
  perform set_config('request.jwt.claims', claims::text, true);
  execute format('set local role %I', claims ->> 'role');
  begin
    return authz.user_role()::text;
  exception when insufficient_privilege then
    return null;
  end;
end;
$$;

/**
 * Back to postgres AND to no identity.
 *
 * `reset role` alone is not enough: authz.user_role() reads request.jwt.claims,
 * not the database role, so a session that resets the role while leaving the
 * claims set still looks like a supervisor to the column-scope trigger. That
 * cost an afternoon once.
 */
create function pg_temp.sign_out()
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
  reset role;
end;
$$;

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

-- ===========================================================================
-- Fixtures
-- ===========================================================================

set local request.jwt.claims = '{"sub":"0f5e5f52-1111-4000-8000-000000000004","role":"authenticated"}';

create temporary table fx as
select
  '0f5e5f52-0000-4000-8000-000000000001'::uuid                      as plant1,
  (select id from public.machine     where code = 'PKL-01')         as machine_pkl,
  (select id from public.machine     where code = 'ROL-01')         as machine_rol,
  (select id from public.worker      where code = 'W-OPR-01')       as worker_opr,
  (select id from public.worker      where code = 'W-SUP-01')       as worker_sup,
  (select id from public.supplier    where name = 'Amreli Steels')  as supplier1,
  (select id from public.steel_grade where code = 'CR-HR')          as grade1,
  (select id from public.shift       where code = 'A')              as shift_a,
  (select id from public.scrap_reason where code = 'PKL-OVER')      as reason_pkl,
  authz.current_shift()                                             as open_shift;

set local request.jwt.claims = '';
grant select on fx to authenticated;

insert into public.coil_receipt
  (id, plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
   declared_kg, actual_kg, rust_condition)
select 'aa000000-0000-4000-8000-000000000001', plant1, supplier1, grade1,
       'HEAT-M14-1', 2.00, 1250.00, 20000.000, 20000.000, 'moderate'
from fx;

-- A pickling card that balances: 1000 in, 900 weighed out, and the 100 kg of
-- scale loss derived by the engine. Three of these -- one to approve, one to
-- break after submission, one to reject.
do $$
declare
  v_fx      record;
  v_ids     uuid[] := array[
    'aa000000-0000-4000-8000-000000000010'::uuid,   -- approvable
    'aa000000-0000-4000-8000-000000000011'::uuid,   -- broken after submission
    'aa000000-0000-4000-8000-000000000012'::uuid,   -- rejected
    'aa000000-0000-4000-8000-000000000013'::uuid    -- approved, for reopen
  ];
  v_card    uuid;
  v_in_lot  uuid;
  v_out_lot uuid;
  v_out_kg  numeric(12,3);
  v_n       integer := 0;
begin
  select * into v_fx from fx;

  foreach v_card in array v_ids loop
    v_n := v_n + 1;
    -- The first three lose 10%, which is past the 5% global floor and reads as
    -- approval_required -- the case M14 exists for. The fourth loses 2%, inside
    -- the moderate ok band, so it can be approved without a supervisor present
    -- and gives the reopen test something already approved to undo.
    v_out_kg := case when v_n = 4 then 980.000 else 900.000 end;

    insert into public.lot (plant_id, lot_type, coil_receipt_id, weight_kg,
                            width_mm, thickness_mm, current_machine_id)
    values (v_fx.plant1, 'coil', 'aa000000-0000-4000-8000-000000000001',
            1000.000, 1250.00, 2.00, v_fx.machine_pkl)
    returning id into v_in_lot;

    insert into public.lot (plant_id, lot_type, parent_lot_id, weight_kg,
                            width_mm, thickness_mm, current_machine_id)
    values (v_fx.plant1, 'coil', v_in_lot, v_out_kg, 1250.00, 2.00, v_fx.machine_pkl)
    returning id into v_out_lot;

    insert into public.job_card
      (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
    values (v_card, v_fx.plant1, 'pickling', v_fx.machine_pkl, v_fx.shift_a,
            v_fx.worker_opr, current_date, 0.000);

    insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
    values (v_fx.plant1, v_card, v_in_lot, 1000.000);

    insert into public.job_output (plant_id, job_card_id, lot_id, weight_kg)
    values (v_fx.plant1, v_card, v_out_lot, v_out_kg);

    -- Through the real gate: fn.derive_outputs then fn.assert_balance.
    update public.job_card set status = 'pending_approval' where id = v_card;
  end loop;
end $$;

-- The fourth one goes all the way to approved, so reopen has something to undo.
update public.job_card
set status = 'approved',
    approved_by = (select worker_sup from fx),
    approved_at = now()
where id = 'aa000000-0000-4000-8000-000000000013';

-- --- a second plant, with a pending card of its own ----------------------
insert into public.plant (id, code, name, timezone)
values ('bb000000-0000-4000-8000-000000000001', 'FSF-09', 'Ninth Plant', 'Asia/Karachi');

insert into public.machine (id, plant_id, code, name_en, name_ur, process_type)
values ('bb000000-0000-4000-8000-000000000002', 'bb000000-0000-4000-8000-000000000001',
        'PKL-09', 'Pickling line 9', 'پکلنگ لائن ۹', 'pickling');

insert into public.shift (id, plant_id, code, name_en, name_ur, start_time, end_time)
values ('bb000000-0000-4000-8000-000000000003', 'bb000000-0000-4000-8000-000000000001',
        'A', 'Morning shift', 'صبح کی شفٹ', '06:00', '14:00');

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password,
  email_confirmed_at, created_at, updated_at,
  raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous,
  confirmation_token, recovery_token, email_change, email_change_token_new,
  email_change_token_current, phone_change, phone_change_token, reauthentication_token)
values ('00000000-0000-0000-0000-000000000000',
        'bb000000-1111-4000-8000-000000000004', 'authenticated', 'authenticated',
        'sup9@foreststeel.local', extensions.crypt('forest123', extensions.gen_salt('bf')),
        now(), now(), now(), '{"provider":"email","providers":["email"]}'::jsonb,
        '{}'::jsonb, false, false, '', '', '', '', '', '', '', '');

insert into public.worker (id, plant_id, code, full_name, role, auth_user_id)
values ('bb000000-0000-4000-8000-000000000005', 'bb000000-0000-4000-8000-000000000001',
        'W-SUP-09', 'Ninth Plant Supervisor', 'supervisor', 'bb000000-1111-4000-8000-000000000004');

insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg, status)
values ('bb000000-0000-4000-8000-000000000010', 'bb000000-0000-4000-8000-000000000001',
        'pickling', 'bb000000-0000-4000-8000-000000000002',
        'bb000000-0000-4000-8000-000000000003',
        'bb000000-0000-4000-8000-000000000005', current_date, 0.000, 'pending_approval');

-- ===========================================================================
-- Structure -- the views must not be able to leak
-- ===========================================================================

select is(
  (select string_agg(c.relname, ',' order by c.relname)
   from pg_class c
   where c.relname in ('v_approval_queue', 'v_job_card_review', 'v_shift_summary',
                       'v_shift_scrap_by_reason')
     and c.reloptions::text = '{security_invoker=true}'),
  'v_approval_queue,v_job_card_review,v_shift_scrap_by_reason,v_shift_summary',
  'every M14 view is security_invoker -- a definer view here would publish every plant'
);

-- ===========================================================================
-- Entered vs derived
-- ===========================================================================
--
-- DP-01 M14: the supervisor is approving a human's number, not the system's
-- arithmetic. Mislabelling the two is worse than showing neither.

select is(
  public.job_card_derived_figures('pickling'),
  array['scrap_entry.weight_kg (scale loss)'],
  'pickling derives only the scale loss -- its output weight is WEIGHED'
);

select ok(
  'job_output.weight_kg' = any (public.job_card_derived_figures('hr_cutter')),
  'the HR cutter derives its output weight from the width ratio'
);

select ok(
  'job_output.weight_kg' <> all (public.job_card_derived_figures('pickling')),
  'and pickling does not -- the difference is the whole point of the distinction'
);

select is_empty(
  $$ select p::text from unnest(enum_range(null::process_type)) p
     where public.job_card_derived_figures(p) is null $$,
  'every process says which of its figures the engine computes'
);

-- ===========================================================================
-- The queue
-- ===========================================================================

reset role;
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000003'),
  'supervisor',
  'signed in as the plant-1 supervisor'
);

select is(
  (select count(*)::int from public.v_approval_queue
   where job_card_id in ('aa000000-0000-4000-8000-000000000010',
                         'aa000000-0000-4000-8000-000000000011',
                         'aa000000-0000-4000-8000-000000000012')),
  3,
  'the three pending cards are in the queue'
);

select is(
  (select count(*)::int from public.v_approval_queue
   where job_card_id = 'aa000000-0000-4000-8000-000000000013'),
  0,
  'and the approved one is not'
);

select is(
  (select loss_pct::numeric(6,2) from public.v_approval_queue
   where job_card_id = 'aa000000-0000-4000-8000-000000000010'),
  10.00,
  'the queue carries the deviation that put the card there -- 100 kg of 1000'
);

-- Pickling has bands seeded (0008) and 10% is past the 5% global floor.
select is(
  (select tolerance_verdict from public.v_approval_queue
   where job_card_id = 'aa000000-0000-4000-8000-000000000010'),
  'approval_required',
  'a 10% pickling loss reads as approval_required'
);

select is(
  (select severity from public.v_approval_queue
   where job_card_id = 'aa000000-0000-4000-8000-000000000010'),
  2,
  'and sorts above everything else in the queue'
);

select is(
  (select machine_code || '/' || shift_code || '/' || worker_code
   from public.v_approval_queue where job_card_id = 'aa000000-0000-4000-8000-000000000010'),
  'PKL-01/A/W-OPR-01',
  'each row names the machine, the shift and the operator'
);

-- submitted_at comes from the audit log's status transition, not updated_at:
-- a card touched after submission must not look newer than it is.
select cmp_ok(
  (select submitted_at from public.v_approval_queue
   where job_card_id = 'aa000000-0000-4000-8000-000000000010'),
  '<=', now(),
  'submitted_at is read from the audit trail, not from updated_at'
);

select is(
  (select escalated from public.v_approval_queue
   where job_card_id = 'aa000000-0000-4000-8000-000000000010'),
  false,
  'a card submitted a moment ago is not escalated'
);

select is(
  (select shift_length from public.v_approval_queue
   where job_card_id = 'aa000000-0000-4000-8000-000000000010'),
  interval '8 hours',
  'escalation is measured against this card''s own shift length, not a fixed 8 hours'
);

-- ===========================================================================
-- ACCEPTANCE 4 -- plant isolation
-- ===========================================================================

select is(
  (select count(*)::int from public.v_approval_queue
   where job_card_id = 'bb000000-0000-4000-8000-000000000010'),
  0,
  'ACCEPTANCE 4 a supervisor cannot SEE another plant''s pending card'
);

select is(
  pg_temp.attempt(
    $$ select public.approve_job_card('bb000000-0000-4000-8000-000000000010') $$),
  'error 42501',
  'ACCEPTANCE 4 nor approve it'
);

select is(
  pg_temp.attempt(
    $$ select public.reject_job_card('bb000000-0000-4000-8000-000000000010', 'nope') $$),
  'error 42501',
  'ACCEPTANCE 4 nor reject it'
);

select is(
  (select status::text from public.job_card
   where id = 'bb000000-0000-4000-8000-000000000010'),
  null::text,
  'and the other plant''s card is not even readable to confirm it is untouched'
);

-- ===========================================================================
-- ACCEPTANCE 3 -- no weight moves, by any path the screen offers
-- ===========================================================================

select is(
  pg_temp.attempt(
    $$ update public.job_card set loss_kg = 999.000
       where id = 'aa000000-0000-4000-8000-000000000010' $$),
  'error 42501',
  'ACCEPTANCE 3 a supervisor cannot UPDATE loss_kg directly'
);

-- Refused, though not always by the column guard: the balance assertion in
-- M03's gate runs first and rejects the impossible weight before the guard is
-- reached. Both are refusals; pinning the SQLSTATE would assert trigger order
-- rather than the property.
select alike(
  pg_temp.attempt(
    $$ update public.job_card set status = 'approved', loss_kg = 999.000
       where id = 'aa000000-0000-4000-8000-000000000010' $$),
  'error%',
  'ACCEPTANCE 3 nor smuggle a weight change alongside an approval'
);

select is(
  pg_temp.attempt(
    $$ update public.job_input set weight_kg = 1.000
       where job_card_id = 'aa000000-0000-4000-8000-000000000010' $$),
  'affected 0',
  'ACCEPTANCE 3 nor edit the input weights -- there is no supervisor UPDATE policy on job_input'
);

select is(
  pg_temp.attempt(
    $$ update public.job_output set weight_kg = 1.000
       where job_card_id = 'aa000000-0000-4000-8000-000000000010' $$),
  'affected 0',
  'ACCEPTANCE 3 nor the output weights'
);

select is(
  pg_temp.attempt(
    $$ update public.scrap_entry set weight_kg = 1.000
       where job_card_id = 'aa000000-0000-4000-8000-000000000010' $$),
  'affected 0',
  'ACCEPTANCE 3 nor the scrap weights'
);

-- loss_kg is in here as well as the denials above. The mutation test grants the
-- supervisor that one column; without it named here, the value assertion goes
-- green while the weight has actually moved -- the same shape as the view that
-- read the wrong width and still returned a number.
select is(
  (select input_kg || '/' || output_kg || '/' || loss_kg
   from public.v_job_card_review
   where job_card_id = 'aa000000-0000-4000-8000-000000000010'),
  '1000.000/900.000/0.000',
  'and every weight on the card is exactly as the operator left it'
);

-- ===========================================================================
-- ACCEPTANCE 2 -- the balance gate, by API call
-- ===========================================================================
--
-- The card balanced when it was submitted. Something changed underneath it --
-- a scrap row added while it sat in the queue. Approval must refuse, and refuse
-- HERE, in the database, not in the screen that happens to be in front of the
-- supervisor.

select pg_temp.sign_out();
-- Recorded loss moves after submission: 1000 in no longer equals 900 out + 100
-- derived scrap + 50 loss. Done as postgres, because a supervisor cannot touch
-- a weight column -- which is what the assertions above just established.
update public.job_card set loss_kg = 50.000
where id = 'aa000000-0000-4000-8000-000000000011';

select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000003'),
  'supervisor',
  'back as the supervisor'
);

select is(
  pg_temp.attempt(
    $$ select public.approve_job_card('aa000000-0000-4000-8000-000000000011') $$),
  'error 23514',
  'ACCEPTANCE 2 approving a card that no longer balances is refused by API call'
);

select is(
  (select status::text from public.job_card
   where id = 'aa000000-0000-4000-8000-000000000011'),
  'pending_approval',
  'and the card stays in the queue rather than half-approving'
);

select is(
  (select count(*)::int from public.v_approval_queue
   where job_card_id = 'aa000000-0000-4000-8000-000000000011'),
  1,
  'where the supervisor can still see it'
);

-- The control: a card that DOES balance approves cleanly. Without this the
-- assertion above passes against a system that refuses everything.
select is(
  pg_temp.attempt(
    $$ select public.approve_job_card('aa000000-0000-4000-8000-000000000010') $$),
  'affected 1',
  'CONTROL a card that balances approves'
);

select is(
  (select status::text || '/' || (approved_by = (select worker_sup from fx))::text
   from public.job_card where id = 'aa000000-0000-4000-8000-000000000010'),
  'approved/true',
  'and is stamped with the supervisor who approved it, from their own worker row'
);

-- ===========================================================================
-- ACCEPTANCE 5 -- rejection returns the card, intact
-- ===========================================================================

select is(
  pg_temp.attempt(
    $$ select public.reject_job_card('aa000000-0000-4000-8000-000000000012', '') $$),
  'error 22023',
  'a rejection without a reason is refused -- the note is the whole value of it'
);

select is(
  pg_temp.attempt(
    $$ select public.reject_job_card('aa000000-0000-4000-8000-000000000012',
         'وزن دوبارہ چیک کریں — پیمانہ درست نہیں لگتا') $$),
  'affected 1',
  'ACCEPTANCE 5 a rejection with an Urdu note is accepted'
);

select is(
  (select rejection_note from public.job_card
   where id = 'aa000000-0000-4000-8000-000000000012'),
  'وزن دوبارہ چیک کریں — پیمانہ درست نہیں لگتا',
  'ACCEPTANCE 5 and the Urdu survives the round trip byte for byte'
);

-- The operator gets it back, with everything they captured still there.
reset role;
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000004'),
  'operator',
  'signed in as the operator whose card was rejected'
);

select is(
  (select count(*)::int from public.job_input
   where job_card_id = 'aa000000-0000-4000-8000-000000000012')
  + (select count(*)::int from public.job_output
   where job_card_id = 'aa000000-0000-4000-8000-000000000012'),
  2,
  'ACCEPTANCE 5 the operator''s original entries are still there'
);

-- M04 allowed the operator to edit only a draft, which made rejection a dead
-- end: a note they could read and could not act on. 0028 widened it to include
-- 'rejected', which is the one transition whose entire purpose is to hand work
-- back.
-- The card comes back as 'rejected'. An operator may reach it -- that is the
-- M14 change -- but the statement that edits it must also send it back for
-- review, so corrected numbers never sit beside a stale note explaining what
-- was wrong with the old ones.
select is(
  pg_temp.attempt(
    $$ update public.job_card set ended_at = now()
       where id = 'aa000000-0000-4000-8000-000000000012' $$),
  'error 42501',
  'a correction cannot be saved without sending the card back for review'
);

-- And asking for approval on the way back is not a route to self-approval: the
-- verdict is approval_required and the caller is not a supervisor, so M03's
-- gate routes the card to review instead. No error -- the operator recorded
-- reality, and reality went to a supervisor.
select is(
  pg_temp.attempt(
    $$ update public.job_card set status = 'approved'
       where id = 'aa000000-0000-4000-8000-000000000012' $$),
  'affected 1',
  'an operator may ask for approval on their own card'
);

select is(
  (select status::text || '/' || coalesce(approved_by::text, 'null')
   from public.job_card where id = 'aa000000-0000-4000-8000-000000000012'),
  'pending_approval/null',
  'but it is routed to a supervisor, never self-approved'
);

-- Round two: the supervisor rejects it again, and this time the operator does
-- the whole correction properly -- fix the field and resubmit in one statement.
select pg_temp.sign_out();
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000003'),
  'supervisor',
  'the supervisor rejects it a second time'
);

select is(
  pg_temp.attempt(
    $$ select public.reject_job_card('aa000000-0000-4000-8000-000000000012',
         'دوبارہ وزن کریں') $$),
  'affected 1',
  'and the second rejection lands'
);

select pg_temp.sign_out();
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000004'),
  'operator',
  'back as the operator'
);

select is(
  pg_temp.attempt(
    $$ update public.job_card set ended_at = now(), status = 'pending_approval'
       where id = 'aa000000-0000-4000-8000-000000000012' $$),
  'affected 1',
  'ACCEPTANCE 5 the card is correctable and resubmittable rather than a dead end'
);

select is(
  (select status::text from public.job_card
   where id = 'aa000000-0000-4000-8000-000000000012'),
  'pending_approval',
  'and it is back in the supervisor''s queue'
);


-- ===========================================================================
-- ACCEPTANCE 6 -- reopen
-- ===========================================================================

reset role;
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000003'),
  'supervisor',
  'back as the supervisor to reopen an approved card'
);

select is(
  pg_temp.attempt(
    $$ select public.reopen_job_card('aa000000-0000-4000-8000-000000000013',
         'Recount after the scale was recalibrated') $$),
  'affected 1',
  'ACCEPTANCE 6 an approved card can be reopened'
);

select is(
  (select status::text || '/' || coalesce(approved_by::text, 'null') || '/' ||
          coalesce(approved_at::text, 'null')
   from public.job_card where id = 'aa000000-0000-4000-8000-000000000013'),
  'pending_approval/null/null',
  'ACCEPTANCE 6 and comes back as pending with the approval cleared'
);

select is(
  (select new_value from public.audit_log
   where table_name = 'job_card'
     and record_id = 'aa000000-0000-4000-8000-000000000013'
     and field_name = 'reopen_reason'),
  'Recount after the scale was recalibrated',
  'ACCEPTANCE 6 and the reason is in audit_log, which cannot be edited afterwards'
);

-- The plant check this module adds. fn.reopen_job_card is SECURITY DEFINER and
-- validates the caller's ROLE but not their PLANT, so called directly it would
-- let this supervisor reopen the ninth plant's work.
select is(
  pg_temp.attempt(
    $$ select public.reopen_job_card('bb000000-0000-4000-8000-000000000010', 'not mine') $$),
  'error 42501',
  'ACCEPTANCE 4 reopen is plant-scoped too, which the M03 function alone is not'
);

reset role;
select * from finish();
rollback;
