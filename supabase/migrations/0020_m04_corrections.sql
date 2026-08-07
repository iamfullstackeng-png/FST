-- 0020_m04_corrections.sql  --  M04 review follow-up
--
-- Two changes from the M04 review, both about failures that are currently
-- invisible rather than absent.

-- ===========================================================================
-- 1. Timezone moves from a session GUC to the plant row
-- ===========================================================================
--
-- 0016 resolved "the open shift for this plant, now" against a GUC,
-- app.plant_timezone, defaulting to Asia/Karachi when unset. Nothing sets it.
--
-- That is worse than a missing feature. The fallback is correct today, so the
-- system behaves; the moment a second plant exists in another timezone, the
-- fallback is silently wrong and every operator write in that plant is refused
-- or accepted against the wrong shift, with nothing to see in a log. A default
-- that is right by luck hides the failure instead of preventing it.
--
-- The plant table already exists and is already the scope every production
-- policy resolves through. The timezone belongs on it.

alter table public.plant
  add column if not exists timezone text not null default 'Asia/Karachi';

alter table public.plant
  drop constraint if exists plant_timezone_not_blank;
alter table public.plant
  add constraint plant_timezone_not_blank check (length(btrim(timezone)) > 0);

comment on column public.plant.timezone is
$doc$IANA timezone name for this plant's wall clock, e.g. Asia/Karachi.

authz.current_shift() resolves the open shift against this, so a wrong value
does not fail loudly -- it silently moves every shift boundary and, with it,
which operators may write. Validated on write by trg_plant_timezone_valid
rather than trusted, because there is no read-time symptom.

DP-01 M04 review, change 1. SYSTEM_DESIGN §4 (multi-plant readiness).$doc$;

-- A CHECK constraint cannot consult pg_timezone_names -- it is a view over the
-- tz database, which is not immutable and can change under a server upgrade.
-- A trigger can, and validating on write is the right end: plant rows are
-- written by hand a handful of times in the system's life, and read on every
-- operator statement.
create or replace function util.assert_valid_timezone()
returns trigger
language plpgsql
set search_path = pg_catalog, pg_temp
as $$
begin
  if not exists (select 1 from pg_timezone_names z where z.name = new.timezone) then
    raise exception 'plant.timezone "%" is not a timezone this server recognises', new.timezone
      using
        errcode = '22023',
        hint    = 'Use an IANA name such as Asia/Karachi. List them with: select name from pg_timezone_names.';
  end if;
  return new;
end;
$$;

comment on function util.assert_valid_timezone() is
  'Rejects a plant timezone the server cannot resolve. Validated on write because a bad value has no read-time symptom -- it just moves the shift boundary. DP-01 M04 review.';

drop trigger if exists trg_plant_timezone_valid on public.plant;
create trigger trg_plant_timezone_valid
  before insert or update of timezone on public.plant
  for each row execute function util.assert_valid_timezone();

-- No fallback, deliberately. If the caller has no active worker row there is no
-- plant, so this returns NULL, authz.current_shift() finds no open shift, and
-- every operator write is refused. Failing closed is the correct answer to
-- "which plant's clock?" when the answer is "none".
--
-- SECURITY DEFINER because the caller may be a role with no SELECT on plant at
-- all -- owner has none by design, and anon has none at any level.
create or replace function authz.plant_local_time()
returns time
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select (now() at time zone p.timezone)::time
  from public.plant p
  where p.id = authz.user_plant();
$$;

comment on function authz.plant_local_time() is
  'Wall-clock time at the caller''s plant, from plant.timezone. NULL when the caller has no plant, which denies every operator write. Replaces the app.plant_timezone GUC from 0016 -- an unset GUC fell back to a value that was correct by luck. DP-01 M04 review, change 1.';

-- 0016's revoke/grant pair is point-in-time; a replaced function keeps its
-- privileges, but a future reader should not have to know that.
revoke all on function authz.plant_local_time() from public;
grant execute on function authz.plant_local_time() to authenticated, service_role;

-- ===========================================================================
-- 2. The definer-view hazard, recorded where it will be read
-- ===========================================================================
--
-- Every table below is protected by RLS and nothing else. A view over one of
-- them is, by PostgreSQL default, a SECURITY DEFINER view: it executes with the
-- privileges of the view's owner, and the owner here is postgres, who owns the
-- tables and therefore bypasses their RLS entirely.
--
-- The failure mode is specific and quiet. M04 gives owner no base-table access
-- at all, on the understanding that M16/M17 will build reporting views. Build
-- one of those views the default way and the owner sees every plant, every job
-- card and every weight -- and nothing fails, nothing logs, no test that only
-- checks base tables notices. The policy set would still be perfect and the
-- system would still be wide open.
--
-- This is recorded on the tables themselves rather than in a design document
-- because the person who writes that view will be looking at the table, in a
-- database, at 11pm.

comment on schema authz is
$doc$RLS identity helpers. Not exposed via PostgREST.

DP-01 M04 specifies these as auth.*, but Supabase reserves the auth schema for
GoTrue and rejects our DDL there.

REPORTING VIEWS -- read this before writing one. A view is SECURITY DEFINER by
default in PostgreSQL. Because postgres owns every table in public, a view
created the default way runs as postgres and bypasses the RLS underneath it
completely. The helpers in this schema then never run, and a role that M04
grants nothing -- owner, most of all -- reads every row of every plant with no
error and no log line.

Any view over a table in public must be created WITH (security_invoker = true),
so the querying role's policies still apply. public.v_lot_current is the
worked example. If a view genuinely needs to see past RLS, it must filter by
authz.user_plant() in its own body and say so in its comment.$doc$;

-- Append the same warning to every RLS-protected table, without destroying the
-- comment already there. Idempotent: re-running adds nothing.
do $$
declare
  target text;
  existing text;
  note constant text := E'\n\nREPORTING VIEWS: any view over this table must be created WITH (security_invoker = true). A view is SECURITY DEFINER by default and, since postgres owns this table, would bypass its RLS entirely -- silently, for every role, including owner, who M04 grants no base-table access at all. See the comment on schema authz.';
  protected constant text[] := array[
    'plant', 'shift', 'machine', 'worker', 'audit_log',
    'supplier', 'steel_grade', 'pipe_sku', 'scrap_reason', 'tolerance_rule',
    'process_setting', 'coil_receipt', 'lot',
    'job_card', 'job_input', 'job_output',
    'scrap_entry', 'quality_check', 'production_output'
  ];
begin
  foreach target in array protected loop
    existing := obj_description(format('public.%I', target)::regclass, 'pg_class');
    if existing is null or position(note in existing) = 0 then
      execute format('comment on table public.%I is %L', target, coalesce(existing, '') || note);
    end if;
  end loop;
end $$;
