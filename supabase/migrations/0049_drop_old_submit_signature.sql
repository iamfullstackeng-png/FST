-- 0049_drop_old_submit_signature.sql  --  one submit_job_card, not two
--
-- 0047 added p_captured_at with a default so existing callers would keep
-- working. That is the right instinct for a SQL caller and the wrong one for
-- this client, because PostgREST does not resolve overloads the way Postgres
-- does.
--
-- Postgres picks the 7-argument function and fills the default. PostgREST looks
-- at the SET OF ARGUMENT NAMES in the request body and, finding two candidates
-- that both accept {client_uuid, process_type, machine_id, input_lot_id,
-- outputs}, refuses to choose:
--
--   PGRST203  Could not choose the best candidate function between:
--             public.submit_job_card(p_client_uuid, ... p_reason_code),
--             public.submit_job_card(p_client_uuid, ... p_captured_at)
--
-- So every operator save that did not send a capture time — which is every save
-- from a client built before this batch — started failing with a 300. Measured,
-- not predicted: a rolling card sent with five arguments returned exactly that.
--
-- The old signature is dropped rather than the new one renamed. Two functions
-- that do the same thing is the duplication 0032 was written to remove, and the
-- default on p_captured_at still does its job for SQL callers such as
-- submit_pickling_card, which passes six arguments and resolves cleanly once
-- there is only one candidate.

drop function if exists public.submit_job_card(uuid, public.process_type, uuid, uuid, jsonb, text);

comment on function public.submit_job_card(uuid, public.process_type, uuid, uuid, jsonb, text, timestamptz) is
$doc$Creates and submits one job card for ANY process. DP-01 M11, items 4-6.

THE ONLY SIGNATURE. An overload was dropped in 0049: PostgREST resolves by the
set of argument names, so two candidates sharing a prefix made every call that
omitted the newest argument fail with PGRST203 rather than falling back to a
default.

One transaction: card, input, output lots, output rows, status transition.

THREE STAGE RULES, each at the only point it can run:
  slitting    the strip plan is checked BEFORE fn.split_lot, so an impossible
              plan never mints child lots
  rolling     output thickness is carried and then asserted to be a reduction,
              AFTER the split created the lot to compare
  pipe_mill   production_output is written BEFORE the status change, because the
              status trigger runs fn.derive_outputs and that is what reads it

p_captured_at is the tablet's claim about when the operator pressed save. Never
replaces created_at -- a device clock is not an authority.

Idempotent on client_uuid. SECURITY INVOKER, so RLS and the balance gate apply.$doc$;
