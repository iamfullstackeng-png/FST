-- Down: 0004_audit.sql
--
-- The rules must go before the table, or the drop is blocked.

drop trigger if exists trg_audit on public.worker;
drop trigger if exists trg_audit on public.machine;
drop trigger if exists trg_audit on public.shift;
drop trigger if exists trg_audit on public.plant;

drop function if exists util.attach_audit(regclass, text);
drop function if exists util.audit_row_change();
drop function if exists util.current_device_id();
drop function if exists util.current_actor_id();

drop rule if exists audit_log_no_delete on public.audit_log;
drop rule if exists audit_log_no_update on public.audit_log;

drop table if exists public.audit_log;
