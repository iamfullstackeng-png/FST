-- 0016_rls.sql  --  M04, row-level security
--
-- The full policy set. SYSTEM_DESIGN §6: "Enforced by Postgres RLS, not by
-- hiding UI." A tablet on a stale build, a curious operator with the anon key,
-- and a developer with psql all hit the same wall.
--
-- Implements: SYSTEM_DESIGN §6, DP-01 M04.
--
-- Two gates, both of which must open:
--
--   1. GRANT   -- does this database role hold the privilege at all?
--   2. POLICY  -- may this particular user touch this particular row?
--
-- FINDING, measured on this database before writing a line of policy: gate 1
-- was shut and gate 2 was therefore unreachable. anon, authenticated and
-- service_role held exactly REFERENCES, TRIGGER and TRUNCATE on every table in
-- public -- no SELECT, no INSERT, no UPDATE, no DELETE. Supabase no longer
-- auto-exposes new tables to the Data API roles (see the auto_expose_new_tables
-- note in config.toml), so every policy written in 0005 has been dead code: the
-- privilege check fails first and the policy is never consulted.
--
-- The residue is worse than the gap. TRUNCATE was granted, and TRUNCATE fires no
-- row trigger, so any authenticated tablet could have emptied job_card with no
-- audit row written. TRIGGER was granted, which lets a client attach its own
-- trigger to a table it does not own. Both are revoked below.
--
-- So this migration does the grants as well as the policies. Splitting them
-- would leave the same silent hole in the other direction.

-- ===========================================================================
-- 1. Identity helpers
-- ===========================================================================
--
-- authz, not auth and not public -- 0005's reasoning stands. The auth schema is
-- owned by supabase_auth_admin and rejects our DDL; public would publish every
-- helper as a PostgREST RPC endpoint. authz is absent from [api] schemas in
-- config.toml and is unreachable over HTTP.
--
-- 0005 already defines user_role(), user_plant(), user_machine(),
-- user_worker_id() and the is_*() predicates. Three more are needed here.

-- ---------------------------------------------------------------------------
-- Plant-local wall clock
-- ---------------------------------------------------------------------------
--
-- DEVIATION, flagged for sign-off. "The open shift for this plant, now" needs a
-- wall clock, and there is no timezone anywhere in the M01 schema -- plant has
-- code, name and address, nothing more. The database itself runs in UTC, so
-- reading now()::time directly would place the Karachi morning shift at 01:00
-- and every operator INSERT would be refused for five hours a day.
--
-- Resolved without touching the frozen M01 schema: a GUC with the obvious
-- default. Set app.plant_timezone per connection to override. When multi-plant
-- arrives (SYSTEM_DESIGN §4), this becomes a plant.timezone column and this
-- function is the only thing that changes.
create or replace function authz.plant_local_time()
returns time
language plpgsql
stable
as $$
declare
  tz text;
begin
  tz := coalesce(nullif(current_setting('app.plant_timezone', true), ''), 'Asia/Karachi');
  return (now() at time zone tz)::time;
exception when others then
  -- An unrecognised timezone name must not take shift resolution down with it.
  return (now() at time zone 'Asia/Karachi')::time;
end;
$$;

comment on function authz.plant_local_time() is
  'Wall-clock time at the plant. Reads the app.plant_timezone GUC, defaulting to Asia/Karachi. Becomes a plant.timezone column at multi-plant. DEVIATION: M01 has no timezone column.';

-- ---------------------------------------------------------------------------
-- authz.current_shift()
-- ---------------------------------------------------------------------------
--
-- The shift that is open at this plant right now. Operators may only write into
-- it: DP-01 M04, "operator policy scoped to their own machine and open shift".
-- Backdating a job card into a closed shift is the cheapest way to make an
-- imbalance land where nobody is looking for it.
--
-- The night-shift case is the reason this is not a simple BETWEEN. Shift C runs
-- 22:00 to 06:00, so crosses_midnight is true and the window is the union of
-- two ranges, not one. crosses_midnight is a generated column (0003), so it
-- cannot disagree with the times it is derived from.
--
-- Half-open [start, end) so shifts that touch at 14:00 cannot both be open.
-- ORDER BY start_time makes the answer deterministic if a plant ever does
-- define overlapping shifts.
create or replace function authz.current_shift()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select s.id
  from public.shift s
  where s.plant_id = authz.user_plant()
    and s.is_active
    and case
          when s.crosses_midnight
            then authz.plant_local_time() >= s.start_time
              or authz.plant_local_time() <  s.end_time
          else   authz.plant_local_time() >= s.start_time
             and authz.plant_local_time() <  s.end_time
        end
  order by s.start_time
  limit 1;
