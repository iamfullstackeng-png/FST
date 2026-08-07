-- 0015_audit.sql  --  M04, audit
--
-- Attaches the generic audit trigger built in 0004 to every weight-bearing
-- table, and hardens audit_log so that append-only means append-only.
--
-- Implements: SYSTEM_DESIGN §4 (audit_log -- append only), DP-01 M04
-- ("Audit trigger attached to every weight-bearing table [...] audit_log
-- rejects UPDATE and DELETE").
--
-- Nothing here defines a second trigger function. 0004 already built one
-- generic util.audit_row_change() that diffs to_jsonb(OLD) against
-- to_jsonb(NEW), so a column added to any audited table at M07 or M22 is
-- covered the moment it exists, with no edit to this file.

-- ---------------------------------------------------------------------------
-- 1. device_id from the request header
-- ---------------------------------------------------------------------------
--
-- DP-01 M04 wants the tablet identity on every audit row. PostgREST publishes
-- the request headers as a JSON GUC, so a device sending `X-Device-Id: TAB-03`
-- is traceable without the client having to remember to write the column.
--
-- 0004 read only the app.device_id GUC, which a PIN session sets by hand. That
-- stays as the fallback: an Edge Function or a psql session has no HTTP headers
-- but can still identify itself.
--
-- Every lookup is `current_setting(..., true)` and every parse is wrapped, so a
-- missing header, an unset GUC or a malformed headers blob yields NULL. A
-- server-side change with no device is normal and must never abort the write
-- it is trying to record.
create or replace function util.current_device_id()
returns text
language plpgsql
stable
as $$
declare
  header_device text;
begin
  begin
    header_device := nullif(
      current_setting('request.headers', true)::json ->> 'x-device-id', ''
    );
  exception when others then
    -- Not valid JSON, or no request context at all. Not an error here.
    header_device := null;
  end;

  if header_device is not null then
    return header_device;
  end if;

  begin
    return nullif(current_setting('app.device_id', true), '');
  exception when others then
    return null;
  end;
end;
$$;

comment on function util.current_device_id() is
  'Tablet identity: the X-Device-Id request header, else the app.device_id GUC set by PIN sessions, else NULL. Never raises -- a server-side write with no device is normal. SYSTEM_DESIGN §7, DP-01 M04.';

-- ---------------------------------------------------------------------------
-- 2. Attach the audit trigger to every weight-bearing table
-- ---------------------------------------------------------------------------
--
-- One function, attached eight times. util.attach_audit is idempotent, so this
-- migration is safe to re-run and a later migration adding a ninth table just
-- adds a ninth call.
--
-- The eight are every table that carries or determines a weight:
--   coil_receipt       declared_kg, actual_kg -- the only door raw steel enters
--   lot                weight_kg              -- every parcel of steel
--   job_card           loss_kg                -- the unaccounted remainder
--   job_input          weight_kg              -- left side of the balance rule
--   job_output         weight_kg              -- right side
--   scrap_entry        weight_kg              -- right side
--   quality_check      measured_value         -- decides whether a lot ships
--   production_output  piece_count, weight_kg -- finished pipe
--
-- No column is excluded on any of them. 0004 excludes worker.pin_hash because
-- an audit row is permanent and a credential hash does not belong in a table
-- that can never be corrected; none of the eight carries a secret.
select util.attach_audit('public.coil_receipt');
select util.attach_audit('public.lot');
select util.attach_audit('public.job_card');
select util.attach_audit('public.job_input');
select util.attach_audit('public.job_output');
select util.attach_audit('public.scrap_entry');
select util.attach_audit('public.quality_check');
select util.attach_audit('public.production_output');

-- ---------------------------------------------------------------------------
-- 3. Append-only enforcement
-- ---------------------------------------------------------------------------
--
-- FINDING, verified against this database before the code below was written.
-- The rule/trigger interaction does not work the way the M01 note assumed, and
-- the difference is the whole point of the mechanism.
--
-- Rules are applied by the QUERY REWRITER, before a plan exists. Row-level
-- triggers fire during EXECUTION of that plan. A `DO INSTEAD NOTHING` rule
-- rewrites `UPDATE audit_log ...` into no statement at all, so execution never
-- happens and a BEFORE UPDATE trigger on the same table NEVER FIRES. Measured:
--
--     update probe set v='c' where id=1;   ->  UPDATE 0     (no error raised)
--     select * from probe;                 ->  row unchanged
--
-- The row is safe and the caller is told nothing. For an offline tablet that
-- queues a write and reports success on a 200, silence is the worst possible
-- answer: the operator believes the correction landed.
--
-- So the rules are kept -- rewriting is what makes them unbypassable by the
-- service role, which holds BYPASSRLS and would walk straight through a policy
-- -- but their ACTION now raises instead of doing nothing:
--
--     update probe set v='c' where id=1;   ->  ERROR: append-only
--     select * from probe;                 ->  row unchanged
--
-- Both properties at once, which `DO INSTEAD NOTHING` plus a trigger cannot
-- give. See supabase/tests/0005_audit.test.sql, which asserts the raise and the
-- unchanged contents in the same test.

-- Volatile by definition: it never returns. Returns void rather than boolean so
-- a caller cannot mistake it for a predicate that might be false.
create or replace function util.reject_audit_log_mutation(p_operation text)
returns void
language plpgsql
as $$
begin
  raise exception 'audit_log is append-only: % is not permitted', p_operation
    using
      errcode = '42501',  -- insufficient_privilege: the standard "never allowed"
      hint    = 'Correct a mistake by inserting a compensating row on the source table. History is not editable.';
end;
$$;

comment on function util.reject_audit_log_mutation(text) is
  'Raises 42501 for any attempt to mutate audit_log. Invoked from the rewrite rules, so it fires for the service role and the table owner alike. SYSTEM_DESIGN §4.';

-- CREATE OR REPLACE, because 0004 already created these as DO INSTEAD NOTHING.
-- The event and target are unchanged; only the action becomes one that speaks.
create or replace rule audit_log_no_update as
  on update to public.audit_log
  do instead select util.reject_audit_log_mutation('UPDATE');

create or replace rule audit_log_no_delete as
  on delete to public.audit_log
  do instead select util.reject_audit_log_mutation('DELETE');

comment on rule audit_log_no_update on public.audit_log is
  'Append-only. Applied at rewrite time, so it covers the service role (BYPASSRLS) and the table owner. The action raises rather than silently discarding the statement. SYSTEM_DESIGN §4.';
comment on rule audit_log_no_delete on public.audit_log is
  'Append-only. See audit_log_no_update. SYSTEM_DESIGN §4.';

-- The trigger is created anyway, and it is DORMANT while the rules exist -- the
-- rewriter disposes of the statement long before any trigger could fire, which
-- is exactly what the probe above measured.
--
-- It is here as the second barrier for one specific failure: someone runs
-- `ALTER TABLE audit_log DISABLE RULE ...` or drops the rules. Rules are not
-- actually harder to disable than triggers (both need table ownership); what
-- they are is harder to *route around*, because they act before execution. If
-- the rules go, this trigger is what still stands between a mistake and the
-- history, and it fails loudly with the same error the rules raise.
create or replace function util.reject_audit_log_mutation_trigger()
returns trigger
language plpgsql
as $$
begin
  perform util.reject_audit_log_mutation(TG_OP);
  return null;  -- unreachable; the call above always raises.
end;
$$;

comment on function util.reject_audit_log_mutation_trigger() is
  'Trigger wrapper for util.reject_audit_log_mutation. Dormant while the append-only rules exist -- rewrite beats execution -- and the last line of defence if they are ever dropped.';

drop trigger if exists trg_audit_log_append_only on public.audit_log;
create trigger trg_audit_log_append_only
  before update or delete on public.audit_log
  for each row execute function util.reject_audit_log_mutation_trigger();

-- ---------------------------------------------------------------------------
-- 4. Forged history
-- ---------------------------------------------------------------------------
--
-- Blocking UPDATE and DELETE protects what is already written. It does nothing
-- about a row that was never true. A client that can INSERT into audit_log can
-- write "operator X changed 5000 to 4950" for a change that never happened,
-- which is worse than having no history at all, because it reads as evidence.
--
-- Rows must arrive down a server-side path. There are exactly two, and the guard
-- recognises both:
--
--   1. util.audit_row_change(), the trigger attached above. It is itself a
--      trigger, so the INSERT it issues runs nested -- trigger depth two or more.
--
--   2. A SECURITY DEFINER function owned by the table owner. M03's
--      fn.reopen_job_card records a reopen reason, which corresponds to no
--      column change and so has no trigger to ride in on. Inside a SECURITY
--      DEFINER function current_user is the owner; over PostgREST it is
--      authenticated, anon or service_role, whatever the JWT said.
--
-- Everything else is refused. That is the whole surface a client can reach,
-- including service_role -- which is the case that matters, because BYPASSRLS
-- means no policy would have stopped it.
--
-- This is deliberately NOT expressed as a missing GRANT or an absent policy.
-- Both of those are correct and both are below; neither survives contact with
-- another migration that grants the privilege back, and neither constrains
-- service_role at all.
create or replace function util.reject_forged_audit_row()
returns trigger
language plpgsql
as $$
declare
  table_owner oid;
begin
  select c.relowner into table_owner from pg_class c where c.oid = TG_RELID;

  if pg_trigger_depth() >= 2
     or to_regrole(current_user::text)::oid = table_owner then
    return new;
  end if;

  raise exception 'audit_log rows are written server-side only'
    using
      errcode = '42501',
      hint    = 'History is recorded by the audit trigger on the source table. Change the source row; the audit row follows.';
end;
$$;

comment on function util.reject_forged_audit_row() is
  'Rejects any INSERT into audit_log that did not come from the audit trigger or from a SECURITY DEFINER function owned by the table owner. Independent of GRANT and of RLS, so it holds for service_role. SYSTEM_DESIGN §4.';

drop trigger if exists trg_audit_log_no_forgery on public.audit_log;
create trigger trg_audit_log_no_forgery
  before insert on public.audit_log
  for each row execute function util.reject_forged_audit_row();

-- ---------------------------------------------------------------------------
-- 5. Privileges on audit_log
-- ---------------------------------------------------------------------------
--
-- A rule cannot see a TRUNCATE. TRUNCATE is not rewritten, fires no row
-- trigger, and empties the table -- and this database grants TRUNCATE on every
-- public table to anon, authenticated and service_role by default. Append-only
-- enforced by two mechanisms that both ignore the one statement that erases
-- everything is not append-only, and no trigger can cover this one.
--
-- So: strip everything, then hand back exactly SELECT.
revoke all on public.audit_log from public, anon, authenticated, service_role;

-- Reads are still filtered by the audit_log_select_staff policy from 0005 --
-- office and supervisor, own plant only. The grant is the outer gate; the
-- policy is the inner one.
grant select on public.audit_log to authenticated, service_role;

-- The withheld INSERT grant is the third barrier, after the forgery trigger and
-- the absent INSERT policy. It is the weakest of the three: a later migration
-- that grants INSERT back takes it away without any test noticing, which is why
-- the guarantee is carried by the trigger.
comment on table public.audit_log is
$doc$Append-only field-level change history. One row per changed field.

Written only by util.audit_row_change(), the SECURITY DEFINER trigger attached to
every weight-bearing table. A direct INSERT is refused by trg_audit_log_no_forgery
whatever privilege the caller holds, so history cannot be fabricated.

UPDATE and DELETE are rejected by rewrite rules whose action raises 42501 -- see
0015 for why the rule action raises rather than doing nothing. TRUNCATE is not
rewritable and fires no trigger, so it is closed by revoking the privilege.

SYSTEM_DESIGN §4, DP-01 M04.$doc$;
