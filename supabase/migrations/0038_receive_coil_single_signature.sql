-- 0038_receive_coil_single_signature.sql
--
-- 0037 added a reordered overload and KEPT the original, reasoning that dropping
-- a granted function is a breaking change. That was wrong here, and the reason is
-- specific to PostgREST: it resolves an overload by the exact SET of argument
-- NAMES, and both signatures had the same ten names. Every call became ambiguous
-- and answered 400 — the goods-in form could compute its variance live and then
-- fail to save, with nothing on screen to say why.
--
-- The same resolution rule that made `p_shift_id` a silent 404 on the operator
-- screen. Worth stating plainly: in PostgREST, two overloads that differ only in
-- argument ORDER are not two functions, they are one broken one.
--
-- So: one signature. The original ten-argument order is dropped, and the
-- required-first order from 0037 is what remains. Nothing outside this repo has
-- called it — both were written today.
drop function if exists public.receive_coil(
  uuid, uuid, uuid, text, numeric, numeric, numeric, numeric, public.rust_condition, text
);

-- Re-created standalone rather than delegating, now that there is nothing to
-- delegate to.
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
  v_worker   public.worker%rowtype;
  v_receipt  uuid;
  v_variance numeric(6,3);
  v_machine  uuid;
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

  -- Idempotent on heat number: a gate clerk behind a lorry has the same dropped
  -- connection an operator does, and a coil received twice exists twice in every
  -- report thereafter.
  select id into v_receipt from public.coil_receipt
  where plant_id = v_worker.plant_id and heat_no = p_heat_no;
  if v_receipt is not null then
    return v_receipt;
  end if;

  -- Signed. A supplier who is always light and one who is always generous are
  -- different problems; abs() would hide the only pattern worth finding.
  v_variance := round(((p_actual_kg - p_declared_kg) / p_declared_kg) * 100, 3);

  insert into public.coil_receipt
    (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
     declared_kg, actual_kg, variance_pct, rust_condition, vehicle_no,
     received_at, received_by)
  values
    (v_worker.plant_id, p_supplier_id, p_grade_id, p_heat_no, p_thickness_mm, p_width_mm,
     p_declared_kg, p_actual_kg, v_variance, p_rust, p_vehicle_no, now(), v_worker.id)
  returning id into v_receipt;

  -- Onto the first machine on the line, not into the yard. Operator pickers are
  -- scoped by RLS to their own machine, so a coil received and left unplaced is
  -- received, counted in stock, and unreachable by anyone who could work it.
  select id into v_machine from public.machine
  where plant_id = v_worker.plant_id and process_type = 'hr_cutter' and is_active
  order by code limit 1;

  insert into public.lot
    (plant_id, lot_code, lot_type, weight_kg, width_mm, thickness_mm,
     status, coil_receipt_id, current_machine_id, location)
  values
    (v_worker.plant_id, lot_code.mint('coil', null, v_worker.plant_id), 'coil',
     -- WEIGHED, never declared. Every yield for this coil's life is measured
     -- against what our own scale read.
     p_actual_kg, p_width_mm, p_thickness_mm,
     'available', v_receipt, v_machine, 'plant');

  return v_receipt;
end;
$$;

grant execute on function public.receive_coil(uuid, uuid, text, numeric, numeric, uuid, numeric, numeric, public.rust_condition, text)
  to authenticated, service_role;
