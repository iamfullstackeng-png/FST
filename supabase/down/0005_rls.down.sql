-- Down: 0005_rls.sql
--
-- Drops policies and identity helpers. RLS itself is left ENABLED: disabling it
-- would open every table to every authenticated user, which is a worse state
-- than the one this migration created.

drop policy if exists audit_log_select_staff   on public.audit_log;
drop policy if exists worker_write_office      on public.worker;
drop policy if exists worker_select_roster     on public.worker;
drop policy if exists worker_select_self       on public.worker;
drop policy if exists machine_write_office     on public.machine;
drop policy if exists machine_select_same_plant on public.machine;
drop policy if exists shift_write_office       on public.shift;
drop policy if exists shift_select_same_plant  on public.shift;
drop policy if exists plant_write_office       on public.plant;
drop policy if exists plant_select_same_plant  on public.plant;

drop schema if exists authz cascade;
