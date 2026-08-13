-- 0050_standards.sql  --  item 9: the settings the client controls
--
-- ===========================================================================
-- WHAT THIS IS FOR
-- ===========================================================================
--
-- "Every calculation reads from here rather than a constant in code." A plant
-- that changes its pipe length, or buys electricity at a new rate, or hires a
-- second man onto the mill, should not need a developer and a deploy.
--
-- ===========================================================================
-- MOST OF ITEM 9 ALREADY EXISTS. IT IS SURFACED, NOT REBUILT.
-- ===========================================================================
--
-- The brief lists four groups of settings. Two of them are already stores in
-- this schema, doing real work, wired into the balance engine. Writing a second
-- home for either would give this plant two numbers named "expected loss" that
-- can disagree, and the one that disagrees is the one nobody checks.
--
--   expected loss % per process, per rust condition
--       IS public.tolerance_rule. `condition_key` is the rust condition and the
--       `ok` bands ARE the expected loss: pickling light rust 1.0-1.5%,
--       moderate 1.5-2.5%, heavy 2.5-4.0%, seeded at 0008 and selected per card
--       by fn.job_card_condition_key. Already office-writable under 0016.
--       NOTHING IS ADDED HERE. The standards screen edits that table.
--
--   edge trim allowance
--       IS public.process_setting.edge_trim_mm, per process, fed to
--       calc.strips_per_coil. Also already there -- but unreachable: 0016 left
--       process_setting with RLS on and no policies, flagged "until M18 writes
--       them". This is M18. Section 6 writes them, and the number becomes
--       editable rather than becoming a second number.
--
--   shift hours
--       ARE public.shift.start_time / end_time, which already carry the
--       generated crosses_midnight a night shift depends on. Section 7 adds a
--       view that computes the hours from them. A plain `shift_hours` setting
--       would be a third statement about when the shift runs.
--
-- What is genuinely new is the rest: the two production constants that were
-- literals in functions, the per-machine economics, the labour rates, and the
-- electricity rate. Those are below.

-- ===========================================================================
-- 1. production_standard -- one row per plant
-- ===========================================================================
--
-- A singleton, keyed by plant. Not a key/value table: these are four different
-- quantities with four different units and four different check constraints,
-- and a `settings(key text, value text)` table cannot express "density must be
-- positive" or keep a typo out of the coil-length formula.

create table if not exists public.production_standard (
  plant_id uuid primary key references public.plant (id) on delete restrict,

  -- 20 feet = 6.096 m EXACTLY. Not 6.0 -- see fn.standard_pipe_length_m below
  -- and the note 0044 wrote when this was still a literal.
  pipe_length_m numeric(10,3) not null default 6.096,

  -- g/cm3. SYSTEM_DESIGN §5 fixes it at 7.85 for the coil-length formula;
  -- steel_grade.density_override still overrides it per grade where a grade has
  -- genuinely been measured.
  steel_density numeric(6,3) not null default 7.850,

  -- RATES. One rate, because the brief lists one: electricity, per unit (kWh).
  -- Null means nobody has entered one, which is NOT zero -- a costing screen
  -- must say "no rate recorded" rather than quote a free shift.
  electricity_rate_per_unit numeric(12,4),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete restrict,

  constraint production_standard_pipe_length_positive check (pipe_length_m > 0),
  constraint production_standard_density_positive     check (steel_density > 0),
  constraint production_standard_rate_nonneg
    check (electricity_rate_per_unit is null or electricity_rate_per_unit >= 0)
);

comment on table public.production_standard is
$doc$The plant's production constants, editable without a deploy. Item 9.

One row per plant. Every figure here was a literal in a function or a component
before this table existed; the functions below now read it, so correcting a
standard is a row edit rather than a migration.

WHAT IT DOES NOT RESTATE. SD-01 §4 freezes a pipe_sku's cut_length_m and
kg_per_m at creation precisely so that changing a standard cannot rewrite what a
card was produced against. A pipe made last year was 6.096 m long whatever this
row says today. These values are the DEFAULT for new work and the fallback where
no frozen figure exists.$doc$;

comment on column public.production_standard.pipe_length_m is
  'Standard finished pipe length, metres. 20 ft = 6.096 m exactly; 6.0 is wrong by 96 mm a pipe, which is 32 m across a 340-pipe shift.';
comment on column public.production_standard.steel_density is
  'Steel density, g/cm3. SYSTEM_DESIGN §5. Read by fn.steel_density(); steel_grade.density_override still wins per grade.';