$$;

comment on function authz.current_shift() is
  'The open shift at the caller''s plant, now. NULL outside any shift, which denies every operator write. Handles the midnight crossing. SYSTEM_DESIGN §4, DP-01 M04.';

-- ---------------------------------------------------------------------------
-- Machine scoping helpers
-- ---------------------------------------------------------------------------
--
-- SECURITY DEFINER so a policy on job_input can ask about job_card without
-- dragging job_card's own policies into the evaluation. That nesting works, but
-- it is re-evaluated per row and it makes a policy's meaning depend on another
-- policy two tables away, which is not something a reviewer should have to hold
-- in their head.

create or replace function authz.job_card_at_user_machine(p_job_card_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.job_card jc
    where jc.id = p_job_card_id
      and jc.machine_id = authz.user_machine()
  );
$$;

comment on function authz.job_card_at_user_machine(uuid) is
  'True when the job card sits at the caller''s machine. Operator SELECT on every child table routes through this. SYSTEM_DESIGN §6.';

create or replace function authz.job_card_open_at_user_machine(p_job_card_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.job_card jc
    where jc.id = p_job_card_id
      and jc.machine_id = authz.user_machine()
      and jc.shift_id   = authz.current_shift()
  );
$$;

comment on function authz.job_card_open_at_user_machine(uuid) is
  'True when the job card is at the caller''s machine AND in the shift that is open now. Operator INSERT on every child table routes through this. DP-01 M04.';

create or replace function authz.user_machine_code()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select m.code
  from public.machine m
  where m.id = authz.user_machine();
$$;

comment on function authz.user_machine_code() is
  'The operator''s machine code, e.g. PKL-01. Matched against lot.location to decide what is staged at the machine.';

create or replace function authz.lot_touched_by_user_machine(p_lot_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.job_input ji
    join public.job_card jc on jc.id = ji.job_card_id
    where ji.lot_id = p_lot_id
      and jc.machine_id = authz.user_machine()
  )
  or exists (
    select 1
    from public.job_output jo
    join public.job_card jc on jc.id = jo.job_card_id
    where jo.lot_id = p_lot_id
      and jc.machine_id = authz.user_machine()
  );
$$;

comment on function authz.lot_touched_by_user_machine(uuid) is
  'True when the lot has been consumed or produced by a job card at the caller''s machine. Keeps a lot visible after its status leaves ''available''.';

-- SECURITY DEFINER functions are executable by PUBLIC on creation. 0005 revoked
-- and re-granted; the statements are point-in-time, so every migration that adds
-- an authz function must repeat them or the new one leaks.
revoke all on all functions in schema authz from public;
grant execute on all functions in schema authz to authenticated, service_role;

-- ===========================================================================
-- 2. Column-level scope on job_card
-- ===========================================================================
--
-- "Supervisor may change status, approved_by, approved_at and rejection_note.
-- They may NOT change any weight column, machine_id, shift_id or worker_id.
-- Enforce column-level, not just row-level."
--
-- RLS cannot do this. A policy's USING clause sees the old row and its WITH
-- CHECK clause sees the new one, and there is no expression that sees both, so
-- "this column did not change" is not statable as a policy. Column-level GRANT
-- cannot do it either: privileges attach to the database role, and supervisor
-- and operator are both `authenticated` -- a grant tight enough for the
-- supervisor would lock the operator out of their own draft.
--
-- So: a BEFORE UPDATE trigger, which is the one place both rows are in scope.
--
-- Allow-list, not deny-list. A column added to job_card at M24 (work_order_id
-- is already there waiting) is forbidden to supervisors by default and has to
-- be named here to become editable. A deny-list would silently open every
-- future column.
create or replace function authz.enforce_job_card_supervisor_scope()
returns trigger
language plpgsql
set search_path = public, authz, pg_temp
as $$
declare
  -- updated_at is here because util.set_updated_at() stamps it on every update
  -- by definition, not because a supervisor may set it.
  editable_by_supervisor constant text[] := array[
    'status', 'approved_by', 'approved_at', 'rejection_note', 'updated_at'
  ];
  blocked text;
