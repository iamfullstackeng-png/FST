-- 0004_audit.sql
--
-- Append-only audit log and the generic trigger any table can attach to.
-- The full attachment across every weight-bearing table happens at M04; this
-- migration builds the mechanism and proves it on the base tables.
--
-- Implements: SYSTEM_DESIGN §4 (audit_log), §3 (logic lives in Postgres).

-- ---------------------------------------------------------------------------
-- audit_log
-- ---------------------------------------------------------------------------

-- SYSTEM_DESIGN §4: "audit_log -- append only: table, record_id, field,
-- old_value, new_value, actor_id, at, device".
--
-- One row per changed FIELD, not per changed row. A job card whose weight and
-- status both change writes two rows. Field-level granularity is what makes
-- "every weight change appears in audit_log with old and new value" (M04
-- acceptance) answerable with a single WHERE.
create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  table_name  text        not null,
  record_id   uuid        not null,
  field_name  text        not null,
  old_value   text,
  new_value   text,
  operation   text        not null,
  actor_id    uuid,
  device_id   text,
  changed_at  timestamptz not null default now(),
  plant_id    uuid references public.plant (id) on delete restrict,

  constraint audit_log_operation_valid check (operation in ('INSERT', 'UPDATE', 'DELETE'))
);

comment on table public.audit_log is
  'Append-only field-level change history. One row per changed field. UPDATE and DELETE are blocked by rule, not by policy. SYSTEM_DESIGN §4.';
comment on column public.audit_log.field_name is
  'The single column that changed. A multi-column UPDATE writes one row per column.';
comment on column public.audit_log.device_id is
  'Tablet identity from the JWT claim, so an offline device can be traced. SYSTEM_DESIGN §7.';

create index if not exists audit_log_record_idx    on public.audit_log (table_name, record_id, changed_at desc);
create index if not exists audit_log_actor_idx     on public.audit_log (actor_id, changed_at desc);
create index if not exists audit_log_changed_at_idx on public.audit_log (changed_at desc);

-- ---------------------------------------------------------------------------
-- Append-only enforcement
-- ---------------------------------------------------------------------------

-- RULES, not policies. A rule rewrites the query to nothing for every caller
-- including the table owner, the service role, and a superuser session -- there
-- is no BYPASSRLS equivalent to escape it. Triggers that RAISE would be
-- disableable with ALTER TABLE ... DISABLE TRIGGER; rules are not.
--
-- SYSTEM_DESIGN §4: "audit_log -- append only". No exceptions means no exceptions.
create or replace rule audit_log_no_update as
  on update to public.audit_log do instead nothing;

create or replace rule audit_log_no_delete as
  on delete to public.audit_log do instead nothing;

comment on rule audit_log_no_update on public.audit_log is
  'Append-only. DO INSTEAD NOTHING cannot be bypassed by the service role. SYSTEM_DESIGN §4.';

-- ---------------------------------------------------------------------------
-- Actor resolution
-- ---------------------------------------------------------------------------

-- Who is making this change. Falls back through: Supabase auth.uid() ->
-- an explicit app.actor_id GUC (used by PIN-authenticated operator sessions,
-- which have no auth.users row) -> null for system/seed writes.
create or replace function util.current_actor_id()
returns uuid
language plpgsql
stable
as $$
declare
  claim_actor uuid;
begin
  begin
    claim_actor := auth.uid();
  exception when others then
    claim_actor := null;
  end;

  if claim_actor is not null then
    return claim_actor;
  end if;

  begin
    claim_actor := nullif(current_setting('app.actor_id', true), '')::uuid;
  exception when others then
    claim_actor := null;
  end;

  return claim_actor;
end;
$$;

comment on function util.current_actor_id() is
  'Resolves the acting user: auth.uid(), else the app.actor_id GUC set by PIN sessions, else null. SYSTEM_DESIGN §6.';