comment on column public.production_standard.electricity_rate_per_unit is
  'Cost per electricity unit (kWh). NULL means no rate recorded -- never render it as zero.';

select util.attach_updated_at('public.production_standard');

alter table public.production_standard enable row level security;

-- One row per existing plant, at the defaults the code already used. Seeding
-- rather than leaving it empty means every lookup below finds a row on day one
-- and no screen has to explain an absent standard.
insert into public.production_standard (plant_id)
select p.id from public.plant p
on conflict (plant_id) do nothing;

-- ===========================================================================
-- 2. The pipe length becomes a row -- exactly where 0044 said it would
-- ===========================================================================
--
-- 0044 wrote this function as a named constant and said so in its own comment:
--
--     "ITEM 9 REPLACES THIS. The standards module makes it a row a plant owner
--      can edit; this function is where that lookup goes, so no caller changes."
--
-- This is that replacement, and the promise holds: same name, same signature,
-- same return. Every caller is untouched.
--
-- IMMUTABLE -> STABLE. It now reads a table, so it cannot claim immutability;
-- STABLE is the honest volatility for a lookup that is constant within a
-- statement. Nothing depends on the old marking -- no index, no generated
-- column and no CHECK constraint references it, and it is not in schema `calc`,
-- whose functions the pgTAP suite requires to stay IMMUTABLE.
--
-- The fallback is not decoration. If the standards row is ever missing, a mill
-- deriving 0 metres per pipe is far worse than one deriving 6.096.
create or replace function fn.standard_pipe_length_m()
returns numeric
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select ps.pipe_length_m
     from public.production_standard ps
     where ps.plant_id = coalesce(authz.user_plant(),
                                  (select id from public.plant order by created_at limit 1))),
    6.096::numeric
  )
$$;

comment on function fn.standard_pipe_length_m() is
$doc$The standard finished pipe length in metres, from production_standard.

20 feet = 6.096 m exactly. NOT 6.0 -- the 96 mm difference is 32 m of steel
across a 340-pipe shift.

Item 9 turned this from a literal into a lookup, which is what 0044 said would
happen. The signature did not change, so no caller did either.

This is the DEFAULT for new work. It is NOT what existing cards are computed
against -- fn.derive_outputs reads pipe_sku.cut_length_m, which SD-01 §4 freezes
at creation so that correcting a standard cannot restate history.

Falls back to 6.096 when no standard row exists. A missing settings row must not
make every pipe zero metres long.$doc$;

-- Give the standard a consumer, which is what makes it a standard rather than a
-- number in a settings screen nobody reads.
--
-- 0044 said this function is "the DEFAULT a new SKU is created with". Nothing
-- wired it: fn.version_pipe_sku coalesces to the OLD row's cut_length_m, and
-- 0025's seed wrote the literal 6.096 into every row directly, so no code path
-- has ever asked what the standard length is.
--
-- A column default is the wiring. A SKU created without an explicit length now
-- takes the plant's standard, and takes it AT CREATION -- SD-01 §4 freezes
-- cut_length_m precisely so that editing this setting later cannot restate
-- pipes already made. Existing rows are untouched: a default applies to new
-- inserts only.
alter table public.pipe_sku
  alter column cut_length_m set default fn.standard_pipe_length_m();

comment on column public.pipe_sku.cut_length_m is
$doc$The length these pipes are cut to, in metres. FROZEN at creation (SD-01 §4).

Defaults to fn.standard_pipe_length_m() -- the plant's editable standard -- and
is then never recomputed. Correcting the standard changes what the NEXT SKU is
created at; it must not restate what a card was already produced against.$doc$;

-- ===========================================================================
-- 3. Density -- and why the formula did not move into `fn`
-- ===========================================================================
--
-- calc.steel_density() is IMMUTABLE, and it has to stay that way: 0003_calc's
-- pgTAP suite asserts that EVERY function in schema `calc` is immutable, so
-- that they remain usable in generated columns, indexes and CHECK constraints.
-- A density an owner can edit is not immutable. So the lookup lives in `fn`,
-- and `calc` keeps the constant as the fallback it always was.
--
-- To avoid two copies of the coil-length formula, the formula gains a density
-- parameter and the old three-argument form delegates to it. One arithmetic
-- expression, three ways in:
--
--   calc.coil_length(kg, t, w, density)   the formula. immutable.
--   calc.coil_length(kg, t, w)            the formula at the §5 constant.
--   fn.coil_length_m(kg, t, w)            the formula at the plant's standard.