begin
  -- Only supervisors are constrained. NULL role means service_role, a migration
  -- or the M03 engine functions, none of which are approving anything by hand.
  if authz.user_role() is distinct from 'supervisor'::user_role then
    return new;
  end if;

  select string_agg(k.key, ', ' order by k.key)
  into blocked
  from jsonb_object_keys(to_jsonb(old)) as k(key)
  where not (k.key = any (editable_by_supervisor))
    and to_jsonb(old) -> k.key is distinct from to_jsonb(new) -> k.key;

  if blocked is not null then
    raise exception
      'supervisor may only approve or reject a job card; % may not be changed', blocked
      using
        errcode = '42501',
        hint = 'Approval touches status, approved_by, approved_at and rejection_note. Weights, machine, shift and worker are the operator''s record of what happened and are corrected by the operator.';
  end if;

  return new;
end;
$$;

comment on function authz.enforce_job_card_supervisor_scope() is
  'Column-level scope for the supervisor approve/reject transition. Allow-list, so a column added later is forbidden until named. DP-01 M04.';

-- Fires before trg_set_updated_at (BEFORE triggers run in name order, and
-- j < s), so the value compared for updated_at is whatever the client sent --
-- which is why updated_at is on the allow-list either way.
drop trigger if exists trg_job_card_supervisor_scope on public.job_card;
create trigger trg_job_card_supervisor_scope
  before update on public.job_card
  for each row execute function authz.enforce_job_card_supervisor_scope();

-- ===========================================================================
-- 3. RLS on every table, no exceptions
-- ===========================================================================
--
-- A loop rather than a list. A table that arrives in a later migration and
-- forgets `alter table ... enable row level security` is readable by every
-- authenticated tablet; there is no warning and nothing fails. Written this way,
-- the guarantee is "every table in public", not "every table someone remembered".
--
-- A table with no policy denies by default. That is correct and deliberate --
-- balance_setting writes, lot writes and production_output writes all land that
-- way below. Do not add a permissive fallback to unblock development.
do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as tbl
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
      and not c.relrowsecurity
  loop
    execute format('alter table %s enable row level security', r.tbl);
  end loop;
end $$;

-- ===========================================================================
-- 4. Privileges -- gate 1
-- ===========================================================================

-- Strip the inherited defaults from every table in public, then hand back
-- exactly what each gate needs.
--
-- TRUNCATE goes first and goes to everyone including service_role: it fires no
-- row trigger, so it empties an audited table without writing one audit row.
-- TRIGGER goes because it lets a client attach code to a table it does not own.
-- REFERENCES goes because a foreign key into a table is a read oracle -- insert,
-- observe whether the FK check passes, learn a row exists behind a policy.
do $$
declare
  r record;
begin
  for r in
    select c.oid::regclass as tbl
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'r'
  loop
    execute format('revoke truncate, trigger, references on %s from public, anon, authenticated, service_role', r.tbl);
    -- anon is the unauthenticated key that ships inside the app bundle. It gets
    -- nothing at all: there is no anonymous surface in this system.
    execute format('revoke all on %s from public, anon', r.tbl);
  end loop;
end $$;

-- DELETE is granted nowhere here. SYSTEM_DESIGN §4: "no hard deletes -- is_active
-- or a status enum".
--
-- CONFLICT, flagged for review, not worked around. 0018_balance_engine.sql (M02,
-- built in parallel) reaches the same conclusion about the missing grants and
-- writes its own grant block, including `grant select, insert, update, delete`
-- on these tables and `grant insert on audit_log`. It runs after this migration,
-- so its grants win. Whichever way that is resolved, nothing below depends on it:
-- every guarantee in this file is carried by a policy or a trigger, both of which
-- are unaffected by a GRANT. The grants below are the outer gate, and the outer
-- gate is the one another migration can reopen.

