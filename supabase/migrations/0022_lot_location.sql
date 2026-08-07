-- 0022_lot_location.sql  --  M08 Part B, the M04 contract
--
-- M04 shipped operator lot visibility as `lot.location = <machine code>` and
-- flagged it for M08 to either honour or replace. Replacing it.
--
-- THE PROBLEM WITH THE M04 CONVENTION. machine.code is master data, and 0016
-- gives office UPDATE on machine. Rename PKL-01 to PKL-1A -- a legitimate,
-- one-field edit on a master-data screen -- and every lot whose location text
-- still reads PKL-01 stops matching. The operator standing at that machine
-- loses sight of the steel in front of them. No error, no log line, no failed
-- constraint: an authorization predicate resolved through editable free text
-- has no way to notice that the text moved.
--
-- A foreign key cannot fail that way, so this migration adds one. The M04
-- policy is rewritten to match, because the two must agree -- that was the
-- condition attached to changing the convention.
--
-- supabase/tests/0007_lot_visibility.test.sql was written before this file and
-- failed; its last three assertions rename a machine and prove the operator
-- keeps their lot.

-- ---------------------------------------------------------------------------
-- 1. Where a lot is standing
-- ---------------------------------------------------------------------------

-- machine(id) is already unique as the primary key; this second key exists so a
-- lot can be tied to a machine AND to that machine's plant in one constraint.
-- Without it, "lot in plant A staged at a machine in plant B" is representable.
alter table public.machine
  drop constraint if exists machine_id_plant_key;
alter table public.machine
  add constraint machine_id_plant_key unique (id, plant_id);

comment on constraint machine_id_plant_key on public.machine is
  'Target for lot_current_machine_same_plant. Exists so a lot cannot be staged at another plant''s machine.';

alter table public.lot
  add column if not exists current_machine_id uuid;

alter table public.lot
  drop constraint if exists lot_current_machine_same_plant;
alter table public.lot
  add constraint lot_current_machine_same_plant
  foreign key (current_machine_id, plant_id)
  references public.machine (id, plant_id)
  on delete restrict;

comment on column public.lot.current_machine_id is
$doc$The machine this lot is standing at, or NULL if it is in the yard.

THIS IS AN AUTHORIZATION COLUMN. The operator SELECT policy on lot resolves
through it: an operator sees the lots at their own machine and nothing else
(SYSTEM_DESIGN §6, "One job card at their machine. Nothing else."). Changing it
moves steel between operators' screens.

A foreign key rather than the machine code, because code is master data that
office can edit -- a rename would silently change who sees what. The composite
key to (id, plant_id) also makes cross-plant staging unrepresentable.

Stamped by fn.split_lot on every lot it creates and by fn.move_lot when material
is moved. DP-01 M08 Part B.$doc$;

comment on column public.lot.location is
$doc$Free-text physical position -- "Bay 2, rack 3". For humans looking for the
steel.

Carries NO authorization weight. That was its role until M08; it is
current_machine_id now, because this column is prose and prose cannot be joined
on safely. SYSTEM_DESIGN §4.$doc$;

-- The operator policy filters on (current_machine_id, status) and the lot
-- browser filters by machine, so this index serves both.
create index if not exists lot_current_machine_idx
  on public.lot (current_machine_id, status);

-- ---------------------------------------------------------------------------
-- 2. The M04 policy, rewritten to match
-- ---------------------------------------------------------------------------
--
-- Same two-clause shape as 0016. The first clause is what the operator may pick
-- up; the second keeps a lot visible after they have drawn it onto a card and
-- its status has left 'available', so their own job card does not render with a
-- blank input.
drop policy if exists lot_select_operator on public.lot;
create policy lot_select_operator on public.lot
  for select to authenticated
  using (
    authz.is_operator()
    and plant_id = authz.user_plant()
    and (
      (status = 'available' and current_machine_id = authz.user_machine())
      or authz.lot_touched_by_user_machine(id)
    )
  );

-- authz.user_machine_code() existed only to support the text match. Leaving a
-- dead helper in an access-control schema invites someone to write a new policy
-- against it.
drop function if exists authz.user_machine_code();