create or replace function fn.steel_density()
returns numeric
language sql
stable
set search_path = public, pg_temp
as $$
  select coalesce(
    (select ps.steel_density
     from public.production_standard ps
     where ps.plant_id = coalesce(authz.user_plant(),
                                  (select id from public.plant order by created_at limit 1))),
    calc.steel_density()
  )
$$;

comment on function fn.steel_density() is
$doc$Steel density in g/cm3 as the plant has it set, falling back to the
SYSTEM_DESIGN §5 constant in calc.steel_density().

The lookup is here rather than in `calc` because every function in that schema
must stay IMMUTABLE -- 0003_calc asserts it, so that calc.* can be used in
generated columns and CHECK constraints. A row an owner edits is STABLE at best.

steel_grade.density_override still takes precedence for a grade that has
genuinely been measured; this is the plant-wide default beneath it.$doc$;

-- The formula, with the density made an argument. Same expression as 0014.
create or replace function calc.coil_length(
  kg           numeric,
  thickness_mm numeric,
  width_mm     numeric,
  density      numeric
)
returns numeric
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
begin
  if kg is null or thickness_mm is null or width_mm is null or density is null then
    return null;
  end if;

  if thickness_mm <= 0 then
    raise exception 'calc.coil_length: thickness must be positive, got % mm', thickness_mm
      using errcode = '22023';
  end if;
  if width_mm <= 0 then
    raise exception 'calc.coil_length: width must be positive, got % mm', width_mm
      using errcode = '22023';
  end if;
  if kg < 0 then
    raise exception 'calc.coil_length: weight cannot be negative, got % kg', kg
      using errcode = '22023';
  end if;
  if density <= 0 then
    raise exception 'calc.coil_length: density must be positive, got %', density
      using errcode = '22023';
  end if;

  return kg * 1000 / (density * thickness_mm * width_mm);
end;
$$;

comment on function calc.coil_length(numeric, numeric, numeric, numeric) is
$doc$Coil length in metres from weight, section and density. SYSTEM_DESIGN §5:

    length_m = kg * 1000 / (density * thickness_mm * width_mm)

The formula itself, with density passed in rather than assumed. The
three-argument form delegates here at the §5 constant; fn.coil_length_m
delegates here at the plant's editable standard. One expression, so the two
cannot drift.$doc$;

-- The original signature, now a delegation. Unchanged behaviour, unchanged
-- volatility, unchanged callers.
create or replace function calc.coil_length(
  kg           numeric,
  thickness_mm numeric,
  width_mm     numeric
)
returns numeric
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
begin
  return calc.coil_length(kg, thickness_mm, width_mm, calc.steel_density());
end;
$$;

comment on function calc.coil_length(numeric, numeric, numeric) is
$doc$Coil length in metres at the SYSTEM_DESIGN §5 density constant.

Derived, never measured -- nobody unrolls a coil to check. Surfaced live on the
GRN screen (M07) as the operator types weight and dimensions.

Delegates to the four-argument form so there is one copy of the formula. Stays
IMMUTABLE, which schema `calc` requires of every function in it.$doc$;

create or replace function fn.coil_length_m(
  kg           numeric,
  thickness_mm numeric,
  width_mm     numeric
)
returns numeric
language sql
stable
set search_path = public, pg_temp
as $$ select calc.coil_length(kg, thickness_mm, width_mm, fn.steel_density()) $$;

comment on function fn.coil_length_m(numeric, numeric, numeric) is
$doc$Coil length at the density the plant has set in production_standard.

USE THIS on any NEW derivation path that should follow the plant's standard.

NOT YET WIRED INTO fn.derive_outputs. That function sets lot.length_m via the
three-argument calc.coil_length, so editing the density does not currently
restate a lot's derived length. Re-pointing it is a one-line change --
0019_assert_balance_guard.sql line 88 -- but fn.derive_outputs is a ~230-line
body that items 4-6 are actively working inside, and forking it into a second
migration to change one call would leave two copies of the balance engine under
two authors. Deliberately left as a single named next step rather than a race.$doc$;

-- ===========================================================================
-- 4. Per-machine economics
-- ===========================================================================
--
-- Columns on `machine`, not a side table keyed 1:1 on machine_id. These are
-- attributes of the machine in the same way steel_grade.density_override is an
-- attribute of the grade, and a parallel table would be a second place to look
-- for "the mill". It also means the write policy is already correct: `machine`
-- is in 0016's office_writable set, so the office can edit these and nobody
-- else can, with no new policy to keep in step.
--
-- All nullable. A machine whose meter has never been read has no consumption
-- figure, and that is not the same as a machine that uses no electricity.