-- Master data. Office maintains it; supervisor and operator read it.
grant select, insert, update on public.plant   to authenticated;
grant select, insert, update on public.shift   to authenticated;
grant select, insert, update on public.machine to authenticated;
grant select, insert, update on public.worker  to authenticated;

-- Reference data. DP-01 M04 names these as office's CRUD set.
grant select, insert, update on public.supplier       to authenticated;
grant select, insert, update on public.steel_grade    to authenticated;
grant select, insert, update on public.pipe_sku       to authenticated;
grant select, insert, update on public.scrap_reason   to authenticated;
grant select, insert, update on public.tolerance_rule to authenticated;
grant select, insert, update on public.coil_receipt   to authenticated;

-- Read-only over the API. balance_setting is edited at M18; lot rows are cut by
-- fn_split_lot at M08 and production_output is written by the mill engine at
-- M11 -- all SECURITY DEFINER, so none of them needs a client-side privilege.
grant select on public.balance_setting   to authenticated;
grant select on public.lot               to authenticated;
grant select on public.production_output to authenticated;

-- Production entry. Operators insert; supervisors update job_card only.
grant select, insert, update on public.job_card to authenticated;
grant select, insert on public.job_input     to authenticated;
grant select, insert on public.job_output    to authenticated;
grant select, insert on public.scrap_entry   to authenticated;
grant select, insert on public.quality_check to authenticated;

-- audit_log privileges are set in 0015, next to the append-only rules they
-- belong with.

-- ===========================================================================
-- 5. Policies -- gate 2
-- ===========================================================================
--
-- Every policy is `to authenticated` and gated on authz.user_role(). A JWT with
-- no matching active worker row resolves to a NULL role, every predicate below
-- evaluates false, and the caller sees nothing. Deactivating a worker takes
-- effect on their next statement, not on their next login.
--
-- Roles are enumerated positively -- is_office() or is_supervisor() -- never as
-- `<> 'owner'`. A role added later is denied until someone names it.

-- ---------------------------------------------------------------------------
-- owner
-- ---------------------------------------------------------------------------
--
-- SYSTEM_DESIGN §6: "Read-only dashboards. No entry." DP-01 M04: SELECT on
-- reporting views only, no base-table access, no writes anywhere.
--
-- There is therefore not one policy naming owner in this file, and the three
-- base-table SELECT policies from 0005 that covered every authenticated worker
-- are narrowed below to exclude them. An owner JWT currently reads nothing at
-- all, which is the correct state until M16/M17 build the views.
--
-- NOTE for M16/M17. A view owned by postgres runs with the view owner's rights
-- and bypasses the RLS of the tables beneath it, so a reporting view is not
-- automatically safe: it must either carry security_invoker = true and rely on
-- policies here, or filter by authz.user_plant() in its own body. Grant SELECT
-- on the view to authenticated and gate owner access inside the view. Do not
-- reach for a base-table policy for owner -- that is the thing this section
-- exists to prevent.

-- ---------------------------------------------------------------------------
-- Base tables -- narrow 0005 to exclude owner
-- ---------------------------------------------------------------------------

drop policy if exists plant_select_same_plant on public.plant;
create policy plant_select_same_plant on public.plant
  for select to authenticated
  using (
    id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

drop policy if exists shift_select_same_plant on public.shift;
create policy shift_select_same_plant on public.shift
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

drop policy if exists machine_select_same_plant on public.machine;
create policy machine_select_same_plant on public.machine
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

-- An operator must see their own worker row to render "signed in as". An owner
-- does not: their identity is in the JWT, and the row carries a PIN hash.
drop policy if exists worker_select_self on public.worker;
create policy worker_select_self on public.worker
  for select to authenticated
  using (
    auth_user_id = auth.uid()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

-- worker_select_roster and the *_write_office policies from 0005 are already
-- office/supervisor-only and are left as they are.

-- ---------------------------------------------------------------------------
-- Reference data -- office writes, everyone else on the floor reads
-- ---------------------------------------------------------------------------
--
-- The read grant to operators is not in DP-01 M04's enumeration and is added
-- deliberately: an operator who cannot SELECT scrap_reason cannot pick a scrap
-- category (M12), and one who cannot SELECT pipe_sku cannot record a bundle
-- (M11). None of these tables carries anything an operator should not see.

drop policy if exists supplier_select_staff on public.supplier;
create policy supplier_select_staff on public.supplier
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

drop policy if exists steel_grade_select_staff on public.steel_grade;
create policy steel_grade_select_staff on public.steel_grade
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

drop policy if exists pipe_sku_select_staff on public.pipe_sku;
create policy pipe_sku_select_staff on public.pipe_sku
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

drop policy if exists scrap_reason_select_staff on public.scrap_reason;
create policy scrap_reason_select_staff on public.scrap_reason
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

drop policy if exists tolerance_rule_select_staff on public.tolerance_rule;
create policy tolerance_rule_select_staff on public.tolerance_rule
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor() or authz.is_operator())
  );

