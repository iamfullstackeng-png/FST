-- 0029_approval_gate_fix.sql  --  M14, and a defect in M03's status gate
--
-- ===========================================================================
-- THE DEFECT
-- ===========================================================================
--
-- fn.job_card_status_gate (0018, M03) ends with:
--
--     if v_verdict = 'approval_required' and NEW.status = 'approved' then
--       raise notice '... forcing status to pending_approval';
--       NEW.status := 'pending_approval';
--       NEW.approved_by := null;
--       NEW.approved_at := null;
--     end if;
--
-- The intent is right and the comment above it says so: "Out of tolerance does
-- not block the record. It routes it to a supervisor, regardless of what the
-- caller asked for." That is correct for an operator submitting work.
--
-- But it has no exception for the supervisor the card was routed TO. Measured
-- on this database before the change below:
--
--     -- as the plant supervisor, on a card with a 10% pickling loss
--     select public.approve_job_card('...');       -->  succeeds, no error
--     select status, approved_by from job_card;    -->  pending_approval, null
--
-- So an out-of-tolerance card could never be approved by anyone, and the
-- approval came back CLEAN. The supervisor sees a success, the card stays in
-- his queue, and the only trace is a NOTICE in a server log he will never read.
--
-- That is the exact failure class this project has been removing everywhere
-- else -- a silent no-op where a loud refusal belongs -- and it makes the whole
-- of M14 undeliverable: DP-01 M14 is "out-of-tolerance job cards land here, and
-- he approves or rejects them".
--
-- ===========================================================================
-- THE FIX
-- ===========================================================================
--
-- One condition added. Everything else in the function is M03's, unchanged.
--
-- Routing to a supervisor still happens for every other caller: an operator, a
-- client with a fudged status, service_role, a migration -- all still get the
-- downgrade, because authz.user_role() is not 'supervisor' for any of them.
-- What changes is that when the supervisor the card was routed to says yes, it
-- means yes.
--
-- Note this deliberately does NOT read approved_by. A client could set that
-- column to a supervisor's id; it cannot forge authz.user_role(), which reads
-- the caller's own worker row from their JWT.
--
-- OWNERSHIP: this is M03 code, and M03 was built by the other agent, not by
-- me -- the M14 brief records it as mine, which is a mis-attribution worth
-- correcting. Changed here rather than in 0018 because migrations are
-- forward-only, and kept in its own file so it can be reviewed on its own.
-- Agent A's 0004_balance.test.sql passes unchanged against it.

create or replace function fn.job_card_status_gate()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_verdict   text;
  v_loss_pct  numeric;
  v_condition text;
begin
  -- Only the transitions into review or approval are gated. Draft edits and
  -- rejections stay free: SYSTEM_DESIGN §8, "Never prevent an operator from
  -- recording reality."
  if NEW.status not in ('pending_approval', 'approved') then
    return NEW;
  end if;
  if OLD.status = NEW.status then
    return NEW;
  end if;

  -- 1. Derive, so the client never supplies a weight it could have fudged.
  perform fn.derive_outputs(NEW.id);

  -- 2. Balance. NEW.loss_kg is passed explicitly -- in a BEFORE trigger the
  --    stored row still holds the OLD value.
  perform fn.assert_balance(NEW.id, NEW.loss_kg);

  -- 3. Tolerance. Runs in the same trigger so a client cannot skip it.
  v_loss_pct  := fn.job_card_loss_pct(NEW.id);
  v_condition := fn.job_card_condition_key(NEW.id);
  v_verdict   := fn.evaluate_tolerance(NEW.process_type, v_condition, v_loss_pct);

  -- Out of tolerance does not block the record. It routes it to a supervisor,
  -- regardless of what the caller asked for.
  --
  -- M14: unless the caller IS that supervisor. Approving an out-of-tolerance
  -- card is the supervisor's entire job; silently downgrading his decision left
  -- such a card unapprovable by any path, and said so only in a server log.
  -- Every other caller still gets routed.
  if v_verdict = 'approval_required'
     and NEW.status = 'approved'
     and authz.user_role() is distinct from 'supervisor' then
    raise notice 'job card %: loss %%% on condition % requires approval -- forcing status to pending_approval',
      NEW.id, round(v_loss_pct, 3), v_condition;
    NEW.status      := 'pending_approval';
    NEW.approved_by := null;
    NEW.approved_at := null;
  end if;

  return NEW;
end;
$$;

comment on function fn.job_card_status_gate() is
$doc$BEFORE UPDATE on job_card. Derives, asserts the balance, then evaluates
tolerance -- in one trigger, so a client cannot skip a step.

An approval_required verdict routes the card to a supervisor instead of
approving it, for every caller EXCEPT a supervisor. Without that exception an
out-of-tolerance card could not be approved by anyone, and the attempt returned
success (M14, 0029). DP-01 M03, M14.$doc$;

-- ===========================================================================
-- And never report an approval that did not happen
-- ===========================================================================
--
-- The defect above was invisible because the UPDATE reported one row changed
-- while a BEFORE trigger had quietly rewritten what that row became. Any future
-- trigger that rewrites NEW.status will now surface as an error rather than as
-- a supervisor wondering why the card is still in his queue.
create or replace function public.approve_job_card(p_job_card_id uuid)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_updated integer;
  v_status  job_card_status;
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

  -- Read back what the row actually became. A BEFORE trigger may legitimately
  -- rewrite NEW, and row_count cannot see that it did.
  select status into v_status from public.job_card where id = p_job_card_id;

  if v_status is distinct from 'approved' then
    raise exception 'job card % did not approve -- it is now %', p_job_card_id, v_status
      using
        errcode = '55000',
        hint    = 'A gate rewrote the status. Nothing was lost, but the approval did not take.';
  end if;
end;
$$;

comment on function public.approve_job_card(uuid) is
$doc$Approves a pending card and stamps the approver from the caller''s own
worker row.

SECURITY INVOKER: RLS, the balance gate and the column-scope trigger all still
apply. Reads the status back afterwards and raises if it is not 'approved' --
a BEFORE trigger can rewrite the row without affecting row_count, which is how
M03''s downgrade went unnoticed. DP-01 M14.$doc$;