alter table public.machine
  add column if not exists electricity_basis text,
  add column if not exists electricity_units numeric(12,3),
  add column if not exists worker_count integer,
  add column if not exists running_cost_per_hour numeric(12,2);

do $$ begin
  alter table public.machine
    add constraint machine_electricity_basis_known
      check (electricity_basis is null or electricity_basis in ('per_hour', 'per_tonne'));
exception when duplicate_object then null; end $$;

-- A figure with no basis is unusable and a basis with no figure says nothing.
-- ONE number and what it is per, together or not at all -- which is exactly how
-- the brief puts it: "units per hour, or per tonne".
do $$ begin
  alter table public.machine
    add constraint machine_electricity_complete
      check (num_nulls(electricity_basis, electricity_units) <> 1);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.machine
    add constraint machine_electricity_units_nonneg
      check (electricity_units is null or electricity_units >= 0);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.machine
    add constraint machine_worker_count_nonneg
      check (worker_count is null or worker_count >= 0);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.machine
    add constraint machine_running_cost_nonneg
      check (running_cost_per_hour is null or running_cost_per_hour >= 0);
exception when duplicate_object then null; end $$;

comment on column public.machine.electricity_basis is
  'What electricity_units is measured against: per_hour or per_tonne. NULL with a NULL figure means nobody has recorded consumption for this machine.';
comment on column public.machine.electricity_units is
  'Electricity units (kWh) per hour or per tonne, per electricity_basis. Costed against production_standard.electricity_rate_per_unit.';
comment on column public.machine.worker_count is
  'How many people this machine takes to run. NULL = not recorded, which is not the same as unmanned.';
comment on column public.machine.running_cost_per_hour is
  'All-in running cost per hour where the plant tracks one, excluding electricity, which is costed from the units above.';

-- ===========================================================================
-- 5. Labour
-- ===========================================================================
--
-- A costing table, and deliberately NOT public.worker.role.
--
-- worker.role is the `user_role` enum -- owner, office, supervisor, operator --
-- and it decides what a person may WRITE. It is an authorisation fact. "Mill
-- helper, PKR 42,000 a month" is a payroll fact about a job, and the two are
-- not the same list: every operator on the floor holds the same user_role and
-- is paid on a dozen different job titles. Loading salaries onto the auth enum
-- would mean a new migration and a new policy every time the plant invents a
-- job title.

create table if not exists public.labour_role (
  id            uuid primary key default gen_random_uuid(),
  plant_id      uuid not null references public.plant (id) on delete restrict,
  code          text not null,
  name_en       text not null,
  -- §8 principle 4: "Urdu is not an afterthought." Same rule as machine and
  -- shift, which both carry a name in each language.
  name_ur       text not null,

  monthly_salary numeric(12,2),

  is_active     boolean     not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    uuid references auth.users (id) on delete restrict,

  constraint labour_role_code_unique_per_plant unique (plant_id, code),
  constraint labour_role_code_not_blank    check (length(btrim(code)) > 0),
  constraint labour_role_name_en_not_blank check (length(btrim(name_en)) > 0),
  constraint labour_role_name_ur_not_blank check (length(btrim(name_ur)) > 0),
  constraint labour_role_salary_nonneg
    check (monthly_salary is null or monthly_salary >= 0)
);

comment on table public.labour_role is
$doc$Job titles and their monthly salary, for costing. Item 9.

NOT public.worker.role, which is the user_role enum deciding what a person may
write. This is a payroll fact about a job; that is an authorisation fact about a
person, and a plant has far more job titles than it has permission levels.

Retired with is_active, never deleted -- costing history references a rate that
was in force.$doc$;

comment on column public.labour_role.monthly_salary is
  'Monthly salary for this job title. NULL = not recorded. Never render a missing salary as zero.';

create index if not exists labour_role_plant_idx
  on public.labour_role (plant_id)
  where is_active;

select util.attach_updated_at('public.labour_role');

alter table public.labour_role enable row level security;

-- ===========================================================================
-- 6. Policies
-- ===========================================================================
--
-- Same shape as every other table in 0016, and for the same reasons: separate
-- INSERT and UPDATE policies rather than `for all`, so no DELETE policy exists
-- anywhere and a hard delete is refused by RLS whatever privileges are granted.
-- SYSTEM_DESIGN §4: "no hard deletes anywhere".

-- --- production_standard ---------------------------------------------------
drop policy if exists production_standard_select_staff on public.production_standard;
create policy production_standard_select_staff on public.production_standard
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