-- balance_setting: read for the two roles that reason about tolerance, no write
-- policy for anyone. The epsilon is what makes the balance rule mean anything;
-- it is edited from the M18 admin screen, which will add its own policy.
--
-- NOTE: 0017_process_settings.sql (M02) drops this table and replaces it with
-- public.process_setting. This policy is correct where it stands -- the table
-- exists at 0016 -- and disappears with the table two migrations later. Its
-- replacement has RLS enabled and no policies at all, so no client can read the
-- epsilon config until M18 writes them. Flagged, not fixed here: process_setting
-- does not exist yet at this point in the chain.
drop policy if exists balance_setting_select_staff on public.balance_setting;
create policy balance_setting_select_staff on public.balance_setting
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

-- ---------------------------------------------------------------------------
-- coil_receipt -- office CRUD, supervisor read
-- ---------------------------------------------------------------------------
--
-- GRN is an office job (SYSTEM_DESIGN §6). Operators have no reason to see what
-- a coil cost or which supplier sent it, and are not granted it.
drop policy if exists coil_receipt_select_staff on public.coil_receipt;
create policy coil_receipt_select_staff on public.coil_receipt
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

-- ---------------------------------------------------------------------------
-- Office write -- INSERT and UPDATE, on exactly ten tables, never DELETE
-- ---------------------------------------------------------------------------
--
-- Generated in a loop rather than written out twenty times. The shape is
-- identical on every table and the list is the interesting part; twenty
-- hand-written blocks is twenty chances for one of them to quietly differ.
--
-- Two policies per table rather than one `for all`, and this is the important
-- part. `for all` covers DELETE too, so such a policy is a hard-delete waiting
-- for someone to grant the privilege -- and someone did: 0018 grants DELETE on
-- these tables to authenticated. SYSTEM_DESIGN §4 says "no hard deletes
-- anywhere -- is_active or a status enum", and a policy set that depends on a
-- privilege staying revoked is not enforcing that, it is hoping.
--
-- With no DELETE policy on any table in this schema, DELETE is refused by RLS
-- for every authenticated caller no matter what is granted.
do $$
declare
  target text;
  scope  text;
  -- plant, shift, machine and worker come from 0005 as `for all` policies and
  -- are replaced here for the same reason. supplier through coil_receipt are
  -- DP-01 M04's office CRUD set.
  office_writable constant text[] := array[
    'plant', 'shift', 'machine', 'worker',
    'supplier', 'steel_grade', 'pipe_sku', 'scrap_reason', 'tolerance_rule',
    'coil_receipt'
  ];
begin
  foreach target in array office_writable loop
    -- plant scopes on its own id; every other table carries plant_id.
    scope := case when target = 'plant' then 'id' else 'plant_id' end;

    execute format('drop policy if exists %I on public.%I', target || '_write_office',  target);
    execute format('drop policy if exists %I on public.%I', target || '_insert_office', target);
    execute format('drop policy if exists %I on public.%I', target || '_update_office', target);

    execute format(
      'create policy %I on public.%I
         for insert to authenticated
         with check (authz.is_office() and %I = authz.user_plant())',
      target || '_insert_office', target, scope);

    execute format(
      'create policy %I on public.%I
         for update to authenticated
         using (authz.is_office() and %I = authz.user_plant())
         with check (authz.is_office() and %I = authz.user_plant())',
      target || '_update_office', target, scope, scope);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- lot
