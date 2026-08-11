-- 0033_dashboard_views.sql  --  M17: what the owner sees
--
-- DP-01 M17: "Five-second read, one-handed: tonnage, yield, and only what needs
-- his eye. He never enters data — nothing here is editable."
--
-- ---------------------------------------------------------------------------
-- WHY THESE ARE VIEWS AND NOT CLIENT QUERIES
-- ---------------------------------------------------------------------------
--
-- The owner's numbers are the ones most likely to be quoted at somebody. "We
-- ran 89% yield last week" gets repeated to a supplier, to a bank, to a buyer.
-- If that figure were assembled in the browser from four queries, there would
-- be four places for it to drift from what the plant's own balances say, and no
-- single artefact anyone could check.
--
-- So the arithmetic lives here, next to the balances it reads, and the screen
-- renders what it is given. Same reasoning as calc.* in M02: one definition,
-- server-side, and the client may display it but never own it.
--
-- All three are SECURITY INVOKER (the default for views in PG15+ with
-- security_invoker set below), so RLS still scopes every row to the caller's
-- plant. An owner at plant A cannot read plant B's tonnage.

-- ===========================================================================
-- 1. Daily production, one row per business day
-- ===========================================================================
--
-- Built on shift_date, NOT on created_at. SYSTEM_DESIGN §4: "Job cards belong
-- to a shift, not a calendar date. Night shift crossing midnight must not split
-- across reporting days." A night shift that starts at 22:00 files against the
-- day it started, so a chart keyed on the timestamp would move roughly a third
-- of the night shift's tonnage into the following day and make both days wrong.
create or replace view public.v_dashboard_daily
with (security_invoker = true) as
select
  jc.plant_id,
  jc.shift_date,
  -- Only APPROVED cards count toward a number the owner will repeat. A pending
  -- card is a claim; an approved one is a fact the supervisor has stood behind.
  count(*) filter (where jc.status = 'approved')                    as cards_approved,
  coalesce(sum(ji.weight_kg) filter (where jc.status = 'approved'), 0)::numeric(14,3) as input_kg,
  coalesce(sum(jo.weight_kg) filter (where jc.status = 'approved'), 0)::numeric(14,3) as output_kg,
  -- Finished pipe specifically, which is what "we made 42 tonnes today" means.
  -- Every earlier stage's output is work in progress, and adding them together
  -- would count the same steel six times.
  coalesce(sum(jo.weight_kg) filter (
    where jc.status = 'approved' and jc.process_type = 'pipe_mill'
  ), 0)::numeric(14,3)                                              as pipe_kg
from public.job_card jc
left join lateral (
  select sum(x.weight_kg) as weight_kg from public.job_input x where x.job_card_id = jc.id
) ji on true
left join lateral (
  select sum(x.weight_kg) as weight_kg from public.job_output x where x.job_card_id = jc.id
) jo on true
group by jc.plant_id, jc.shift_date;

comment on view public.v_dashboard_daily is
$doc$One row per business day: approved cards, input, output, and finished pipe.

Keyed on shift_date rather than a timestamp, so a night shift crossing midnight
stays on the day it started (SYSTEM_DESIGN §4). Counts approved cards only — a
pending card is a claim, not a fact. pipe_kg is pipe_mill output alone, because
summing every stage would count the same steel six times.$doc$;

grant select on public.v_dashboard_daily to authenticated, service_role;