-- The owner reads the settings his plant is costed on. Read only, like every
-- other owner policy -- 0034 explains why that is a control and not a gap.
drop policy if exists production_standard_select_owner on public.production_standard;
create policy production_standard_select_owner on public.production_standard
  for select to authenticated
  using (authz.is_owner() and plant_id = authz.user_plant());

drop policy if exists production_standard_insert_office on public.production_standard;
create policy production_standard_insert_office on public.production_standard
  for insert to authenticated
  with check (authz.is_office() and plant_id = authz.user_plant());

drop policy if exists production_standard_update_office on public.production_standard;
create policy production_standard_update_office on public.production_standard
  for update to authenticated
  using (authz.is_office() and plant_id = authz.user_plant())
  with check (authz.is_office() and plant_id = authz.user_plant());

-- --- labour_role -----------------------------------------------------------
drop policy if exists labour_role_select_staff on public.labour_role;
create policy labour_role_select_staff on public.labour_role
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

drop policy if exists labour_role_select_owner on public.labour_role;
create policy labour_role_select_owner on public.labour_role
  for select to authenticated
  using (authz.is_owner() and plant_id = authz.user_plant());

drop policy if exists labour_role_insert_office on public.labour_role;
create policy labour_role_insert_office on public.labour_role
  for insert to authenticated
  with check (authz.is_office() and plant_id = authz.user_plant());

drop policy if exists labour_role_update_office on public.labour_role;
create policy labour_role_update_office on public.labour_role
  for update to authenticated
  using (authz.is_office() and plant_id = authz.user_plant())
  with check (authz.is_office() and plant_id = authz.user_plant());

-- --- process_setting -------------------------------------------------------
--
-- 0016 left this table with RLS on and NO POLICIES, which means default-deny:
-- nobody has ever been able to read the edge trim allowance or the balance
-- epsilon through PostgREST. Its note says so in as many words -- "no policies
-- for process_setting, so nobody can read or write the epsilon config until M18
-- writes them". This is M18, and these are them.
--
-- No plant_id on this table (0017 flags the deviation: process_type is the whole
-- primary key, and phase 1 is one plant), so the policies scope on role alone.
-- A second plant would need the table re-keyed, and these policies with it.
drop policy if exists process_setting_select_staff on public.process_setting;
create policy process_setting_select_staff on public.process_setting
  for select to authenticated
  using (
    authz.is_office() or authz.is_supervisor() or authz.is_operator() or authz.is_owner()
  );

drop policy if exists process_setting_update_office on public.process_setting;
create policy process_setting_update_office on public.process_setting
  for update to authenticated
  using (authz.is_office())
  with check (authz.is_office());

-- No INSERT policy, deliberately. The six rows are the six values of
-- process_type and 0017 seeds all of them; a seventh process means an enum
-- change and a migration, not a row typed into a settings screen.

-- ===========================================================================
-- 7. Shift hours, computed from the shift the plant already defines
-- ===========================================================================
--
-- The brief lists "shift hours" as a setting. It is already recorded, twice as
-- precisely, as shift.start_time and shift.end_time -- which reporting and the
-- generated crosses_midnight both depend on. A separate `hours` number would be
-- a third statement about when the shift runs, and the first one to be edited
-- alone would be the one nobody notices is wrong.
--
-- So this derives it. A night shift crossing midnight adds the day rather than
-- reporting a negative span.

create or replace view public.v_shift_hours
with (security_invoker = true)
as
select
  s.id as shift_id,
  s.plant_id,
  s.code,
  s.name_en,
  s.name_ur,
  s.start_time,
  s.end_time,
  s.crosses_midnight,
  -- EPOCH ARITHMETIC, NOT `end_time + interval '24 hours'`. Adding a day to a
  -- `time` wraps it modulo 24 hours rather than overflowing -- 06:00 + 24h is
  -- 06:00 -- so the obvious spelling of this returns -16.00 for a 22:00-06:00
  -- night shift. The 86400 goes on after the subtraction, where it survives.
  round(
    (
      extract(epoch from s.end_time)
      - extract(epoch from s.start_time)
      + case when s.crosses_midnight then 86400 else 0 end
    )::numeric / 3600,
    2
  ) as hours,
  s.is_active
from public.shift s;

comment on view public.v_shift_hours is
$doc$Shift length in hours, derived from start_time and end_time.

Not a stored setting. The shift table already says when the shift runs, and
crosses_midnight is generated from the same two columns -- a third number would
be a third thing to keep in step. A night shift 22:00-06:00 reads 8.00, not
-16.00.$doc$;

grant select on public.v_shift_hours to authenticated, service_role;
