-- 0034_owner_read_access.sql  --  the owner can finally read his own plant
--
-- ---------------------------------------------------------------------------
-- THE GAP
-- ---------------------------------------------------------------------------
--
-- SYSTEM_DESIGN §6 gives the owner "read-only dashboards, no entry". M04's
-- policies implemented the second half and never the first: `authz.is_owner()`
-- exists and is referenced by nothing. Every SELECT policy on every table is
-- written for office, supervisor or operator, so an owner signing in reads zero
-- rows from everywhere.
--
-- It surfaced building M17. The dashboard rendered em dashes across the board
-- and the sidebar read "Stock 0" — and the second one is the dangerous half.
-- The dashboard was honest, because null renders as a dash; the sidebar counted
-- a successful query returning no rows and printed 0, which to an owner means
-- an empty yard rather than "you are not allowed to see this".
--
-- Adding policies rather than editing M04's file: 0016 is agent B's and the
-- boundary holds. A new migration is also the honest record — this was missing,
-- and here is when it stopped being missing.
--
-- ---------------------------------------------------------------------------
-- READ-ONLY MEANS READ-ONLY
-- ---------------------------------------------------------------------------
--
-- Nothing below grants INSERT, UPDATE or DELETE, and that is not an oversight to
-- be corrected later. The owner's authority in this system is that he cannot
-- touch the numbers: a plant where the owner can edit a weight has no audit
-- trail worth the name, because the one person nobody audits can rewrite
-- anything. §6 is explicit — "no entry" — and it is a control, not a limitation.
--
-- Every policy is scoped to authz.user_plant(), so a future second plant is
-- separated for the owner exactly as it is for everyone else.

-- The material and what happened to it.
create policy lot_select_owner on public.lot
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy job_card_select_owner on public.job_card
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy job_input_select_owner on public.job_input
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy job_output_select_owner on public.job_output
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy scrap_entry_select_owner on public.scrap_entry
  for select using (authz.is_owner() and plant_id = authz.user_plant());

-- The context those numbers are read against. A tonnage figure with no machine
-- or shift beside it is a number the owner cannot act on.
create policy machine_select_owner on public.machine
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy shift_select_owner on public.shift
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy worker_select_owner on public.worker
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy scrap_reason_select_owner on public.scrap_reason
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy pipe_sku_select_owner on public.pipe_sku
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy coil_receipt_select_owner on public.coil_receipt
  for select using (authz.is_owner() and plant_id = authz.user_plant());

create policy supplier_select_owner on public.supplier
  for select using (authz.is_owner() and plant_id = authz.user_plant());

-- His own plant row, so the dashboard can resolve the local date. Without it
-- every "today" figure falls back to the server's day.
create policy plant_select_owner on public.plant
  for select using (authz.is_owner() and id = authz.user_plant());

comment on policy lot_select_owner on public.lot is
$doc$SYSTEM_DESIGN §6: the owner gets read-only dashboards. SELECT only, scoped to
his own plant. There is deliberately no INSERT/UPDATE/DELETE counterpart -- an
owner who can edit a weight is an owner nobody can audit.$doc$;
