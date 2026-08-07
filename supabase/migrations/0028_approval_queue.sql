-- 0028_approval_queue.sql  --  M14, the supervisor's surface
--
-- DP-01 M14. EP-01 RK-11 is the framing that matters: today the supervisor
-- types the numbers himself; after this he reviews instead. If the screen reads
-- as "operators do my job now" he resists it. So everything here is built to
-- answer review questions -- what deviated, how long has it been waiting, has
-- this happened before at this machine -- and not to re-present data entry.
--
-- Every view is security_invoker. A default view would be SECURITY DEFINER,
-- owned by postgres, and would hand a supervisor in one plant the whole
-- company's approval queue with nothing failing visibly. See the comment on
-- schema authz (0020).

-- ===========================================================================
-- 1. What the engine computes vs what a human typed
-- ===========================================================================
--
-- DP-01 M14: "What was ENTERED vs what was DERIVED, visually distinct. He is
-- approving a human's number, not the system's arithmetic."
--
-- That distinction is real and it is process-dependent, so it belongs in the
-- database next to the engine that makes it -- not in a constant in a React
-- component, where it would drift from fn.derive_outputs silently and mislabel
-- exactly the number the supervisor is being asked to trust.
--
-- COUPLED TO fn.derive_outputs (M03). If a process changes which figures it
-- computes, this changes with it. supabase/tests/0011 asserts the pairing for
-- every process rather than trusting the comment.
create or replace function public.job_card_derived_figures(p_process process_type)
returns text[]
language sql
immutable
as $$
  select case p_process
    -- Nothing is transformed at receipt; the coil's length is back-computed
    -- from the weighbridge reading.
    when 'receipt'   then array['lot.length_m']
    -- Output weight is the width ratio of the input lot; side trim is whatever
    -- is left over. Both come out of calc.width_split.
    when 'hr_cutter' then array['job_output.weight_kg', 'scrap_entry.weight_kg (side trim)']
    when 'slitting'  then array['job_output.weight_kg', 'scrap_entry.weight_kg (side trim)']
    -- Pickling WEIGHS its output. Only the scale loss is a residual, which is
    -- why a pickling card is the one a supervisor should read most closely.
    when 'pickling'  then array['scrap_entry.weight_kg (scale loss)']
    -- Crop and reject are weighed by hand, so the output is simply what is left.
    when 'rolling'   then array['job_output.weight_kg']
    -- The mill counts pieces and never weighs a bundle (DP-01 M11).
    when 'pipe_mill' then array['production_output.weight_kg', 'job_output.weight_kg',
                                'scrap_entry.weight_kg (mill scrap)']
  end
$$;

comment on function public.job_card_derived_figures(process_type) is
$doc$Names the figures fn.derive_outputs COMPUTES for a process. Everything else
on the card was typed by a person.

The approval screen marks the two differently: a supervisor is approving a
human's number, not the system''s arithmetic, and blurring the two turns review
into rubber-stamping. DP-01 M14.

Coupled to fn.derive_outputs (M03) by hand. 0011_approval_queue.test.sql asserts
the pairing per process.$doc$;