create or replace function util.current_device_id()
returns text
language sql
stable
as $$
  select nullif(current_setting('app.device_id', true), '');
$$;

comment on function util.current_device_id() is
  'Tablet identity from the app.device_id GUC, for tracing offline writes. SYSTEM_DESIGN §7.';

-- ---------------------------------------------------------------------------
-- Generic audit trigger
-- ---------------------------------------------------------------------------

-- Attachable to any table with a uuid primary key named id. Compares OLD and
-- NEW column by column and writes one audit row per actual change.
--
-- Optional TG_ARGV[0]: comma-separated columns to ignore. updated_at is always
-- ignored -- it changes on every update by definition and would double the log
-- for no information.
create or replace function util.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = public, util, pg_temp
as $$
declare
  ignored     text[] := array['updated_at'];
  col         text;
  old_json    jsonb;
  new_json    jsonb;
  old_val     text;
  new_val     text;
  rec_id      uuid;
  rec_plant   uuid;
  actor       uuid := util.current_actor_id();
  device      text := util.current_device_id();
begin
  if TG_NARGS > 0 and TG_ARGV[0] is not null and TG_ARGV[0] <> '' then
    ignored := ignored || string_to_array(TG_ARGV[0], ',');
  end if;

  old_json := case when TG_OP = 'INSERT' then '{}'::jsonb else to_jsonb(OLD) end;
  new_json := case when TG_OP = 'DELETE' then '{}'::jsonb else to_jsonb(NEW) end;

  rec_id := coalesce((new_json ->> 'id')::uuid, (old_json ->> 'id')::uuid);

  -- plant_id is on every table except plant itself, where the row IS the plant.
  if TG_TABLE_NAME = 'plant' then
    rec_plant := rec_id;
  else
    rec_plant := coalesce(
      nullif(new_json ->> 'plant_id', '')::uuid,
      nullif(old_json ->> 'plant_id', '')::uuid
    );
  end if;

  for col in
    select key from jsonb_object_keys(old_json || new_json) as t(key)
  loop
    continue when col = any (ignored);

    old_val := old_json ->> col;
    new_val := new_json ->> col;

    -- IS DISTINCT FROM so a null -> value change is recorded and a
    -- value -> same-value no-op is not.
    if old_val is distinct from new_val then
      insert into public.audit_log (
        table_name, record_id, field_name, old_value, new_value,
        operation, actor_id, device_id, plant_id
      )
      values (
        TG_TABLE_NAME, rec_id, col, old_val, new_val,
        TG_OP, actor, device, rec_plant
      );
    end if;
  end loop;

  return null;  -- AFTER trigger; return value is ignored.
end;
$$;

comment on function util.audit_row_change() is
  'Generic AFTER INSERT/UPDATE/DELETE trigger. Writes one audit_log row per changed field. Attach with util.attach_audit(table, ignored_cols). SYSTEM_DESIGN §4.';

-- Idempotent attachment helper, mirroring util.attach_updated_at.
create or replace function util.attach_audit(target_table regclass, ignored_columns text default '')
returns void
language plpgsql
as $$
declare
  trigger_name text := 'trg_audit';
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = target_table and tgname = trigger_name and not tgisinternal
  ) then
    execute format(
      'create trigger %I after insert or update or delete on %s
         for each row execute function util.audit_row_change(%L)',
      trigger_name, target_table::text, ignored_columns
    );
  end if;
end;
$$;

comment on function util.attach_audit(regclass, text) is
  'Idempotently attaches the generic audit trigger. M04 attaches it to every weight-bearing table.';

-- Base tables are audited from the start. Master-data edits (a machine moved to
-- a different process, a worker deactivated) change how production reads.
select util.attach_audit('public.plant');
select util.attach_audit('public.shift');
select util.attach_audit('public.machine');
-- pin_hash is excluded deliberately: logging a credential hash on every change
-- would put it in a table that, by design, can never be corrected or purged.
select util.attach_audit('public.worker', 'pin_hash');
