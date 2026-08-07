-- 0017_process_settings.sql  --  M03 Part A, per-process settings
--
-- Implements: DP-01 M03, M18. SYSTEM_DESIGN §1.
--
-- Three changes, all prerequisites for the balance engine in 0018.

-- ---------------------------------------------------------------------------
-- 1. process_setting
-- ---------------------------------------------------------------------------
--
-- REPLACES public.balance_setting from 0007. That table did the same job keyed
-- on (plant_id, process_type) with a nullable-process fallback row. M03
-- specifies a simpler shape -- one row per process, process_type as the primary
-- key -- and nothing referenced balance_setting yet, so it is dropped rather
-- than left as a second place to look for the same number.
--
-- DEVIATION, flagged for sign-off: this table has no plant_id, because
-- process_type is the whole primary key. SYSTEM_DESIGN §4 and DP-01 both say
-- "plant_id on every table". Phase 1 is one plant, so nothing breaks today; a
-- second plant would need this table re-keyed to (plant_id, process_type).
drop table if exists public.balance_setting;

create table if not exists public.process_setting (
  process_type       process_type primary key,
  balance_epsilon_kg numeric(8,3) not null default 0.500,
  edge_trim_mm       numeric(6,2) not null default 10.00,
  notes              text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  created_by         uuid references auth.users (id) on delete restrict,

  constraint process_setting_epsilon_nonneg   check (balance_epsilon_kg >= 0),
  constraint process_setting_edge_trim_nonneg check (edge_trim_mm >= 0)
);

comment on table public.process_setting is
$doc$Per-process tuning for the balance engine. Editable from the M18 admin
screen with no deploy, exactly like tolerance_rule.

WHAT EPSILON IS FOR: scale least-count and decimal rounding. A floor scale
reading to 0.5 kg cannot produce a balance that closes to 0.000, and the
derived weights carry a few thousandths of rounding. Epsilon absorbs that and
nothing else.

WHAT EPSILON IS NOT FOR: slack on sloppy entry. It is not a tolerance for
"close enough", and widening it is not a fix for cards that will not balance.
If a process needs epsilon above roughly 2 kg, the problem is in the process --
an uncalibrated scale, a weighing step being skipped, material leaving between
stations -- and raising this number hides exactly the signal the system exists
to surface. SYSTEM_DESIGN §1: "If a job card doesn't balance, it cannot close."$doc$;

comment on column public.process_setting.balance_epsilon_kg is
  'Absolute kg tolerance for fn.assert_balance. Scale least-count and rounding only -- never slack for bad entry. DP-01 M03.';
comment on column public.process_setting.edge_trim_mm is
  'Unusable band at both coil edges, fed to calc.strips_per_coil. Pickling is 0 -- no width change happens there (DP-01 M11, Q-04).';

select util.attach_updated_at('public.process_setting');

alter table public.process_setting enable row level security;

-- All six processes, seeded at the DP-01 M03 default.
insert into public.process_setting (process_type, balance_epsilon_kg, edge_trim_mm, notes)
values
  ('receipt',   0.500, 10.00, 'Weighbridge least-count. No width operation at receipt.'),
  ('hr_cutter', 0.500, 10.00, 'Width reduction; side trim is the residual.'),
  -- SYSTEM_DESIGN §2: pickling changes weight only. No width change means no
  -- edge trim, so the allowance is zero rather than the default.
  ('pickling',  0.500,  0.00, 'No width change, so no edge trim (DP-01 M11, Q-04).'),
  ('rolling',   0.500, 10.00, 'Thickness change; crop and reject are weighed.'),
  ('slitting',  0.500, 10.00, 'Width to strips; side trim is the residual.'),
  ('pipe_mill', 0.500, 10.00, 'Counts pieces, never weighs a bundle.')
on conflict (process_type) do nothing;

-- ---------------------------------------------------------------------------
-- 2. job_card.loss_kg becomes nullable
-- ---------------------------------------------------------------------------
--
-- DEVIATION from 0007, flagged for sign-off: loss_kg was NOT NULL DEFAULT 0.
--
-- M03 requires fn.assert_balance to distinguish "loss was recorded as zero"
-- from "loss was never recorded", and to treat the second as an error on
-- pickling. NOT NULL DEFAULT 0 collapses both into 0, so the distinction could
-- not exist and the rule could not be tested.
--
-- The check constraint stays: a recorded loss is still never negative.
alter table public.job_card alter column loss_kg drop default;
alter table public.job_card alter column loss_kg drop not null;

comment on column public.job_card.loss_kg is
$doc$Unaccounted mass closing the balance: inputs = outputs + scrap + loss.

NULL means "not recorded", which is NOT the same as 0.000 meaning "recorded as
nothing unaccounted". fn.assert_balance treats NULL as zero for processes where
no loss is expected, and raises on pickling, where measuring the loss is the
entire point of the operation. SYSTEM_DESIGN §1.$doc$;

-- ---------------------------------------------------------------------------
-- 3. Derived scrap reason for the pipe mill
-- ---------------------------------------------------------------------------
--
-- 0008 seeded is_derived_only reasons for hr_cutter (HRC-TRIM), pickling
-- (PKL-SCALE) and slitting (SLT-TRIM), but not the pipe mill. fn.derive_outputs
-- computes mill scrap as the residual of piece count against input, so it needs
-- somewhere to write it that an operator can never select by hand.
--
-- rolling deliberately gets none: its output is input minus crop and reject,
-- both of which are weighed and entered manually, so nothing is left to derive.
insert into public.scrap_reason (plant_id, code, label_en, label_ur, process_type, is_derived_only)
select p.id, 'MIL-SCRAP', 'Mill scrap (derived)', 'مل ضیاع (خودکار)', 'pipe_mill', true
from public.plant p
on conflict (plant_id, code) do nothing;