-- ===========================================================================
-- 2. One card, reviewed
-- ===========================================================================
--
-- Every non-draft card with the figures a review needs. v_approval_queue is a
-- filter over this, so the queue and the detail screen cannot disagree about
-- what a card's deviation is.
--
-- COST. The tolerance verdict is a function call per row, and so is the loss
-- percentage. That is fine for a plant's pending queue and for the recent
-- history the detail screen shows; it is NOT a reporting view to scan a year
-- with. M16 gets materialised figures.
create or replace view public.v_job_card_review
with (security_invoker = true)
as
with base as (
  select
    jc.id, jc.plant_id, jc.process_type, jc.machine_id, jc.shift_id,
    jc.worker_id, jc.shift_date, jc.started_at, jc.ended_at, jc.status,
    jc.loss_kg, jc.approved_by, jc.approved_at, jc.rejection_note,
    jc.created_at, jc.updated_at,
    coalesce((select sum(ji.weight_kg) from public.job_input  ji where ji.job_card_id = jc.id), 0) as input_kg,
    coalesce((select sum(jo.weight_kg) from public.job_output jo where jo.job_card_id = jc.id), 0) as output_kg,
    coalesce((select sum(se.weight_kg) from public.scrap_entry se where se.job_card_id = jc.id), 0) as scrap_kg,
    fn.job_card_loss_pct(jc.id)      as loss_pct,
    fn.job_card_condition_key(jc.id) as condition_key
  from public.job_card jc
  where jc.status <> 'draft'
),
banded as (
  select
    b.*,
    -- Asked separately so the verdict below is only computed where bands exist.
    -- fn.evaluate_tolerance RAISES A WARNING when a process has none (M03,
    -- deliberately: a missing rule must be visible rather than quietly waving
    -- material through). Calling it per row for the five processes that have no
    -- bands seeded yet would fill the log with that warning on every refresh of
    -- a wall tablet, and drown the one case it exists to surface.
    exists (
      select 1 from public.tolerance_rule tr
      where tr.is_active
        and tr.process_type = b.process_type
        and (tr.condition_key = b.condition_key or tr.condition_key = '*')
    ) as has_bands
  from base b
)
select
  b.id as job_card_id,
  b.plant_id, b.process_type, b.machine_id, b.shift_id, b.worker_id,
  b.shift_date, b.started_at, b.ended_at, b.status,
  b.input_kg, b.output_kg, b.scrap_kg, b.loss_kg, b.loss_pct,
  b.condition_key, b.has_bands,
  b.approved_by, b.approved_at, b.rejection_note, b.created_at, b.updated_at,

  -- NULL means "no bands configured for this process", which is not the same
  -- as 'ok' and must not be shown as a pass.
  case when b.has_bands
       then fn.evaluate_tolerance(b.process_type, b.condition_key, b.loss_pct)
  end as tolerance_verdict,

  -- Sort key for the queue. tolerance_action is declared in severity order, so
  -- this mirrors it: approval_required above reason_required above everything.
  case
    when not b.has_bands then 0
    when fn.evaluate_tolerance(b.process_type, b.condition_key, b.loss_pct) = 'approval_required' then 2
    when fn.evaluate_tolerance(b.process_type, b.condition_key, b.loss_pct) = 'reason_required'   then 1
    else 0
  end as severity,

  -- WHEN it was submitted, not when the row last changed. updated_at moves on
  -- every edit, so a card touched after submission would look newer than it is
  -- and drop down a queue sorted by age. The audit log knows the moment the
  -- status actually became pending_approval (M04), which is the real answer.
  -- operation = 'UPDATE' specifically: the event is the status CHANGING to
  -- pending_approval. A card that was inserted already pending (offline sync
  -- replaying one, M15) also writes a 'status'/'pending_approval' audit row,
  -- with operation 'INSERT' -- counting that would be reading the row's birth
  -- as a submission. Those fall through to updated_at, which for an insert is
  -- the same moment anyway.
  --
  -- max(), not min(): a card rejected and resubmitted has been waiting since it
  -- came back, not since it was first sent.
  coalesce(
    (select max(a.changed_at) from public.audit_log a
      where a.table_name = 'job_card' and a.record_id = b.id
        and a.field_name = 'status' and a.new_value = 'pending_approval'
        and a.operation = 'UPDATE'),
    b.updated_at
  ) as submitted_at,

  public.job_card_derived_figures(b.process_type) as derived_figures,

  m.code as machine_code, m.name_en as machine_name_en, m.name_ur as machine_name_ur,
  s.code as shift_code, s.name_en as shift_name_en, s.name_ur as shift_name_ur,
  s.start_time as shift_start_time, s.end_time as shift_end_time,
  -- 22:00 -> 06:00 is eight hours, not minus sixteen.
  case when s.crosses_midnight
       then (s.end_time - s.start_time) + interval '24 hours'
       else (s.end_time - s.start_time)
  end as shift_length,
  w.code as worker_code, w.full_name as worker_name,
  aw.full_name as approved_by_name
