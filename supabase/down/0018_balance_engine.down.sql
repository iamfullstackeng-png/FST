-- Down: 0018_balance_engine.sql
--
-- Removing this migration removes the mass-balance guarantee. Every module
-- above M03 assumes it holds, so this should only ever run on a database that
-- is being torn down, never on one that is being repaired.

drop trigger if exists trg_job_card_status    on public.job_card;
drop trigger if exists trg_job_card_immutable on public.job_card;

do $$
declare t text;
begin
  foreach t in array array['job_input','job_output','scrap_entry','quality_check','production_output']
  loop
    execute format('drop trigger if exists trg_frozen_when_approved on public.%I', t);
  end loop;
end $$;

drop function if exists fn.job_card_status_gate();
drop function if exists fn.guard_child_of_approved();
drop function if exists fn.guard_job_card_immutable();
drop function if exists fn.reopen_job_card(uuid, text);
drop function if exists fn.job_card_condition_key(uuid);
drop function if exists fn.job_card_loss_pct(uuid);
drop function if exists fn.assert_balance(uuid, numeric);
drop function if exists fn.derive_outputs(uuid);
drop function if exists fn.upsert_derived_scrap(uuid, process_type, uuid, numeric);
drop function if exists fn.derived_scrap_reason(process_type, uuid);
drop function if exists fn.evaluate_tolerance(process_type, text, numeric);

drop schema if exists fn;

-- The DML grants are deliberately NOT revoked. They fix a gap that predates
-- this migration -- Supabase's default privileges never gave authenticated or
-- service_role any DML on these tables -- and revoking them would leave the
-- application unable to read its own data.
