-- Down: 0017_process_settings.sql
--
-- Restores the 0007 shape: balance_setting back, loss_kg NOT NULL again.

drop table if exists public.process_setting;

delete from public.scrap_reason where code = 'MIL-SCRAP';

-- Existing NULLs must be resolved before NOT NULL can be restored. Defaulting
-- them to 0 is the only option available here, and it is lossy: a card whose
-- loss was never recorded becomes indistinguishable from one recorded as zero.
update public.job_card set loss_kg = 0 where loss_kg is null;
alter table public.job_card alter column loss_kg set default 0;
alter table public.job_card alter column loss_kg set not null;

create table if not exists public.balance_setting (
  id           uuid primary key default gen_random_uuid(),
  plant_id     uuid not null references public.plant (id) on delete restrict,
  process_type process_type,
  epsilon_kg   numeric(12,3) not null default 0.500,
  edge_trim_mm numeric(10,2) not null default 10.00,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  created_by   uuid references auth.users (id) on delete restrict,
  constraint balance_setting_epsilon_positive   check (epsilon_kg >= 0),
  constraint balance_setting_edge_trim_positive check (edge_trim_mm >= 0)
);

create unique index if not exists balance_setting_per_process
  on public.balance_setting (plant_id, process_type) where process_type is not null;
create unique index if not exists balance_setting_fallback
  on public.balance_setting (plant_id) where process_type is null;

select util.attach_updated_at('public.balance_setting');
alter table public.balance_setting enable row level security;