from banded b
join public.machine m on m.id = b.machine_id
join public.shift   s on s.id = b.shift_id
join public.worker  w on w.id = b.worker_id
left join public.worker aw on aw.id = b.approved_by;

comment on view public.v_job_card_review is
$doc$Every non-draft job card with the figures a supervisor needs to review it:
what went in, what came out, what was scrapped, the loss percentage and the
tolerance verdict behind it.

security_invoker, so a supervisor sees their own plant and nothing else --
without it this view would be the single place that leaks every plant.

tolerance_verdict is NULL where no bands are configured. That is NOT 'ok' and
must never render as a pass. DP-01 M14.$doc$;

grant select on public.v_job_card_review to authenticated, service_role;

-- ===========================================================================
-- 3. The queue
-- ===========================================================================
--
-- DP-01 M14: sorted by severity first, then age. Age is prominent, and a card
-- pending longer than one shift is escalated -- by then the steel has moved on
-- and the person who can explain the number has gone home.
create or replace view public.v_approval_queue
with (security_invoker = true)
as
select
  r.*,
  now() - r.submitted_at as age,
  -- Measured against THIS card's shift, not a hardcoded eight hours. A plant
  -- that runs twelve-hour shifts should not have everything escalated by lunch.
  (now() - r.submitted_at) > r.shift_length as escalated
from public.v_job_card_review r
where r.status = 'pending_approval';

comment on view public.v_approval_queue is
$doc$Cards waiting on a supervisor. Order by severity desc, submitted_at asc.

`escalated` is age past the length of the card''s own shift. DP-01 M14: "A card
pending longer than one shift is escalated visually -- the steel has already
moved on by then."$doc$;

grant select on public.v_approval_queue to authenticated, service_role;

-- ===========================================================================
-- 4. Shift summary -- what he reads at handover
-- ===========================================================================

create or replace view public.v_shift_summary
with (security_invoker = true)
as
select
  jc.plant_id,
  jc.shift_date,
  jc.shift_id,
  s.code    as shift_code,
  s.name_en as shift_name_en,
  s.name_ur as shift_name_ur,
  count(*)                                                as cards_total,
  count(*) filter (where jc.status = 'pending_approval')  as cards_pending,
  count(*) filter (where jc.status = 'approved')          as cards_approved,
  count(*) filter (where jc.status = 'rejected')          as cards_rejected,
  count(*) filter (where jc.status = 'draft')             as cards_draft,
  coalesce(sum((select sum(ji.weight_kg) from public.job_input  ji where ji.job_card_id = jc.id)), 0) as input_kg,
  coalesce(sum((select sum(jo.weight_kg) from public.job_output jo where jo.job_card_id = jc.id)), 0) as output_kg,
  coalesce(sum((select sum(se.weight_kg) from public.scrap_entry se where se.job_card_id = jc.id)), 0) as scrap_kg,
  coalesce(sum(jc.loss_kg), 0) as loss_kg
from public.job_card jc
join public.shift s on s.id = jc.shift_id
group by jc.plant_id, jc.shift_date, jc.shift_id, s.code, s.name_en, s.name_ur;

comment on view public.v_shift_summary is
  'Per shift: cards by status, tonnage in and out, scrap and loss. What a supervisor reviews at handover. DP-01 M14.';

grant select on public.v_shift_summary to authenticated, service_role;

-- Scrap is never one lumped number -- DP-01 M12, "a row per category, because
-- each has a different cause and a different person accountable". The handover
-- view keeps them apart for the same reason.
create or replace view public.v_shift_scrap_by_reason
with (security_invoker = true)
as
select
  jc.plant_id,
  jc.shift_date,
  jc.shift_id,
  sr.id       as scrap_reason_id,
  sr.code     as reason_code,
  sr.label_en as reason_label_en,
  sr.label_ur as reason_label_ur,
  se.is_derived,
  sum(se.weight_kg) as weight_kg