-- ---------------------------------------------------------------------------
--
-- No write policy for any role. Lots are cut, merged and consumed by
-- fn_split_lot and friends at M08, which are SECURITY DEFINER: a client that
-- could INSERT a lot directly could conjure steel that was never received, and
-- the genealogy chain would still look intact.
drop policy if exists lot_select_staff on public.lot;
create policy lot_select_staff on public.lot
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

-- DECISION, flagged for sign-off. "Operator SELECTs lot: only lots available at
-- authz.user_machine()" has no direct expression in the M01 schema -- lot has no
-- machine_id, and nothing else records where a parcel of steel is standing. The
-- only column that means "where is it" is lot.location.
--
-- So: a lot is at the operator's machine when its location names that machine's
-- code, or when it has already passed across that machine on a job card. The
-- second clause matters because status leaves 'available' the moment the
-- operator draws the lot in, and their own job card would otherwise show a
-- blank input.
--
-- This fails closed. lot.location is NULL on every row today, so an operator
-- sees nothing until M08 stamps the machine code when material is staged. That
-- is the right direction for a lockdown migration, but M08 has to honour the
-- convention or the shop floor sees an empty picker.
drop policy if exists lot_select_operator on public.lot;
create policy lot_select_operator on public.lot
  for select to authenticated
  using (
    authz.is_operator()
    and plant_id = authz.user_plant()
    and (
      (status = 'available' and location = authz.user_machine_code())
      or authz.lot_touched_by_user_machine(id)
    )
  );

-- ---------------------------------------------------------------------------
-- job_card
-- ---------------------------------------------------------------------------

-- Office and supervisor read the whole plant. Office gets no UPDATE policy at
-- all: DP-01 M04, "No approve. No job_card UPDATE."
drop policy if exists job_card_select_staff on public.job_card;
create policy job_card_select_staff on public.job_card
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

-- SYSTEM_DESIGN §6: "One job card at their machine. Nothing else." Scoped to the
-- machine, not the plant and not the shift -- an operator coming on shift needs
-- to see what the previous crew left behind on the same line.
drop policy if exists job_card_select_operator on public.job_card;
create policy job_card_select_operator on public.job_card
  for select to authenticated
  using (
    authz.is_operator()
    and machine_id = authz.user_machine()
  );

-- Machine and open shift, per DP-01 M04. worker_id is pinned to the caller as
-- well: SYSTEM_DESIGN §6 puts operators on PIN auth precisely so that entries
-- are attributable, and an operator who can file a card under a colleague's name
-- has given that back.
--
-- status is held below 'approved' here as well as on UPDATE. "No approve, ever,
-- by any path" includes arriving pre-approved.
drop policy if exists job_card_insert_operator on public.job_card;
create policy job_card_insert_operator on public.job_card
  for insert to authenticated
  with check (
    authz.is_operator()
    and plant_id   = authz.user_plant()
    and machine_id = authz.user_machine()
    and shift_id   = authz.current_shift()
    and worker_id  = authz.user_worker_id()
    and status in ('draft', 'pending_approval')
    and approved_by is null
    and approved_at is null
  );

-- Their own rows, while still draft. USING sees the row as it stands, so a card
-- that has moved to pending_approval, approved or rejected is out of reach --
-- which is what stops an operator editing weights out from under a supervisor
-- who is looking at the card.
--
-- WITH CHECK pins the row down after the edit: same machine, same worker, same
-- open shift, and never approved. Without the shift_id clause an operator could
-- re-point a card at a closed shift and land an imbalance in a period nobody is
-- still reconciling.
drop policy if exists job_card_update_operator on public.job_card;
create policy job_card_update_operator on public.job_card
  for update to authenticated
  using (
    authz.is_operator()
    and machine_id = authz.user_machine()
    and worker_id  = authz.user_worker_id()
    and status     = 'draft'
  )
  with check (
    authz.is_operator()
    and plant_id   = authz.user_plant()
    and machine_id = authz.user_machine()
    and shift_id   = authz.current_shift()
    and worker_id  = authz.user_worker_id()
    and status in ('draft', 'pending_approval')
    and approved_by is null
    and approved_at is null
  );

