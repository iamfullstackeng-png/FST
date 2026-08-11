-- 0040_receive_coil_grade_required.sql
--
-- coil_receipt.grade_id is NOT NULL, and that is right: steel arrives as a
-- grade, and a coil whose grade nobody recorded cannot be sold, certified, or
-- matched to an order later. M07's function had it defaulting to null, so the
-- form let a clerk omit it and the insert failed at the constraint.
--
-- The schema was right and the signature was wrong -- the second time in this
-- module. Both times the fix was to stop arguing with M01.
--
-- Dropped and recreated rather than overloaded. PostgREST resolves by the exact
-- SET of argument names, so two signatures sharing ten names are not two
-- functions, they are one ambiguous one that answers 400 -- which is precisely
-- what 0037 caused and 0038 had to undo. One signature, always.
drop function if exists public.receive_coil(
  uuid, uuid, text, numeric, numeric, uuid, numeric, numeric, public.rust_condition, text
);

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
    -- Named explicitly rather than left to the constraint: "violates not-null
    -- constraint on grade_id" tells a clerk nothing they can act on.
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

  -- variance_pct is omitted: M01 declares it GENERATED, and a derived figure
  -- with two definitions is what this project keeps removing.
  insert into public.coil_receipt
    (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
     declared_kg, actual_kg, rust_condition, vehicle_no, received_at, received_by)
  values
    (v_worker.plant_id, p_supplier_id, p_grade_id, p_heat_no, p_thickness_mm, p_width_mm,
     p_declared_kg, p_actual_kg, p_rust, p_vehicle_no, now(), v_worker.id)
  returning id into v_receipt;

  -- Onto the first machine on the line, not into the yard: operator pickers are
  -- scoped by RLS to their own machine, so an unplaced coil is received,
  -- counted in stock, and unreachable by anyone who could work it.
  select id into v_machine from public.machine
  where plant_id = v_worker.plant_id and process_type = 'hr_cutter' and is_active
  order by code limit 1;

  insert into public.lot
    (plant_id, lot_code, lot_type, weight_kg, width_mm, thickness_mm,
     status, coil_receipt_id, current_machine_id, location)
  values
    (v_worker.plant_id, lot_code.mint('coil', null, v_worker.plant_id), 'coil',
     -- WEIGHED, never declared.
     p_actual_kg, p_width_mm, p_thickness_mm,
     'available', v_receipt, v_machine, 'plant');

  return v_receipt;
end;
$$;

comment on function public.receive_coil(uuid, uuid, uuid, text, numeric, numeric, numeric, numeric, public.rust_condition, text) is
$doc$Receives one coil at the gate and mints the lot. DP-01 M07.

Supplier, grade, heat number and both weights are required. The lot is created
from the WEIGHBRIDGE reading -- every yield for that coil's life is measured
against what we actually received, not what the challan claimed. Variance is
computed by the generated column, not here. Idempotent on heat number, and out
of tolerance never blocks: the steel is in the yard either way.$doc$;

grant execute on function public.receive_coil(uuid, uuid, uuid, text, numeric, numeric, numeric, numeric, public.rust_condition, text)
  to authenticated, service_role;
