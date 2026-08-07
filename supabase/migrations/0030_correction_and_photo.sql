-- 0030_correction_and_photo.sql  --  M10 prerequisites, from the M14 review
--
-- Three items routed to agent A. None touches the job card config shape.
--
--   1. fn.reopen_job_card validates role but not plant, and is SECURITY DEFINER
--   2. job_card has nowhere to put the scale photo
--   3. a rejected card's line weights cannot be corrected after shift handover

-- ===========================================================================
-- 1. fn.reopen_job_card -- close the plant hole at source
-- ===========================================================================
--
-- The function is SECURITY DEFINER, so it runs with the owner's rights and RLS
-- does not constrain it. It checked authz.user_role() but never compared the
-- caller's plant to the card's: a supervisor at plant B could reopen an
-- approved card at plant A, and the audit_log row would name them as the actor
-- with no indication anything was wrong.
--
-- Phase 1 has one plant, so this is not currently exploitable. It is fixed at
-- source rather than left to the M14 wrapper because a SECURITY DEFINER
-- function is exactly the thing that must not depend on its callers being
-- careful -- the next caller will be written by someone who assumes it is safe.
create or replace function fn.reopen_job_card(p_job_card_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_card  public.job_card%rowtype;
  v_role  user_role;
  v_actor uuid := util.current_actor_id();
begin
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'fn.reopen_job_card: a reason is required -- reopening an approved card without one leaves an unexplained gap in the audit trail'
      using errcode = '22023';
  end if;

  select * into v_card from public.job_card where id = p_job_card_id;
  if not found then
    raise exception 'fn.reopen_job_card: job card % not found', p_job_card_id
      using errcode = 'P0002';
  end if;

  if v_card.status <> 'approved' then
    raise exception 'fn.reopen_job_card: job card % is %, not approved -- there is nothing to reopen',
      p_job_card_id, v_card.status
      using errcode = '22023';
  end if;

  v_role := authz.user_role();
  if v_role is null or v_role not in ('supervisor', 'office', 'owner') then
    raise exception 'fn.reopen_job_card: role % may not reopen an approved job card -- supervisor or above only',
      coalesce(v_role::text, 'unauthenticated')
      using errcode = '42501';
  end if;
  if v_role = 'owner' then
    raise exception 'fn.reopen_job_card: owner is read-only by design (SYSTEM_DESIGN §6) and may not reopen job cards'
      using errcode = '42501';
  end if;

  -- ADDED: the plant check. SECURITY DEFINER means RLS will not do this.
  if authz.user_plant() is distinct from v_card.plant_id then
    raise exception 'fn.reopen_job_card: job card % belongs to another plant',
      p_job_card_id
      using errcode = '42501';
  end if;

  insert into public.audit_log
    (table_name, record_id, field_name, old_value, new_value,
     operation, actor_id, device_id, plant_id)
  values
    ('job_card', p_job_card_id, 'reopen_reason', v_card.status::text, p_reason,
     'UPDATE', v_actor, util.current_device_id(), v_card.plant_id);

  perform set_config('fn.reopen_job_card_id', p_job_card_id::text, true);

  update public.job_card
  set status         = 'pending_approval',
      approved_by    = null,
      approved_at    = null,
      rejection_note = null
  where id = p_job_card_id;

  perform set_config('fn.reopen_job_card_id', '', true);
end;
$$;

comment on function fn.reopen_job_card(uuid, text) is
$doc$The ONLY documented route from approved back to editable. DP-01 M03, M14.

Writes the reason to audit_log first, then returns the card to
pending_approval and clears the approval. Requires supervisor or office AT THE
CARD'S OWN PLANT -- owner is read-only by design (SYSTEM_DESIGN §6).

SECURITY DEFINER, so RLS does not constrain it and every check has to be
explicit. The plant check was missing until 0030: role was validated and plant
was not, which would have let a supervisor at one plant reopen another plant's
approved card with their own name on the audit row.$doc$;

-- ===========================================================================
-- 2. Scale photo on the job card
-- ===========================================================================
--
-- photo_path existed on scrap_entry and coil_receipt but not on job_card, so
-- the operator screen had nowhere to put the weighbridge photo for the card
-- itself. DP-01 M07 photographs the scale at receipt for the same reason: a
-- weight nobody can check is a weight nobody can dispute.
alter table public.job_card add column if not exists photo_path text;

comment on column public.job_card.photo_path is
  'Storage path for the scale photo taken with this card. The evidence behind a weight an operator typed. DP-01 M10.';

-- ===========================================================================
-- 3. Correcting a rejected card
-- ===========================================================================
--
-- THE GAP. Operators had SELECT and INSERT on job_input, job_output and
-- scrap_entry, and no UPDATE at all. INSERT is pinned to the currently open
-- shift. So a card rejected at shift handover could not have its line weights
-- corrected the next morning -- the operator could read the rejection note and
-- do nothing about it.
--
-- Handover is exactly when supervisors review a shift's work, so a card
-- rejected at handover is the COMMON case, not the edge case. M14 widened the
-- job_card policy to reach a rejected card; without this, the card was
-- reachable and its numbers still were not.
--
-- SCOPE, deliberately narrow:
--
--   * only while the parent card is REJECTED. Not draft (the open-shift INSERT
--     path covers that), never pending_approval (a card under review must not
--     move under the reviewer), never approved (frozen by
--     trg_frozen_when_approved since M03).
--   * only at the operator's own machine, via B's
--     authz.job_card_at_user_machine -- which reads lot.current_machine_id, not
--     free text.
--   * the shift restriction is deliberately NOT applied. Requiring the original
--     shift to still be open is precisely the constraint that made this
--     impossible, and a correction happens by definition after the fact.
--
-- AUDIT: every one of these tables already carries trg_audit from M04, so each
-- corrected weight writes an audit_log row with its old and new value, the
-- actor and the device. Nothing extra is needed here -- but the guarantee is
-- the reason this widening is safe, so it is stated rather than assumed, and
-- the test asserts it.

create or replace function authz.job_card_is_rejected_at_user_machine(p_job_card_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.job_card jc
    where jc.id = p_job_card_id
      and jc.status = 'rejected'
      and jc.plant_id = authz.user_plant()
      and authz.job_card_at_user_machine(jc.id)
  );
$$;

comment on function authz.job_card_is_rejected_at_user_machine(uuid) is
  'True when a card is REJECTED and at the caller''s own machine. The correction window: rejected only, own machine, any shift. DP-01 M10/M14.';

grant execute on function authz.job_card_is_rejected_at_user_machine(uuid) to authenticated, service_role;

do $$
declare
  t text;
begin
  foreach t in array array['job_input', 'job_output', 'scrap_entry']
  loop
    execute format('drop policy if exists %I on public.%I', t || '_correct_rejected_operator', t);
    -- USING decides which rows may be touched; WITH CHECK decides what they may
    -- become. Both are required: without WITH CHECK an operator could re-point a
    -- corrected row at a different job card by editing job_card_id.
    execute format($p$
      create policy %I on public.%I
        for update to authenticated
        using (
          authz.is_operator()
          and authz.job_card_is_rejected_at_user_machine(job_card_id)
        )
        with check (
          authz.is_operator()
          and authz.job_card_is_rejected_at_user_machine(job_card_id)
        )
    $p$, t || '_correct_rejected_operator', t);

    -- A correction is sometimes an addition: a scrap row that was never
    -- recorded is why the card was rejected. Same window, same scope.
    execute format('drop policy if exists %I on public.%I', t || '_add_to_rejected_operator', t);
    execute format($p$
      create policy %I on public.%I
        for insert to authenticated
        with check (
          authz.is_operator()
          and authz.job_card_is_rejected_at_user_machine(job_card_id)
        )
    $p$, t || '_add_to_rejected_operator', t);
  end loop;
end $$;

-- DELETE is deliberately NOT granted. SYSTEM_DESIGN §4: "No hard deletes
-- anywhere." A scrap row entered in error is corrected to its true weight and
-- the audit trail keeps both figures; deleting it would erase the fact that
-- something was recorded and then removed, which is the one thing a
-- reconciliation report needs to be able to see.