-- ===========================================================================
-- 2. The headline figures
-- ===========================================================================
--
-- Yield is OUTPUT OVER INPUT for the period, not an average of daily yields.
-- Averaging percentages weights a 200 kg day the same as a 40 tonne one, which
-- flatters a bad week whenever a quiet day happens to run clean.
create or replace view public.v_dashboard_summary
with (security_invoker = true) as
with days as (
  select * from public.v_dashboard_daily
),
today as (
  select
    plant_id,
    sum(pipe_kg)   as pipe_kg,
    sum(input_kg)  as input_kg,
    sum(output_kg) as output_kg
  from days
  where shift_date = (
    -- The PLANT's today, not the server's. A dashboard read at 01:00 in
    -- Faisalabad must not show the previous UTC day's tonnage.
    select (now() at time zone p.timezone)::date
    from public.plant p where p.id = days.plant_id
  )
  group by plant_id
),
week as (
  select
    plant_id,
    sum(input_kg)  as input_kg,
    sum(output_kg) as output_kg
  from days
  where shift_date >= (
    select (now() at time zone p.timezone)::date - 6
    from public.plant p where p.id = days.plant_id
  )
  group by plant_id
)
select
  p.id as plant_id,
  coalesce(t.pipe_kg, 0)::numeric(14,3) as pipe_kg_today,
  -- NULL, not zero, when there is no input to divide by. A yield of 0% and "we
  -- have not run anything yet" are different facts, and the screen renders the
  -- second as an em dash. This is the same rule the operator surfaces follow.
  case when coalesce(t.input_kg, 0) > 0
       then round((t.output_kg / t.input_kg) * 100, 1) end as yield_today_pct,
  case when coalesce(w.input_kg, 0) > 0
       then round((w.output_kg / w.input_kg) * 100, 1) end as yield_week_pct,
  (select count(*) from public.lot l
    where l.plant_id = p.id and l.status = 'available')     as lots_in_plant,
  (select count(*) from public.v_approval_queue q
    where q.plant_id = p.id)                                as pending_approvals
from public.plant p
left join today t on t.plant_id = p.id
left join week  w on w.plant_id = p.id;

comment on view public.v_dashboard_summary is
$doc$The owner's headline row: pipe made today, yield today, yield over seven
days, steel on the floor, and how many cards are waiting.

Yield is output over input for the PERIOD, never an average of daily yields --
averaging percentages weights a 200 kg day the same as a 40 tonne one. A yield
with no input is NULL rather than 0, because "nothing ran" and "everything was
lost" are different facts.$doc$;

grant select on public.v_dashboard_summary to authenticated, service_role;

-- ===========================================================================
-- 3. What needs his eye
-- ===========================================================================
--
-- The design's phrase, and the whole point of the screen: an owner should not
-- read a dashboard looking for problems, the dashboard should hand him the
-- problems. Everything else is deliberately absent.
create or replace view public.v_dashboard_attention
with (security_invoker = true) as
-- Cards a supervisor has not cleared. `escalated` is M14's OWN definition of
-- waiting too long -- reused rather than re-derived here, because two
-- thresholds for the same idea is how the supervisor's queue and the owner's
-- dashboard end up disagreeing about whether anything is wrong.
select
  q.plant_id,
  'approval_waiting'::text                          as kind,
  q.job_card_id                                     as ref_id,
  q.machine_code                                    as detail,
  round(extract(epoch from q.age) / 3600.0, 1)      as magnitude
from public.v_approval_queue q
where q.escalated

union all

-- A machine whose loss ran above its own worst tolerance band today. Reported
-- per machine rather than per card, because one bad coil is noise and a whole
-- shift of them is a machine that needs looking at.
select
  jc.plant_id,
  'machine_loss'::text,
  jc.machine_id,
  m.code,
  round(
    (sum(coalesce(sc.weight_kg, 0) + jc.loss_kg)
      / nullif(sum(ji.weight_kg), 0)) * 100, 1)
from public.job_card jc
join public.machine m on m.id = jc.machine_id
left join lateral (
  select sum(x.weight_kg) as weight_kg from public.job_input x where x.job_card_id = jc.id
) ji on true
left join lateral (
  select sum(x.weight_kg) as weight_kg from public.scrap_entry x where x.job_card_id = jc.id
) sc on true
where jc.status = 'approved'
  and jc.shift_date >= (
    select (now() at time zone p.timezone)::date - 6
    from public.plant p where p.id = jc.plant_id
  )
group by jc.plant_id, jc.machine_id, m.code
having sum(ji.weight_kg) > 0
   and (sum(coalesce(sc.weight_kg, 0) + jc.loss_kg) / sum(ji.weight_kg)) * 100 > 6.0;

comment on view public.v_dashboard_attention is
$doc$Only what needs the owner's eye: approvals waiting two hours or more, and any
machine whose seven-day loss is above 6%.

Reported per MACHINE rather than per card -- one bad coil is noise, a week of
them is a machine. An empty result means nothing needs him, which is a real
answer and renders differently from a failed query.$doc$;

grant select on public.v_dashboard_attention to authenticated, service_role;
