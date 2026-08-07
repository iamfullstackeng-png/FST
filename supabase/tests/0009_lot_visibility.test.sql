-- 0007_lot_visibility.test.sql  --  M08 Part B, the M04 contract
--
-- M04 shipped operator lot visibility as `lot.location = <machine code>`, and
-- flagged it: every lot.location was NULL, so operators saw nothing, and M08 was
-- to stamp the column. This file is the contract being honoured -- written
-- first, failing, before the migrations that satisfy it.
--
-- It also changes the convention, which M08 was invited to do if it turned out
-- to be wrong. It is wrong, and the last test in this file is why: machine.code
-- is master data that office can edit (0016, machine_update_office). An
-- authorization predicate that matches on editable free text means renaming a
-- machine silently changes who can see which steel, with no error and no
-- migration. lot.current_machine_id is a foreign key, and a foreign key cannot
-- do that.
--
-- lot.location survives as what its name says -- the physical spot, "Bay 2,
-- rack 3" -- and carries no authorization weight at all.

begin;
select plan(21);

-- ===========================================================================
-- Signed JWTs -- same mechanism as 0006_rls.test.sql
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

-- ===========================================================================
-- Fixtures
-- ===========================================================================
--
-- The seeded operator W-OPR-01 is at PKL-01. SLT-01 is the machine they must
-- never see across.

set local request.jwt.claims = '{"sub":"0f5e5f52-1111-4000-8000-000000000004","role":"authenticated"}';

create temporary table fx as
select
  '0f5e5f52-0000-4000-8000-000000000001'::uuid                      as plant1,
  (select id from public.machine     where code = 'PKL-01')         as machine_pkl,
  (select id from public.machine     where code = 'SLT-01')         as machine_slt,
  (select id from public.worker      where code = 'W-OPR-01')       as worker_opr,
  (select id from public.supplier    where name = 'Amreli Steels')  as supplier1,
  (select id from public.steel_grade where code = 'CR-HR')          as grade1,
  authz.current_shift()                                             as open_shift;

set local request.jwt.claims = '';
grant select on fx to authenticated;

insert into public.coil_receipt
  (id, plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
   declared_kg, actual_kg, rust_condition)
select 'e0000000-0000-4000-8000-000000000001', plant1, supplier1, grade1,
       'HEAT-VIS-1', 2.00, 1250.00, 5000.000, 4950.000, 'light'
from fx;

-- Staged at the operator's own machine.
insert into public.lot
  (id, plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm,
   thickness_mm, current_machine_id, location)
select 'e0000000-0000-4000-8000-000000000010', plant1, 'LOT-VIS-MINE', 'coil',
       'e0000000-0000-4000-8000-000000000001', 2000.000, 1250.00, 2.00,
       machine_pkl, 'Bay 2, rack 3'
from fx;

-- Staged at another machine in the same plant.
insert into public.lot
  (id, plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm,
   thickness_mm, current_machine_id, location)
select 'e0000000-0000-4000-8000-000000000011', plant1, 'LOT-VIS-THEIRS', 'coil',
       'e0000000-0000-4000-8000-000000000001', 1500.000, 1250.00, 2.00,
       machine_slt, 'Bay 4'
from fx;

-- In the plant, standing nowhere in particular. Nobody on the floor owns it.
insert into public.lot
  (id, plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm,
   thickness_mm, current_machine_id)
select 'e0000000-0000-4000-8000-000000000012', plant1, 'LOT-VIS-NOWHERE', 'coil',
       'e0000000-0000-4000-8000-000000000001', 900.000, 1250.00, 2.00, null
from fx;

-- A lot the operator already drew onto a card at their machine. Its status has
-- left 'available', and they must still be able to see what they consumed.
insert into public.lot
  (id, plant_id, lot_code, lot_type, coil_receipt_id, weight_kg, width_mm,
   thickness_mm, current_machine_id, status)
select 'e0000000-0000-4000-8000-000000000013', plant1, 'LOT-VIS-CONSUMED', 'coil',
       'e0000000-0000-4000-8000-000000000001', 800.000, 1250.00, 2.00,
       machine_slt, 'consumed'
from fx;

insert into public.job_card
  (id, plant_id, process_type, machine_id, shift_id, worker_id, shift_date, loss_kg)
select 'e0000000-0000-4000-8000-000000000020', plant1, 'pickling',
       machine_pkl, open_shift, worker_opr, current_date, 0.000
from fx;

insert into public.job_input (plant_id, job_card_id, lot_id, weight_kg)
select plant1, 'e0000000-0000-4000-8000-000000000020',
       'e0000000-0000-4000-8000-000000000013', 800.000
from fx;

-- A third plant with its own machine, for the cross-plant staging test at the
-- end. Created here, as postgres, because office cannot create plants it is not
-- in and the operator certainly cannot.
insert into public.plant (id, code, name)
values ('e0000000-0000-4000-8000-0000000000f1', 'FSF-03', 'Third Plant');

insert into public.machine (id, plant_id, code, name_en, name_ur, process_type)
values ('e0000000-0000-4000-8000-0000000000f2',
        'e0000000-0000-4000-8000-0000000000f1', 'PKL-03',
        'Pickling line 3', 'پکلنگ لائن ۳', 'pickling');

-- ===========================================================================
-- Structure -- the column and the policy must agree
-- ===========================================================================

select has_column('public', 'lot', 'current_machine_id',
  'lot carries the machine it is standing at');

select col_type_is('public', 'lot', 'current_machine_id', 'uuid',
  'lot.current_machine_id is a uuid, not a code string');