from public.scrap_entry se
join public.job_card    jc on jc.id = se.job_card_id
join public.scrap_reason sr on sr.id = se.scrap_reason_id
group by jc.plant_id, jc.shift_date, jc.shift_id,
         sr.id, sr.code, sr.label_en, sr.label_ur, se.is_derived;

comment on view public.v_shift_scrap_by_reason is
  'Shift scrap split by category, and by whether the engine derived it or an operator typed it. DP-01 M12, M14.';

grant select on public.v_shift_scrap_by_reason to authenticated, service_role;

-- ===========================================================================
-- 5. The two verbs
-- ===========================================================================
--
-- SECURITY INVOKER, all of them. The UPDATE goes through the caller's own
-- policies from 0016, so:
--
--   * a supervisor in another plant matches no row and is told nothing exists;
--   * fn.job_card_status_gate still runs the balance assertion in a BEFORE
--     trigger, so an unbalanced card cannot be approved down this path either;
--   * trg_job_card_supervisor_scope still refuses any column outside
--     status / approved_by / approved_at / rejection_note.
--
-- Nothing here weakens any of that. These exist so the client does not have to
-- know its own worker id to stamp an approval, and so "approve" is one call
-- rather than three columns a UI could get wrong.

create or replace function public.approve_job_card(p_job_card_id uuid)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
begin
  update public.job_card
  set status      = 'approved',
      approved_by = authz.user_worker_id(),
      approved_at = now()
  where id = p_job_card_id
    and status = 'pending_approval';

  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    -- One message for "not yours", "another plant" and "not pending". A
    -- supervisor probing ids must not be able to tell a card they may not see
    -- from one that does not exist.
    raise exception 'job card % is not waiting for your approval', p_job_card_id
      using
        errcode = '42501',
        hint    = 'It may already be approved or rejected, or it may belong to another plant.';
  end if;
end;
$$;

comment on function public.approve_job_card(uuid) is
$doc$Approves a pending card and stamps the approver from the caller''s own
worker row.

SECURITY INVOKER: RLS, the balance gate and the column-scope trigger all still
apply. Approval of an unbalanced card fails here exactly as it fails through a
direct UPDATE -- 0011_approval_queue.test.sql proves it by API call, not through
the UI. DP-01 M14.$doc$;

create or replace function public.reject_job_card(p_job_card_id uuid, p_note text)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
begin
  -- DP-01 M14: "Rejection returns to the operator with a reason, in Urdu." The
  -- note is the entire value of a rejection: without it the operator knows only
  -- that someone was unhappy.
  if p_note is null or length(btrim(p_note)) = 0 then
    raise exception 'a rejection needs a reason the operator can act on'
      using errcode = '22023';
  end if;

  update public.job_card
  set status         = 'rejected',
      rejection_note = btrim(p_note)
  where id = p_job_card_id
    and status = 'pending_approval';

  get diagnostics v_updated = row_count;

  if v_updated = 0 then
    raise exception 'job card % is not waiting for your approval', p_job_card_id
      using errcode = '42501';
  end if;
end;
$$;

comment on function public.reject_job_card(uuid, text) is
  'Rejects a pending card with a note for the operator. SECURITY INVOKER, so plant scope and the column-scope trigger both still apply. DP-01 M14.';

