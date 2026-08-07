-- 0003_base_tables.sql
--
-- The four tables everything else hangs off: plant, shift, machine, worker.
-- Deliberately not the full model -- the Phase 1 table set lands in 0007.
--
-- Implements: SYSTEM_DESIGN §4 (core tables), §6 (roles).
--
-- Conventions applied here and in every later table:
--   * id uuid default gen_random_uuid()
--   * created_at / updated_at timestamptz, updated_at maintained by trigger
--   * created_by uuid -> auth.users, nullable (seed rows have no actor)
--   * plant_id on everything except plant itself
--   * no ON DELETE CASCADE anywhere -- RESTRICT only
--   * no hard deletes -- is_active or a status enum

create schema if not exists util;
comment on schema util is
  'Cross-cutting database plumbing: timestamp triggers, guards. No business logic -- that lives in calc (M02) and fn (M03).';

-- ---------------------------------------------------------------------------
-- updated_at maintenance
-- ---------------------------------------------------------------------------

-- SYSTEM_DESIGN §4: "updated_at maintained by trigger, not by the application".
-- An offline client with a wrong clock must not be able to set this, and a
-- client that forgets to set it must not leave it stale.
create or replace function util.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

comment on function util.set_updated_at() is
  'BEFORE UPDATE trigger: stamps updated_at from server time. SYSTEM_DESIGN §4 -- never set by the application.';

-- Attaches the updated_at trigger to a table. Used by every later migration so
-- the pattern cannot drift table to table.
create or replace function util.attach_updated_at(target_table regclass)
returns void
language plpgsql
as $$
declare
  trigger_name text := 'trg_set_updated_at';
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = target_table and tgname = trigger_name and not tgisinternal
  ) then
    execute format(
      'create trigger %I before update on %s for each row execute function util.set_updated_at()',
      trigger_name, target_table::text
    );
  end if;
end;
$$;

comment on function util.attach_updated_at(regclass) is
  'Idempotently attaches trg_set_updated_at to a table. Keeps the convention identical across all tables.';

-- ---------------------------------------------------------------------------
-- plant
-- ---------------------------------------------------------------------------

-- SYSTEM_DESIGN §4: "always 1 for now; keeps multi-plant open".
-- No plant_id column here -- this is the root of that scope.
create table if not exists public.plant (
  id          uuid primary key default gen_random_uuid(),
  code        text        not null unique,
  name        text        not null,
  address     text,
  is_active   boolean     not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete restrict,

  constraint plant_code_not_blank check (length(btrim(code)) > 0),
  constraint plant_name_not_blank check (length(btrim(name)) > 0)
);

comment on table public.plant is
  'Production site. One row in Phase 1; the column exists on every other table so multi-plant needs no migration. SYSTEM_DESIGN §4.';

select util.attach_updated_at('public.plant');

-- ---------------------------------------------------------------------------
-- shift
-- ---------------------------------------------------------------------------

-- SYSTEM_DESIGN §4: "Job cards belong to a shift, not a calendar date. Night
-- shift crossing midnight must not split across reporting days."
create table if not exists public.shift (
  id               uuid primary key default gen_random_uuid(),
  plant_id         uuid not null references public.plant (id) on delete restrict,
  code             text not null,
  name_en          text not null,
  name_ur          text not null,
  start_time       time not null,
  end_time         time not null,

  -- Derived, never typed: a night shift is exactly one whose end is at or
  -- before its start. Storing this as a plain boolean would let a data-entry
  -- slip silently break night-shift reporting.
  crosses_midnight boolean generated always as (end_time <= start_time) stored,

  is_active        boolean     not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid references auth.users (id) on delete restrict,

  constraint shift_code_unique_per_plant unique (plant_id, code),
  constraint shift_code_not_blank    check (length(btrim(code)) > 0),
  constraint shift_name_en_not_blank check (length(btrim(name_en)) > 0),
  constraint shift_name_ur_not_blank check (length(btrim(name_ur)) > 0)
);

comment on table public.shift is
  'Shift definition. Reporting groups by shift, never by calendar date. SYSTEM_DESIGN §4.';
comment on column public.shift.crosses_midnight is
  'Generated: end_time <= start_time. Night shifts must not split across two reporting days. SYSTEM_DESIGN §4.';

select util.attach_updated_at('public.shift');

