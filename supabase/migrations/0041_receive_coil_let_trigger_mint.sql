-- 0041_receive_coil_let_trigger_mint.sql
--
-- receive_coil called lot_code.mint() itself and passed the result into the
-- insert. M08's guard refused it, with a hint that says exactly why:
--
--   "lot_code is minted by the database, not supplied by the client. Offline
--    devices must not invent codes -- two tablets would mint the same tag and
--    only collide on sync, days later, against a bundle already on a truck."
--
-- The guard is right and calling mint() from here was wrong even though this
-- function runs server-side: the rule is that ONE thing mints codes, and a
-- second caller that happens to be trustworthy today is how that stops being
-- true. fn.split_lot does not mint either -- it lets the trigger do it.
--
-- Fourth correction in M07, and all four were the same mistake: writing a value
-- the schema already owns. variance_pct is generated, grade_id is not-null,
-- lot_code is trigger-minted. M01 and M08 had each of these right, and the new
-- function was arguing with them.
create or replace function public.receive_coil(
  p_client_uuid  uuid,
  p_supplier_id  uuid,
  p_grade_id     uuid,
  p_heat_no      text,
  p_declared_kg  numeric,
  p_actual_kg    numeric,
  p_thickness_mm numeric               default null,
  p_width_mm     numeric               default null,
  p_rust         public.rust_condition default 'light',
  p_vehicle_no   text                  default null
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_worker  public.worker%rowtype;
  v_receipt uuid;
  v_machine uuid;
begin
  select * into v_worker from public.worker
  where auth_user_id = auth.uid() and is_active;
  if not found then
    raise exception 'receive_coil: no active worker for this login' using errcode = '42501';
  end if;

  if p_grade_id is null then
    raise exception 'receive_coil: a steel grade is required — a coil whose grade nobody recorded cannot be certified or matched to an order later'
      using errcode = '23502';
  end if;
  if p_actual_kg is null or p_actual_kg <= 0 then
    raise exception 'receive_coil: the weighbridge reading must be greater than zero, got %', p_actual_kg
      using errcode = '22023';
  end if;
  if p_declared_kg is null or p_declared_kg <= 0 then
    raise exception 'receive_coil: the declared weight must be greater than zero, got %', p_declared_kg
      using errcode = '22023';
  end if;

  select id into v_receipt from public.coil_receipt
  where plant_id = v_worker.plant_id and heat_no = p_heat_no;
  if v_receipt is not null then
    return v_receipt;
  end if;

  insert into public.coil_receipt
    (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
     declared_kg, actual_kg, rust_condition, vehicle_no, received_at, received_by)
  values
    (v_worker.plant_id, p_supplier_id, p_grade_id, p_heat_no, p_thickness_mm, p_width_mm,
     p_declared_kg, p_actual_kg, p_rust, p_vehicle_no, now(), v_worker.id)
  returning id into v_receipt;

  select id into v_machine from public.machine
  where plant_id = v_worker.plant_id and process_type = 'hr_cutter' and is_active
  order by code limit 1;

  -- No lot_code column. The trigger mints it, exactly as it does for every lot
  -- fn.split_lot creates on the floor.
  insert into public.lot
    (plant_id, lot_type, weight_kg, width_mm, thickness_mm,
     status, coil_receipt_id, current_machine_id, location)
  values
    (v_worker.plant_id, 'coil',
     -- WEIGHED, never declared.
     p_actual_kg, p_width_mm, p_thickness_mm,
     'available', v_receipt, v_machine, 'plant');

  return v_receipt;
end;
$$;
