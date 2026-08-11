-- 0036_receive_coil.sql  --  M07: steel enters the system
--
-- DP-01 M07. This is the gate: the only place raw material comes into being.
-- Everything downstream is a transformation of something already here, which is
-- why the job card engine has no `receipt` config — there is no input lot to
-- balance against.
--
-- ---------------------------------------------------------------------------
-- THE WEIGHBRIDGE IS TRUTH; THE SUPPLIER'S FIGURE IS A CLAIM
-- ---------------------------------------------------------------------------
--
-- Both are recorded, and they are NOT the same field. declared_kg is what the
-- supplier's challan says; actual_kg is what our own weighbridge read. The lot
-- that enters the plant is created from actual_kg, always — every yield figure
-- for the life of that coil is measured against what we actually received.
--
-- Storing only the difference, or overwriting one with the other, would destroy
-- the only evidence that a supplier is consistently light. That evidence is the
-- entire point of weighing at the gate.
--
-- Out of tolerance does NOT block the receipt. Same rule as the shop floor
-- (SYSTEM_DESIGN §8): the steel is physically in the yard whatever the paperwork
-- says, and a system that refuses to record it is a system that gets a parallel
-- paper register. The variance is computed, stored and reportable.

create or replace function public.receive_coil(
  p_client_uuid   uuid,
  p_supplier_id   uuid,
  p_grade_id      uuid,
  p_heat_no       text,
  p_declared_kg   numeric,
  p_actual_kg     numeric,
  p_thickness_mm  numeric,
  p_width_mm      numeric,
  p_rust          public.rust_condition default 'light',
  p_vehicle_no    text default null
)
returns uuid
language plpgsql
-- SECURITY INVOKER: RLS still decides whether this caller may write a receipt.
security invoker
set search_path = public, pg_temp
as $$
declare
  v_worker   public.worker%rowtype;
  v_receipt  uuid;
  v_lot      uuid;
  v_variance numeric(6,3);
  v_machine  uuid;
begin
  select * into v_worker from public.worker
  where auth_user_id = auth.uid() and is_active;
  if not found then
    raise exception 'receive_coil: no active worker for this login'
      using errcode = '42501';
  end if;

  if p_actual_kg is null or p_actual_kg <= 0 then
    raise exception 'receive_coil: the weighbridge reading must be greater than zero, got %', p_actual_kg
      using errcode = '22023';
  end if;
  if p_declared_kg is null or p_declared_kg <= 0 then
    raise exception 'receive_coil: the declared weight must be greater than zero, got %', p_declared_kg
      using errcode = '22023';
  end if;

  -- IDEMPOTENCY. A gate clerk on a tablet behind a lorry has the same dropped
  -- connection an operator does, and a coil received twice is a coil that
  -- exists twice in every report thereafter. Keyed on heat number, which is the
  -- one identifier the supplier and the mill agree on.
  select id into v_receipt from public.coil_receipt
  where plant_id = v_worker.plant_id and heat_no = p_heat_no;
  if v_receipt is not null then
    return v_receipt;
  end if;

  -- Signed, so a consistently LIGHT supplier is distinguishable from a
  -- consistently generous one. abs() here would have hidden the only pattern
  -- worth finding.
  v_variance := round(((p_actual_kg - p_declared_kg) / p_declared_kg) * 100, 3);

  insert into public.coil_receipt
    (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
     declared_kg, actual_kg, variance_pct, rust_condition, vehicle_no,
     received_at, received_by)
  values
    (v_worker.plant_id, p_supplier_id, p_grade_id, p_heat_no, p_thickness_mm, p_width_mm,
     p_declared_kg, p_actual_kg, v_variance, p_rust, p_vehicle_no,
     now(), v_worker.id)
  returning id into v_receipt;

  -- The coil goes to the FIRST machine on the line, not to the yard. A lot with
  -- no machine is invisible to every operator picker (RLS scopes them to their
  -- own machine), so a coil received and left unplaced is a coil nobody can
  -- work — received, counted in stock, and unreachable.
  select id into v_machine from public.machine
  where plant_id = v_worker.plant_id and process_type = 'hr_cutter' and is_active
  order by code limit 1;

  -- Minted through the same path the floor uses, so the code format and the
  -- audit trail are identical whether steel arrives or is split.
  insert into public.lot
    (plant_id, lot_code, lot_type, weight_kg, width_mm, thickness_mm,
     status, coil_receipt_id, current_machine_id, location)
  values
    (v_worker.plant_id,
     lot_code.mint('coil', null, v_worker.plant_id),
     'coil',
     -- WEIGHED, not declared. Every yield figure for this coil's whole life is
     -- measured against this number.
     p_actual_kg,
     p_width_mm, p_thickness_mm,
     'available', v_receipt, v_machine, 'plant')
  returning id into v_lot;

  return v_receipt;
end;
$$;

comment on function public.receive_coil(uuid, uuid, uuid, text, numeric, numeric, numeric, numeric, public.rust_condition, text) is
$doc$Receives one coil at the gate and mints the lot. DP-01 M07.

Records the supplier's DECLARED weight and our WEIGHBRIDGE reading as separate
fields, and creates the lot from the weighbridge figure -- every yield for that
coil's life is measured against what we actually received. Variance is signed, so
a consistently light supplier is distinguishable from a generous one.

Out of tolerance never blocks: the steel is in the yard whatever the paperwork
says. Idempotent on heat number.$doc$;

grant execute on function public.receive_coil(uuid, uuid, uuid, text, numeric, numeric, numeric, numeric, public.rust_condition, text)
  to authenticated, service_role;

-- M04 already lets office INSERT a coil_receipt; it does NOT let them insert a
-- lot, because until now lots were only ever minted by fn.split_lot on the
-- floor. Receiving is the one other place a lot legitimately comes into being.
--
-- Scoped to office and to their own plant. Operators are deliberately not
-- included: §6 gives them one job card at their machine, and a tablet that can
-- mint a coil is a tablet that can invent steel.
do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'lot' and policyname = 'lot_insert_office'
  ) then
    create policy lot_insert_office on public.lot
      for insert with check (authz.is_office() and plant_id = authz.user_plant());
  end if;
end $$;
