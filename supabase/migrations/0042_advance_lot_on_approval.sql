-- 0042_advance_lot_on_approval.sql  --  material has to move down the line
--
-- ---------------------------------------------------------------------------
-- THE DEFECT
-- ---------------------------------------------------------------------------
--
-- Found by hand: cut a coil at the HR cutter, then open the pickling tablet.
-- The new coil was not there. Pickling still offered yesterday's material at
-- yesterday's weights, and the coil that had just been cut was invisible to
-- every stage after it.
--
-- fn.split_lot stamps each child with `v_card.machine_id` -- "the machine that
-- just made it" -- and that is right: a coil is physically still standing at the
-- cutter when the card is filed. But nothing ever moved it on. Operator lot
-- pickers are scoped by RLS to their own machine (§6), so a lot that never
-- advances is a lot only its own machine can ever see. The line could take
-- material in and never pass it along; only the demo seed placed anything.
--
-- ---------------------------------------------------------------------------
-- WHY ON APPROVAL, AND NOT AT SPLIT
-- ---------------------------------------------------------------------------
--
-- Advancing inside split_lot would move steel the moment an operator pressed
-- save -- before a supervisor had looked at it, and while it is still physically
-- at the machine. Then a returned card would leave the material one stage ahead
-- of the work that was rejected.
--
-- Approval is the event that means "this is accepted". SYSTEM_DESIGN §5 makes a
-- card immutable once approved, so this is also the last moment the system can
-- act on it without contradicting itself.
--
-- ---------------------------------------------------------------------------
-- WHAT "NEXT" MEANS
-- ---------------------------------------------------------------------------
--
-- The process_type enum is declared in line order -- receipt, hr_cutter,
-- pickling, rolling, slitting, pipe_mill -- so the next stage is the next enum
-- value. That is read from the enum itself rather than written out here as a
-- CASE, because a seventh stage inserted into the enum would silently stop
-- being reachable if this function carried its own copy of the order.
create or replace function fn.advance_outputs_on_approval()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_next  public.process_type;
  v_mach  uuid;
begin
  if new.status <> 'approved' or old.status = 'approved' then
    return new;
  end if;

  select e.next_type into v_next
  from (
    select v::public.process_type as this_type,
           lead(v::public.process_type) over (order by o) as next_type
    from unnest(enum_range(null::public.process_type)) with ordinality as t(v, o)
  ) e
  where e.this_type = new.process_type;

  if v_next is null then
    -- The pipe mill is the end of the line. Its bundles belong in the yard, not
    -- at a machine: a finished bundle waiting for a truck is not work in
    -- progress, and leaving it stamped with the mill would count it as such on
    -- every stock report.
    update public.lot l
    set current_machine_id = null, location = 'yard'
    from public.job_output jo
    where jo.job_card_id = new.id and l.id = jo.lot_id and l.status = 'available';
    return new;
  end if;

  select id into v_mach from public.machine
  where plant_id = new.plant_id and process_type = v_next and is_active
  order by code limit 1;

  -- No machine for the next stage is not an error worth refusing an approval
  -- over -- the work was done and the supervisor accepted it. The lot stays
  -- where it is, visible to the machine that made it, rather than being sent
  -- somewhere that does not exist.
  if v_mach is null then
    return new;
  end if;

  update public.lot l
  set current_machine_id = v_mach
  from public.job_output jo
  where jo.job_card_id = new.id
    and l.id = jo.lot_id
    -- Only material still in play. A child already consumed by a later card
    -- must not be dragged backwards onto another machine.
    and l.status = 'available';

  return new;
end;
$$;

comment on function fn.advance_outputs_on_approval() is
$doc$Moves an approved card's output lots to the next stage's machine.

The next stage is the next value of the process_type enum, which is declared in
line order -- read from the enum rather than duplicated here, so adding a stage
does not silently strand it.

Runs on approval rather than at split: split_lot correctly stamps a child with
the machine that made it, and advancing before a supervisor has looked would move
steel ahead of work that might be returned. Pipe mill output goes to the yard --
a finished bundle is not work in progress.$doc$;

drop trigger if exists trg_advance_outputs_on_approval on public.job_card;

-- AFTER, not BEFORE: this changes other rows, not the row being written, and a
-- BEFORE trigger that does so runs before the card's own status is durable.
create trigger trg_advance_outputs_on_approval
after update of status on public.job_card
for each row
execute function fn.advance_outputs_on_approval();
