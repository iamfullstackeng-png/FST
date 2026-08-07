-- 0005_rls.sql
--
-- Row-level security scaffolding: identity helpers and starter policies on the
-- base tables. The full policy set for production tables lands at M04 (0012).
--
-- Implements: SYSTEM_DESIGN §6 (roles and access) -- "Enforced by Postgres RLS,
-- not by hiding UI."
--
-- Default-deny is the point. RLS is enabled on every table; a table with no
-- policy for a role returns zero rows for that role. Never add a permissive
-- fallback to "fix" a missing policy -- write the policy.

-- ---------------------------------------------------------------------------
-- Identity helpers
-- ---------------------------------------------------------------------------
--
-- DEVIATION, flagged for sign-off: DP-01 M04 names these auth.user_role(),
-- auth.user_plant(), auth.user_machine(). Supabase reserves the `auth` schema
-- for GoTrue -- it is owned by supabase_auth_admin and a migration attempting
-- `create function auth.user_role()` fails with "permission denied for schema
-- auth". The function names are unchanged; only the schema differs.
--
-- `authz` rather than `public` on purpose: PostgREST exposes every function in
-- an exposed schema as an RPC endpoint, so public.user_role() would become a
-- callable API. authz is absent from [api] schemas in config.toml and so is
-- not reachable over HTTP.
create schema if not exists authz;

comment on schema authz is
  'RLS identity helpers. Not exposed via PostgREST. DP-01 M04 specifies these as auth.*, but Supabase reserves the auth schema.';

-- Policies are evaluated as the querying role, so those roles need to reach
-- the helpers. USAGE on the schema only -- no table grants are implied.
grant usage on schema authz to authenticated, anon, service_role;

--
-- These resolve identity from the worker table via auth.uid(), NOT from JWT
-- claims. A JWT claim is a snapshot taken at login: deactivate a worker or move
-- an operator to another machine and a claim-based check keeps honouring the
-- old value until the token expires. A table lookup takes effect immediately.
--
-- SECURITY DEFINER because these are called from policies ON the worker table.
-- The function owner (postgres) owns worker and so bypasses its RLS, which
-- breaks what would otherwise be infinite policy recursion. This is why worker
-- must never get FORCE ROW LEVEL SECURITY.

create or replace function authz.user_role()
returns user_role
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select w.role
  from public.worker w
  where w.auth_user_id = auth.uid()
    and w.is_active
  limit 1;
$$;

comment on function authz.user_role() is
  'The caller''s role, resolved live from worker. Returns null for an unauthenticated or deactivated user, which denies by default. SYSTEM_DESIGN §6.';

create or replace function authz.user_plant()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select w.plant_id
  from public.worker w
  where w.auth_user_id = auth.uid()
    and w.is_active
  limit 1;
$$;

comment on function authz.user_plant() is
  'The caller''s plant. Every production policy is scoped by this. SYSTEM_DESIGN §4 (multi-plant readiness).';

create or replace function authz.user_machine()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select w.machine_id
  from public.worker w
  where w.auth_user_id = auth.uid()
    and w.is_active
  limit 1;
$$;

comment on function authz.user_machine() is
  'The operator''s single machine. Null for every other role. Operator write policies scope to this. SYSTEM_DESIGN §6.';

create or replace function authz.user_worker_id()
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select w.id
  from public.worker w
  where w.auth_user_id = auth.uid()
    and w.is_active
  limit 1;
$$;

comment on function authz.user_worker_id() is
  'The caller''s worker row id, for "own records only" policies. SYSTEM_DESIGN §6.';

-- Convenience predicates. Policies read better as authz.is_office() than as a
-- repeated enum comparison, and a role rename becomes a one-line change.
create or replace function authz.is_office()     returns boolean language sql stable as $$ select authz.user_role() = 'office'     $$;
create or replace function authz.is_owner()      returns boolean language sql stable as $$ select authz.user_role() = 'owner'      $$;
create or replace function authz.is_supervisor() returns boolean language sql stable as $$ select authz.user_role() = 'supervisor' $$;
create or replace function authz.is_operator()   returns boolean language sql stable as $$ select authz.user_role() = 'operator'   $$;

-- SECURITY DEFINER functions are executable by PUBLIC by default. Revoke, then
-- grant deliberately, so a future helper cannot leak by inheriting the default.
revoke all on all functions in schema authz from public;
grant execute on all functions in schema authz to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------

alter table public.plant     enable row level security;
alter table public.shift     enable row level security;
alter table public.machine   enable row level security;
alter table public.worker    enable row level security;
alter table public.audit_log enable row level security;

-- ---------------------------------------------------------------------------
-- Starter policies
-- ---------------------------------------------------------------------------
--
-- Master data is readable by every authenticated worker in the same plant. An
-- operator needs to see their machine and shift to record anything at all;
-- withholding it buys no security and breaks the offline cache (§7).
--
-- Writes to master data are office-only. Owner is read-only everywhere by
-- design (§6: "Read-only dashboards. No entry.") -- there is deliberately no
-- INSERT/UPDATE/DELETE policy for owner on any table.

drop policy if exists plant_select_same_plant on public.plant;
create policy plant_select_same_plant on public.plant
  for select to authenticated
  using (id = authz.user_plant());

drop policy if exists plant_write_office on public.plant;
create policy plant_write_office on public.plant
  for all to authenticated
  using (authz.is_office() and id = authz.user_plant())
  with check (authz.is_office() and id = authz.user_plant());

drop policy if exists shift_select_same_plant on public.shift;
create policy shift_select_same_plant on public.shift
  for select to authenticated
  using (plant_id = authz.user_plant());

drop policy if exists shift_write_office on public.shift;
create policy shift_write_office on public.shift
  for all to authenticated
  using (authz.is_office() and plant_id = authz.user_plant())
  with check (authz.is_office() and plant_id = authz.user_plant());

drop policy if exists machine_select_same_plant on public.machine;
create policy machine_select_same_plant on public.machine
  for select to authenticated
  using (plant_id = authz.user_plant());

drop policy if exists machine_write_office on public.machine;
create policy machine_write_office on public.machine
  for all to authenticated
  using (authz.is_office() and plant_id = authz.user_plant())
  with check (authz.is_office() and plant_id = authz.user_plant());

-- Worker rows carry credentials, so reads are narrower: office and supervisor
-- see the roster; everyone else sees only themselves.
drop policy if exists worker_select_self on public.worker;
create policy worker_select_self on public.worker
  for select to authenticated
  using (auth_user_id = auth.uid());

drop policy if exists worker_select_roster on public.worker;
create policy worker_select_roster on public.worker
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );

drop policy if exists worker_write_office on public.worker;
create policy worker_write_office on public.worker
  for all to authenticated
  using (authz.is_office() and plant_id = authz.user_plant())
  with check (authz.is_office() and plant_id = authz.user_plant());

-- audit_log: readable by office and supervisor within their plant. No INSERT
-- policy for anyone -- rows arrive only through util.audit_row_change(), which
-- is SECURITY DEFINER. UPDATE and DELETE are already impossible via the rules
-- in 0004; the absent policies are a second, independent barrier.
drop policy if exists audit_log_select_staff on public.audit_log;
create policy audit_log_select_staff on public.audit_log
  for select to authenticated
  using (
    plant_id = authz.user_plant()
    and (authz.is_office() or authz.is_supervisor())
  );
