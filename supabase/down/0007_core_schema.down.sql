-- Down: 0007_core_schema.sql
--
-- Dropped in reverse dependency order. No CASCADE: if something outside this
-- migration references these tables, the drop should fail loudly rather than
-- silently take that object with it.

drop table if exists public.production_output;
drop table if exists public.quality_check;
drop table if exists public.scrap_entry;
drop table if exists public.job_output;
drop table if exists public.job_input;
drop table if exists public.job_card;
drop table if exists public.lot;
drop table if exists public.coil_receipt;
drop table if exists public.balance_setting;
drop table if exists public.tolerance_rule;
drop table if exists public.scrap_reason;
drop table if exists public.pipe_sku;
drop table if exists public.steel_grade;
drop table if exists public.supplier;

drop type if exists qc_status;
drop type if exists tolerance_action;