-- The approve/reject transition, and nothing else. Which COLUMNS may move is
-- enforced by trg_job_card_supervisor_scope above, because no policy expression
-- can see the old and the new row at once.
--
-- approved_by is pinned to the caller: an approval attributed to someone else is
-- worse than no approval, because it reads as a second pair of eyes that never
-- looked.
drop policy if exists job_card_update_supervisor on public.job_card;
create policy job_card_update_supervisor on public.job_card
  for update to authenticated
  using (
    authz.is_supervisor()
    and plant_id = authz.user_plant()
  )
  with check (
    authz.is_supervisor()
    and plant_id = authz.user_plant()
    and (status <> 'approved' or approved_by = authz.user_worker_id())
  );

-- ---------------------------------------------------------------------------
-- job_input / job_output / scrap_entry / quality_check
-- ---------------------------------------------------------------------------
--
-- Same shape four times: staff read the plant, the operator reads their machine
-- and writes into a card that is at their machine in the shift that is open now.
-- The machine and shift live on the parent job_card, so both sides route through
-- the authz helpers rather than repeating the join in eight policies.

drop policy if exists job_input_select_staff on public.job_input;
create policy job_input_select_staff on public.job_input
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

drop policy if exists job_input_select_operator on public.job_input;
create policy job_input_select_operator on public.job_input
  for select to authenticated
  using (authz.is_operator() and authz.job_card_at_user_machine(job_card_id));

drop policy if exists job_input_insert_operator on public.job_input;
create policy job_input_insert_operator on public.job_input
  for insert to authenticated
  with check (
    authz.is_operator()
    and plant_id = authz.user_plant()
    and authz.job_card_open_at_user_machine(job_card_id)
  );

drop policy if exists job_output_select_staff on public.job_output;
create policy job_output_select_staff on public.job_output
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

drop policy if exists job_output_select_operator on public.job_output;
create policy job_output_select_operator on public.job_output
  for select to authenticated
  using (authz.is_operator() and authz.job_card_at_user_machine(job_card_id));

drop policy if exists job_output_insert_operator on public.job_output;
create policy job_output_insert_operator on public.job_output
  for insert to authenticated
  with check (
    authz.is_operator()
    and plant_id = authz.user_plant()
    and authz.job_card_open_at_user_machine(job_card_id)
  );

drop policy if exists scrap_entry_select_staff on public.scrap_entry;
create policy scrap_entry_select_staff on public.scrap_entry
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

drop policy if exists scrap_entry_select_operator on public.scrap_entry;
create policy scrap_entry_select_operator on public.scrap_entry
  for select to authenticated
  using (authz.is_operator() and authz.job_card_at_user_machine(job_card_id));

drop policy if exists scrap_entry_insert_operator on public.scrap_entry;
create policy scrap_entry_insert_operator on public.scrap_entry
  for insert to authenticated
  with check (
    authz.is_operator()
    and plant_id = authz.user_plant()
    and authz.job_card_open_at_user_machine(job_card_id)
  );

drop policy if exists quality_check_select_staff on public.quality_check;
create policy quality_check_select_staff on public.quality_check
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

drop policy if exists quality_check_select_operator on public.quality_check;
create policy quality_check_select_operator on public.quality_check
  for select to authenticated
  using (authz.is_operator() and authz.job_card_at_user_machine(job_card_id));

drop policy if exists quality_check_insert_operator on public.quality_check;
create policy quality_check_insert_operator on public.quality_check
  for insert to authenticated
  with check (
    authz.is_operator()
    and plant_id = authz.user_plant()
    and authz.job_card_open_at_user_machine(job_card_id)
  );

-- ---------------------------------------------------------------------------
-- production_output
-- ---------------------------------------------------------------------------
--
-- Read only, for everyone. DP-01 M11: "Pipe mill counts pieces; it never weighs
-- a bundle" -- weight_kg is derived from the piece count by calc.mill_output, so
-- the row is written by the engine, not typed. A client INSERT here would be a
-- client supplying a weight the whole design says it must not.
drop policy if exists production_output_select_staff on public.production_output;
create policy production_output_select_staff on public.production_output
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

drop policy if exists production_output_select_operator on public.production_output;
create policy production_output_select_operator on public.production_output
  for select to authenticated
  using (authz.is_operator() and authz.job_card_at_user_machine(job_card_id));
