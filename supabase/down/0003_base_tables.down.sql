-- Down: 0003_base_tables.sql
--
-- worker references machine, and everything references plant, so the order
-- matters. util goes last because the trigger functions live there.

drop table if exists public.worker;
drop table if exists public.machine;
drop table if exists public.shift;
drop table if exists public.plant;

drop function if exists util.attach_updated_at(regclass);
drop function if exists util.set_updated_at();
drop schema if exists util;
