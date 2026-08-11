-- supabase/seed.sql
--
-- Operational sample data for local development: six machines, three shifts,
-- and one worker per role with working logins.
--
-- Runs AFTER all migrations on `pnpm db:reset`. Configuration that the
-- application depends on (scrap reasons, tolerance bands, placeholder SKUs)
-- lives in migration 0008 instead, because it must exist in every environment.
-- Nothing in this file should ever reach production.
--
-- Local logins, all password `forest123`:
--   owner@foreststeel.local        owner       read-only dashboards
--   office@foreststeel.local       office      GRN, master data, reports
--   supervisor@foreststeel.local   supervisor  approval queue
--   operator@foreststeel.local     operator    PIN 123456, pickling line

do $$
declare
  v_plant_id constant uuid := '0f5e5f52-0000-4000-8000-000000000001';

  v_owner_uid      constant uuid := '0f5e5f52-1111-4000-8000-000000000001';
  v_office_uid     constant uuid := '0f5e5f52-1111-4000-8000-000000000002';
  v_supervisor_uid constant uuid := '0f5e5f52-1111-4000-8000-000000000003';
  v_operator_uid   constant uuid := '0f5e5f52-1111-4000-8000-000000000004';

  v_pickling_machine uuid;
begin

  -- -------------------------------------------------------------------------
  -- Machines -- one per process stage (SYSTEM_DESIGN §2)
  -- -------------------------------------------------------------------------
  insert into public.machine (plant_id, code, name_en, name_ur, process_type, location)
  values
    (v_plant_id, 'RCV-01', 'Receiving bay',   'وصولی بے',        'receipt',   'Yard'),
    (v_plant_id, 'HRC-01', 'HR cutter 1',     'ایچ آر کٹر ۱',    'hr_cutter', 'Bay 1'),
    (v_plant_id, 'PKL-01', 'Pickling line 1', 'پکلنگ لائن ۱',    'pickling',  'Bay 2'),
    (v_plant_id, 'ROL-01', 'Rolling mill 1',  'رولنگ مل ۱',      'rolling',   'Bay 3'),
    (v_plant_id, 'SLT-01', 'Slitter 1',       'سلٹر ۱',          'slitting',  'Bay 4'),
    (v_plant_id, 'MIL-01', 'Pipe mill 1',     'پائپ مل ۱',       'pipe_mill', 'Bay 5')
  on conflict (plant_id, code) do nothing;

  select id into v_pickling_machine
  from public.machine
  where plant_id = v_plant_id and code = 'PKL-01';

  -- -------------------------------------------------------------------------
  -- Shifts
  -- -------------------------------------------------------------------------
  -- C crosses midnight. crosses_midnight is generated (end_time <= start_time),
  -- so it cannot be set here and cannot be wrong. SYSTEM_DESIGN §4.
  insert into public.shift (plant_id, code, name_en, name_ur, start_time, end_time)
  values
    (v_plant_id, 'A', 'Morning shift', 'صبح کی شفٹ', '06:00', '14:00'),
    (v_plant_id, 'B', 'Evening shift', 'شام کی شفٹ', '14:00', '22:00'),
    (v_plant_id, 'C', 'Night shift',   'رات کی شفٹ', '22:00', '06:00')
  on conflict (plant_id, code) do nothing;

  -- -------------------------------------------------------------------------
  -- Auth users
  -- -------------------------------------------------------------------------
  -- Operators sign in by PIN, but still need an auth.users row: RLS scopes by
  -- auth.uid() and has no identity to work with otherwise (SYSTEM_DESIGN §6).
  -- The operator's password here is their PIN, so the same signInWithPassword
  -- path serves both login flows.
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password,
    email_confirmed_at, created_at, updated_at,
    raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous
  )
  values
    ('00000000-0000-0000-0000-000000000000', v_owner_uid, 'authenticated', 'authenticated',
     'owner@foreststeel.local', extensions.crypt('forest123', extensions.gen_salt('bf')),
     now(), now(), now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, false),

    ('00000000-0000-0000-0000-000000000000', v_office_uid, 'authenticated', 'authenticated',
     'office@foreststeel.local', extensions.crypt('forest123', extensions.gen_salt('bf')),
     now(), now(), now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, false),

    ('00000000-0000-0000-0000-000000000000', v_supervisor_uid, 'authenticated', 'authenticated',
     'supervisor@foreststeel.local', extensions.crypt('forest123', extensions.gen_salt('bf')),
     now(), now(), now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, false),

    ('00000000-0000-0000-0000-000000000000', v_operator_uid, 'authenticated', 'authenticated',
     'operator@foreststeel.local', extensions.crypt('123456', extensions.gen_salt('bf')),
     now(), now(), now(),
     '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, false)
  on conflict (id) do nothing;

  -- GoTrue scans these columns into Go strings, which cannot hold NULL, and the
  -- insert above leaves them unset. The symptom is not a login failure but a
  -- 500: "Database error querying schema", with the real cause only in the auth
  -- container log ("converting NULL to string is unsupported"). Every seeded
  -- account was unusable until this ran.
  --
  -- Set here rather than in the insert so the column list above stays readable
  -- and this stays findable by the error message.
  update auth.users
  set confirmation_token          = coalesce(confirmation_token, ''),
      recovery_token              = coalesce(recovery_token, ''),
      email_change                = coalesce(email_change, ''),
      email_change_token_new      = coalesce(email_change_token_new, ''),
      email_change_token_current  = coalesce(email_change_token_current, ''),
      phone_change                = coalesce(phone_change, ''),
      phone_change_token          = coalesce(phone_change_token, ''),
      reauthentication_token      = coalesce(reauthentication_token, '')
  where id in (v_owner_uid, v_office_uid, v_supervisor_uid, v_operator_uid);

  insert into auth.identities (
    provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  )
  values
    (v_owner_uid::text,      v_owner_uid,
     format('{"sub":"%s","email":"owner@foreststeel.local"}', v_owner_uid)::jsonb,
     'email', now(), now(), now()),
    (v_office_uid::text,     v_office_uid,
     format('{"sub":"%s","email":"office@foreststeel.local"}', v_office_uid)::jsonb,
     'email', now(), now(), now()),
    (v_supervisor_uid::text, v_supervisor_uid,
     format('{"sub":"%s","email":"supervisor@foreststeel.local"}', v_supervisor_uid)::jsonb,
     'email', now(), now(), now()),
    (v_operator_uid::text,   v_operator_uid,
     format('{"sub":"%s","email":"operator@foreststeel.local"}', v_operator_uid)::jsonb,
     'email', now(), now(), now())
  on conflict (provider, provider_id) do nothing;

  -- -------------------------------------------------------------------------
  -- Workers -- one per role (SYSTEM_DESIGN §6)
  -- -------------------------------------------------------------------------
  -- Only the operator carries a pin_hash and a machine_id. The
  -- worker_operator_has_machine constraint would reject an operator without one.
  insert into public.worker (plant_id, code, full_name, role, auth_user_id, pin_hash, badge_code, machine_id)
  values
    (v_plant_id, 'W-OWN-01', 'Plant Owner',      'owner',      v_owner_uid,      null, null, null),
    (v_plant_id, 'W-OFF-01', 'Office Clerk',     'office',     v_office_uid,     null, null, null),
    (v_plant_id, 'W-SUP-01', 'Shift Supervisor', 'supervisor', v_supervisor_uid, null, null, null),
    (v_plant_id, 'W-OPR-01', 'Pickling Operator', 'operator',  v_operator_uid,
     extensions.crypt('123456', extensions.gen_salt('bf')), 'BADGE-0001', v_pickling_machine)
  on conflict (plant_id, code) do nothing;

  -- -------------------------------------------------------------------------
  -- Suppliers and grades -- minimal, so a GRN can be entered at M07
  -- -------------------------------------------------------------------------
  insert into public.supplier (plant_id, name, ntn, phone)
  values
    (v_plant_id, 'Amreli Steels',      '1234567-8', '+92-21-0000000'),
    (v_plant_id, 'Aisha Steel Mills',  '2345678-9', '+92-21-1111111')
  on conflict (plant_id, name) do nothing;

  insert into public.steel_grade (plant_id, code, name, density_override)
  values
    (v_plant_id, 'CR-HR',   'Commercial hot-rolled', null),
    (v_plant_id, 'ST37-2',  'ST37-2 structural',     null)
  on conflict (plant_id, code) do nothing;

end $$;

-- ===========================================================================
-- One operator per machine  --  M11e
-- ===========================================================================
--
-- The block above seeds a single operator, on the pickling line, because
-- pickling was the only stage with a job card when it was written.
--
-- That is not merely incomplete, it is INVISIBLE. RLS scopes v_lot_current to
-- the operator's own machine (§6: "one job card at their machine, nothing
-- else"), so the tablets for the cutter, rolling, slitting and the mill signed
-- in perfectly well and reported "no coils at this machine" — a true sentence
-- about a plant full of steel, produced by an account that could not see it.
--
-- Written as a LOOP over the machine table rather than four more copy-pasted
-- blocks. A seventh machine added tomorrow gets an operator without anyone
-- remembering to come back here, and there is one definition of what an
-- operator account is rather than five that can drift.
--
-- Every account uses PIN 123456. That is a demo credential and it is fine here:
-- this file never runs against production, and M18's admin screens are where
-- real PINs get set.
do $$
declare
  v_plant_id uuid;
  m          record;
  v_uid      uuid;
  v_email    text;
begin
  select id into v_plant_id from public.plant order by code limit 1;

  for m in
    select mc.id, mc.code, mc.process_type
    from public.machine mc
    where mc.plant_id = v_plant_id
      and mc.is_active
      -- The pickling operator already exists; skip any machine that has one.
      and not exists (
        select 1 from public.worker w
        where w.machine_id = mc.id and w.role = 'operator' and w.is_active
      )
    order by mc.code
  loop
    -- Addressed by STAGE, not by machine code: the tablet has to know which
    -- account to sign in as before it can query anything, and the URL it is
    -- opened at names the stage. hr_cutter -> hr-cutter@foreststeel.local.
    v_email := replace(m.process_type::text, '_', '-') || '@foreststeel.local';

    -- Deterministic uuid from the machine code, so re-running the seed reuses
    -- the same account instead of orphaning the last one.
    v_uid := ('00000000-0000-4000-8000-' || lpad(abs(hashtext(m.code))::text, 12, '0'))::uuid;

    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password,
      email_confirmed_at, created_at, updated_at,
      raw_app_meta_data, raw_user_meta_data, is_sso_user, is_anonymous
    )
    values (
      '00000000-0000-0000-0000-000000000000', v_uid, 'authenticated', 'authenticated',
      v_email, extensions.crypt('123456', extensions.gen_salt('bf')),
      now(), now(), now(),
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, false, false
    )
    on conflict (id) do nothing;

    -- GoTrue reads these into Go strings, which cannot hold NULL. Without this
    -- the symptom is a 500 "Database error querying schema" rather than a login
    -- failure, with the real cause only in the auth container's log.
    update auth.users
    set confirmation_token         = coalesce(confirmation_token, ''),
        recovery_token             = coalesce(recovery_token, ''),
        email_change               = coalesce(email_change, ''),
        email_change_token_new     = coalesce(email_change_token_new, ''),
        email_change_token_current = coalesce(email_change_token_current, ''),
        phone_change               = coalesce(phone_change, ''),
        phone_change_token         = coalesce(phone_change_token, ''),
        reauthentication_token     = coalesce(reauthentication_token, '')
    where id = v_uid;

    insert into auth.identities (
      provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at
    )
    values (
      v_uid::text, v_uid,
      format('{"sub":"%s","email":"%s"}', v_uid, v_email)::jsonb,
      'email', now(), now(), now()
    )
    on conflict (provider, provider_id) do nothing;

    insert into public.worker
      (plant_id, code, full_name, role, auth_user_id, pin_hash, badge_code, machine_id)
    values (
      v_plant_id,
      'W-' || m.code,
      initcap(replace(m.process_type::text, '_', ' ')) || ' Operator',
      'operator',
      v_uid,
      extensions.crypt('123456', extensions.gen_salt('bf')),
      'BADGE-' || m.code,
      m.id
    )
    on conflict (plant_id, code) do nothing;
  end loop;
end $$;