-- fk_ok() cannot express this one, and the reason it cannot is the point: the
-- key is composite. Tying (current_machine_id, plant_id) to machine(id,
-- plant_id) makes "a lot in plant A standing at plant B's machine"
-- unrepresentable rather than merely unlikely.
select is(
  (select pg_get_constraintdef(c.oid)
   from pg_constraint c
   where c.conrelid = 'public.lot'::regclass
     and c.conname = 'lot_current_machine_same_plant'),
  'FOREIGN KEY (current_machine_id, plant_id) REFERENCES machine(id, plant_id) ON DELETE RESTRICT',
  'lot.current_machine_id is a foreign key, composite with plant_id'
);

-- The point of the change. A policy that reads lot.location is matching on
-- editable free text.
select is_empty(
  $$ select policyname from pg_policies
     where schemaname = 'public' and tablename = 'lot'
       and coalesce(qual, '') like '%location%' $$,
  'no lot policy resolves visibility through lot.location'
);

select isnt_empty(
  $$ select policyname from pg_policies
     where schemaname = 'public' and tablename = 'lot'
       and coalesce(qual, '') like '%current_machine_id%' $$,
  'the operator lot policy resolves visibility through current_machine_id'
);

-- A view that is SECURITY DEFINER would hand the operator every lot in the
-- plant and no test of the underlying policy would notice.
select is(
  (select c.reloptions::text from pg_class c
   where c.oid = 'public.v_lot_current'::regclass),
  '{security_invoker=true}',
  'v_lot_current is security_invoker -- the operator''s own policies still apply through it'
);

-- ===========================================================================
-- THE CONTRACT
-- ===========================================================================

reset role;
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000004'),
  'operator',
  'signed in as the operator at PKL-01'
);

select is(
  (select count(*)::int from public.lot
   where id = 'e0000000-0000-4000-8000-000000000010'),
  1,
  'CONTRACT operator at machine A sees the lot standing at A'
);

select is(
  (select count(*)::int from public.lot
   where id = 'e0000000-0000-4000-8000-000000000011'),
  0,
  'CONTRACT operator at machine A does not see the lot standing at B'
);

select is(
  (select count(*)::int from public.lot
   where id = 'e0000000-0000-4000-8000-000000000012'),
  0,
  'a lot standing at no machine is not visible on the floor'
);

select is(
  (select count(*)::int from public.lot
   where id = 'e0000000-0000-4000-8000-000000000013'),
  1,
  'a lot already drawn onto their card stays visible after it leaves available'
);

select is(
  (select string_agg(lot_code, ',' order by lot_code) from public.lot
   where lot_code like 'LOT-VIS-%'),
  'LOT-VIS-CONSUMED,LOT-VIS-MINE',
  'and those two lots are the whole of what the operator can see'
);

-- ===========================================================================
-- The same contract through v_lot_current, which is what the picker reads
-- ===========================================================================

select is(
  (select string_agg(lot_code, ',' order by lot_code) from public.v_lot_current
   where lot_code like 'LOT-VIS-%'),
  'LOT-VIS-MINE',
  'v_lot_current offers the operator exactly the available lot at their machine'
);

select is(
  (select machine_code from public.v_lot_current
   where lot_code = 'LOT-VIS-MINE'),
  'PKL-01',
  'and names the machine it is standing at'
);

select is(
  (select stage::text from public.v_lot_current where lot_code = 'LOT-VIS-MINE'),
  'pickling',
  'and the stage that machine performs'
);

-- ===========================================================================
-- Supervisor and office are unaffected by machine scoping
-- ===========================================================================

reset role;
select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000003'),
  'supervisor',
  'signed in as the supervisor'
);

-- Scoped to this file's fixtures: the database is not empty, and counting every
-- lot in the plant would make this pass or fail on what another test left.
select is(
  (select count(*)::int from public.lot where lot_code like 'LOT-VIS-%'),
  4,
  'CONTROL supervisor sees every lot in the plant, wherever it is standing'
);

-- ===========================================================================
-- Why the convention changed
-- ===========================================================================
--
-- Office may rename a machine (0016, machine_update_office). Under the M04
-- convention -- lot.location matched against machine.code -- this statement
-- would silently blind the operator to the steel in front of them: the lot's
-- location text still says PKL-01, the machine now says PKL-1A, the join stops
-- matching, and nothing raises. Under a foreign key it is a non-event.

reset role;
update public.machine set code = 'PKL-1A'
where id = (select machine_pkl from fx);

select is(
  pg_temp.sign_in('0f5e5f52-1111-4000-8000-000000000004'),
  'operator',
  'signed back in as the operator after their machine was renamed'
);

select is(
  (select count(*)::int from public.lot
   where id = 'e0000000-0000-4000-8000-000000000010'),
  1,
  'renaming the machine does not change which lots the operator can see'
);

select is(
  (select machine_code from public.v_lot_current where lot_code = 'LOT-VIS-MINE'),
  'PKL-1A',
  'and the picker follows the rename rather than losing the lot'
);

-- And the composite key doing its job: a lot cannot be parked at a machine
-- belonging to someone else's plant, which under the old text-match convention
-- was merely a string that happened not to collide.
reset role;

select throws_ok(
  $$ update public.lot set current_machine_id = 'e0000000-0000-4000-8000-0000000000f2'
     where id = 'e0000000-0000-4000-8000-000000000010' $$,
  '23503',
  null,
  'a lot cannot be staged at a machine in another plant'
);

reset role;
select * from finish();
rollback;
