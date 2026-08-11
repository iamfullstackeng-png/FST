-- 0039_receive_coil_generated_variance.sql
--
-- receive_coil wrote variance_pct. It could not: M01 already declares that
-- column GENERATED, so the database has been deriving the variance from
-- declared_kg and actual_kg since the schema was built, and the insert answered
-- 428C9 "cannot insert a non-DEFAULT value into a generated column".
--
-- The schema was right and the function was wrong. A derived figure with two
-- definitions is exactly what this project keeps removing -- the same reason
-- fn.derive_outputs overwrites anything a client sends, and the same reason the
-- dashboard's yield lives in a view. So the column stays generated and the
-- function stops computing it.
--
-- Worth noting what this cost: nothing on screen. The clerk saw the live
-- difference compute correctly as they typed, pressed save, and got a red
-- message. The arithmetic was never in doubt -- only who owned it.
create or replace function public.receive_coil(
  p_client_uuid  uuid,
  p_supplier_id  uuid,
  p_heat_no      text,
  p_declared_kg  numeric,
  p_actual_kg    numeric,
  p_grade_id     uuid                  default null,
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

  -- No variance_pct. The column computes it, and it is signed there for the
  -- same reason it would have been here: a supplier who is always light and one
  -- who is always generous are different problems.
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

  insert into public.lot
    (plant_id, lot_code, lot_type, weight_kg, width_mm, thickness_mm,
     status, coil_receipt_id, current_machine_id, location)
  values
    (v_worker.plant_id, lot_code.mint('coil', null, v_worker.plant_id), 'coil',
     p_actual_kg, p_width_mm, p_thickness_mm,
     'available', v_receipt, v_machine, 'plant');

  return v_receipt;
end;
$$;