-- ---------------------------------------------------------------------------
-- machine
-- ---------------------------------------------------------------------------

-- SYSTEM_DESIGN §4: "machine -- process_type, plant_id".
-- Urdu label is not optional: §8 principle 4, "Urdu is not an afterthought".
create table if not exists public.machine (
  id           uuid primary key default gen_random_uuid(),
  plant_id     uuid         not null references public.plant (id) on delete restrict,
  code         text         not null,
  name_en      text         not null,
  name_ur      text         not null,
  process_type process_type not null,
  location     text,
  is_active    boolean      not null default true,
  created_at   timestamptz  not null default now(),
  updated_at   timestamptz  not null default now(),
  created_by   uuid references auth.users (id) on delete restrict,

  constraint machine_code_unique_per_plant unique (plant_id, code),
  constraint machine_code_not_blank    check (length(btrim(code)) > 0),
  constraint machine_name_en_not_blank check (length(btrim(name_en)) > 0),
  constraint machine_name_ur_not_blank check (length(btrim(name_ur)) > 0)
);

comment on table public.machine is
  'A machine at one process stage. Operator RLS scopes to a single machine. SYSTEM_DESIGN §4, §6.';

create index if not exists machine_plant_process_idx
  on public.machine (plant_id, process_type)
  where is_active;

select util.attach_updated_at('public.machine');

-- ---------------------------------------------------------------------------
-- worker
-- ---------------------------------------------------------------------------

-- SYSTEM_DESIGN §6: "Operators authenticate by PIN or badge scan -- never a
-- password, because they will share passwords and destroy the audit trail's
-- value." The PIN is stored only as a pgcrypto hash.
create table if not exists public.worker (
  id            uuid primary key default gen_random_uuid(),
  plant_id      uuid      not null references public.plant (id) on delete restrict,
  code          text      not null,
  full_name     text      not null,
  role          user_role not null,

  -- Links a worker to their Supabase Auth session. Mandatory for
  -- owner/office/supervisor, who sign in with email+password. Operators sign in
  -- by PIN, but still get an auth.users row -- RLS has no identity to scope by
  -- otherwise. Nullable so a worker can be created before provisioning.
  auth_user_id  uuid unique references auth.users (id) on delete restrict,

  -- crypt(pin, gen_salt('bf')). Never the PIN itself. Null for non-operators.
  pin_hash      text,
  badge_code    text,

  -- Operators are pinned to one machine; RLS reads this. Null for other roles.
  machine_id    uuid references public.machine (id) on delete restrict,

  is_active     boolean     not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    uuid references auth.users (id) on delete restrict,

  constraint worker_code_unique_per_plant unique (plant_id, code),
  constraint worker_badge_unique_per_plant unique (plant_id, badge_code),
  constraint worker_code_not_blank check (length(btrim(code)) > 0),
  constraint worker_name_not_blank check (length(btrim(full_name)) > 0),

  -- A plaintext PIN would defeat the whole point of PIN auth. bcrypt output
  -- from crypt()/gen_salt('bf') always starts '$2'; a 6-digit string cannot.
  constraint worker_pin_hash_is_hashed
    check (pin_hash is null or pin_hash like '$2%'),

  -- An operator must be reachable by PIN or badge, and must be at a machine --
  -- RLS has nothing to scope to otherwise.
  constraint worker_operator_has_credential
    check (role <> 'operator' or pin_hash is not null or badge_code is not null),
  constraint worker_operator_has_machine
    check (role <> 'operator' or machine_id is not null),

  -- Everyone who is not an operator signs in through Supabase Auth.
  constraint worker_staff_has_auth_user
    check (role = 'operator' or auth_user_id is not null)
);

comment on table public.worker is
  'Shop-floor and office personnel. Operators authenticate by PIN/badge and are scoped to one machine. SYSTEM_DESIGN §6.';
comment on column public.worker.pin_hash is
  'pgcrypto bcrypt hash of the 6-digit PIN. Never the PIN. SYSTEM_DESIGN §6.';
comment on column public.worker.machine_id is
  'Operator RLS scope -- the one machine whose job cards they may write. SYSTEM_DESIGN §6.';

create index if not exists worker_plant_role_idx
  on public.worker (plant_id, role)
  where is_active;

create index if not exists worker_auth_user_idx
  on public.worker (auth_user_id)
  where auth_user_id is not null;

select util.attach_updated_at('public.worker');
