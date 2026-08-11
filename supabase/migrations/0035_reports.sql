-- 0035_reports.sql  --  M16: exactly four reports
--
-- DP-01 M16 says "exactly four", and the number is the point. A reporting
-- module that grows a fifth report grows a fifteenth, and then nobody can say
-- which figure the plant actually runs on. These four answer the four questions
-- the business has:
--
--   1. yield_by_machine   which machine is losing steel, and on whose shift
--   2. loss_by_reason     WHY it is being lost, in the operators' own words
--   3. stock_on_hand      what we are holding, and where
--   4. material_movement  what happened to a given day's input
--
-- Same rule as M17: the arithmetic lives here, next to the balances it reads,
-- and the screen renders what it is given. A figure assembled in the browser has
-- no single artefact anyone can check.
--
-- All SECURITY INVOKER, so RLS scopes every row to the caller's plant.

-- ===========================================================================
-- 1. Yield by machine and shift
-- ===========================================================================
create or replace view public.v_report_yield as
select
  jc.plant_id,
  jc.shift_date,
  jc.machine_id,
  m.code                                        as machine_code,
  jc.process_type,
  s.code                                        as shift_code,
  count(*)                                      as cards,
  coalesce(sum(ji.kg), 0)::numeric(14,3)        as input_kg,
  coalesce(sum(jo.kg), 0)::numeric(14,3)        as output_kg,
  coalesce(sum(sc.kg), 0)::numeric(14,3)        as scrap_kg,
  coalesce(sum(jc.loss_kg), 0)::numeric(14,3)   as loss_kg,
  -- NULL rather than 0 when there is no input: a machine that ran nothing has
  -- no yield, and printing 0% next to it reads as a catastrophe.
  case when coalesce(sum(ji.kg), 0) > 0
       then round((sum(jo.kg) / sum(ji.kg)) * 100, 2) end as yield_pct
from public.job_card jc
join public.machine m on m.id = jc.machine_id
join public.shift s   on s.id = jc.shift_id
left join lateral (select sum(x.weight_kg) kg from public.job_input  x where x.job_card_id = jc.id) ji on true
left join lateral (select sum(x.weight_kg) kg from public.job_output x where x.job_card_id = jc.id) jo on true
left join lateral (select sum(x.weight_kg) kg from public.scrap_entry x where x.job_card_id = jc.id) sc on true
-- Approved only. A pending card is a claim; a report is quoted at people.
where jc.status = 'approved'
group by jc.plant_id, jc.shift_date, jc.machine_id, m.code, jc.process_type, s.code;

comment on view public.v_report_yield is
$doc$Report 1 — yield by machine and shift. Approved cards only. Yield is NULL,
never 0, for a machine that ran no input.$doc$;

-- ===========================================================================
-- 2. Loss by reason code
-- ===========================================================================
--
-- The taxonomy the operators themselves filled in, which is what makes this the
-- most valuable of the four: "we lost 2.1 tonnes" is a number, "we lost 2.1
-- tonnes to weld rejects on the night shift" is an instruction.
create or replace view public.v_report_loss_by_reason as
select
  se.plant_id,
  jc.shift_date,
  jc.process_type,
  sr.code                                   as reason_code,
  sr.label_en,
  sr.label_ur,
  -- Derived entries are the engine's residual; operator-selected ones are a
  -- human judgement. Reported apart, because merging them hides which of the
  -- two the plant is actually accumulating.
  se.is_derived,
  count(*)                                  as entries,
  sum(se.weight_kg)::numeric(14,3)          as weight_kg
from public.scrap_entry se
join public.job_card jc    on jc.id = se.job_card_id
join public.scrap_reason sr on sr.id = se.scrap_reason_id
where jc.status = 'approved'
  and se.weight_kg > 0
group by se.plant_id, jc.shift_date, jc.process_type,
         sr.code, sr.label_en, sr.label_ur, se.is_derived;

comment on view public.v_report_loss_by_reason is
$doc$Report 2 — loss by reason code, in the operators' own taxonomy. Derived
residuals and operator-chosen reasons are reported separately: merging them
hides which of the two the plant is accumulating.$doc$;

-- ===========================================================================
-- 3. Stock on hand
-- ===========================================================================
create or replace view public.v_report_stock as
select
  l.plant_id,
  l.lot_type,
  coalesce(m.code, 'yard')      as location,
  coalesce(m.process_type::text, 'yard') as stage,
  count(*)                      as lots,
  sum(l.weight_kg)::numeric(14,3) as weight_kg,
  sum(coalesce(l.piece_count, 0)) as pieces
from public.lot l
left join public.machine m on m.id = l.current_machine_id
where l.status = 'available'
group by l.plant_id, l.lot_type, m.code, m.process_type;

comment on view public.v_report_stock is
$doc$Report 3 — what is on hand and where. Available lots only; a consumed lot
is history, not stock.$doc$;

-- ===========================================================================
-- 4. Material movement for a day
-- ===========================================================================
--
-- What came in, what left as product, what left as scrap, what was lost. This
-- is SYSTEM_DESIGN §1 printed for a day rather than for a card, and it is the
-- report an accountant asks for.
create or replace view public.v_report_movement as
select
  jc.plant_id,
  jc.shift_date,
  coalesce(sum(ji.kg) filter (where jc.process_type = 'hr_cutter'), 0)::numeric(14,3) as entered_process_kg,
  coalesce(sum(jo.kg) filter (where jc.process_type = 'pipe_mill'), 0)::numeric(14,3) as finished_kg,
  coalesce(sum(sc.kg), 0)::numeric(14,3)      as scrap_kg,
  coalesce(sum(jc.loss_kg), 0)::numeric(14,3) as loss_kg,
  count(*)                                     as cards
from public.job_card jc
left join lateral (select sum(x.weight_kg) kg from public.job_input  x where x.job_card_id = jc.id) ji on true
left join lateral (select sum(x.weight_kg) kg from public.job_output x where x.job_card_id = jc.id) jo on true
left join lateral (select sum(x.weight_kg) kg from public.scrap_entry x where x.job_card_id = jc.id) sc on true
where jc.status = 'approved'
group by jc.plant_id, jc.shift_date;

comment on view public.v_report_movement is
$doc$Report 4 — material movement for a business day: what entered the line, what
left as finished pipe, what left as scrap, what was lost. SYSTEM_DESIGN §1 for a
day rather than for a card.$doc$;

grant select on
  public.v_report_yield,
  public.v_report_loss_by_reason,
  public.v_report_stock,
  public.v_report_movement
to authenticated, service_role;