-- ---------------------------------------------------------------------------
-- Reopening an approved card
-- ---------------------------------------------------------------------------
--
-- DP-01 M14: "Surface it as a distinct, deliberate action -- never as an edit
-- button."
--
-- FINDING, and the reason this wrapper exists rather than a direct call.
-- fn.reopen_job_card (M03) is SECURITY DEFINER and checks the caller's ROLE --
-- supervisor or office, never owner -- but it does not check the caller's
-- PLANT. Running as the definer it bypasses RLS, so a supervisor in plant A can
-- reopen an approved card in plant B and write an audit row against it.
--
-- This wrapper is SECURITY INVOKER and confirms the caller can already see the
-- card under their own policies before delegating. Reported for M03 to close at
-- source as well; a gate in one caller is not the same as a gate in the
-- function.
create or replace function public.reopen_job_card(p_job_card_id uuid, p_reason text)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.job_card jc where jc.id = p_job_card_id) then
    raise exception 'job card % is not yours to reopen', p_job_card_id
      using errcode = '42501';
  end if;

  perform fn.reopen_job_card(p_job_card_id, p_reason);
end;
$$;

comment on function public.reopen_job_card(uuid, text) is
$doc$Reopens an approved card, writing the reason to audit_log and returning the
card to pending_approval.

Wraps fn.reopen_job_card (M03) and adds the plant check that function is missing
-- it is SECURITY DEFINER and validates role but not plant, so called directly it
would let a supervisor reopen another plant''s card. DP-01 M14.$doc$;

revoke all on function public.approve_job_card(uuid)        from public;
revoke all on function public.reject_job_card(uuid, text)   from public;
revoke all on function public.reopen_job_card(uuid, text)   from public;
grant execute on function public.approve_job_card(uuid)      to authenticated, service_role;
grant execute on function public.reject_job_card(uuid, text) to authenticated, service_role;
grant execute on function public.reopen_job_card(uuid, text) to authenticated, service_role;

-- ===========================================================================
-- 6. A rejected card has to be fixable
-- ===========================================================================
--
-- DP-01 M14: "A rejected card must be re-enterable by the operator without
-- losing what was already captured."
--
-- M04's operator UPDATE policy allowed status = 'draft' only, which made
-- rejection a dead end: the card came back with a note the operator could read
-- and could not act on. Rejection is the one transition whose entire purpose is
-- to return work to the person who can correct it.
--
-- Nothing is cleared. The weights, the scrap rows and the note all stay; the
-- operator edits what was wrong and resubmits. Approval remains out of reach --
-- 'approved' is absent from the WITH CHECK, as it was before.
drop policy if exists job_card_update_operator on public.job_card;
create policy job_card_update_operator on public.job_card
  for update to authenticated
  using (
    authz.is_operator()
    and machine_id = authz.user_machine()
    and worker_id  = authz.user_worker_id()
    and status in ('draft', 'rejected')
  )
  with check (
    authz.is_operator()
    and plant_id   = authz.user_plant()
    and machine_id = authz.user_machine()
    and worker_id  = authz.user_worker_id()
    -- 'rejected' is in the USING clause but NOT here, and the asymmetry is the
    -- point: an operator may REACH a rejected card, and the statement that
    -- edits it must also send it back for review. It cannot be left sitting in
    -- 'rejected' with corrected numbers and a stale note beside them.
    --
    -- Allowing 'rejected' here would also let an operator move their own DRAFT
    -- card to rejected and write the note themselves -- forging a verdict.
    -- WITH CHECK cannot see the old status, so it cannot tell that apart.
    and status in ('draft', 'pending_approval')
    and approved_by is null
    and approved_at is null
  );

comment on policy job_card_update_operator on public.job_card is
$doc$An operator edits their own card while it is draft, or after it has been
rejected back to them.

M04 also pinned shift_id to the OPEN shift on update. That is dropped here, and
the trade is deliberate: a card rejected at handover is almost always corrected
in the next shift, so the pin made rejection a dead end -- the operator got a
note they could read and could not act on. INSERT is still pinned to the open
shift, which is where fabrication risk actually lives; machine and worker stay
pinned on both.

What an operator still cannot do is approve: 'approved' is absent from the WITH
CHECK, and approved_by/approved_at must stay null. DP-01 M14.$doc$;
