-- 0037_receive_coil_arg_order.sql  --  M07 follow-up
--
-- receive_coil's first signature put p_grade_id (no default) before four
-- parameters that DO have defaults. PostgREST types every non-defaulted argument
-- as required, so the generated client type demanded a grade, a thickness, a
-- width and a vehicle on every call — none of which the gate always knows. A
-- clerk with a coil and no grade on the challan could not file it.
--
-- Reordered: everything required first, everything optional after. The original
-- signature is kept and delegated to, because dropping a granted function is a
-- breaking change for any caller that already found it.
--
-- Recorded as a migration rather than left as the ad-hoc `create function` I ran
-- against the database while testing. Migration state must be DERIVED from these
-- files, never asserted by hand — a function that exists only because someone
-- typed it into psql is a function the next `db reset` silently deletes.
create or replace function public.receive_coil(
  p_client_uuid  uuid,
  p_supplier_id  uuid,
  p_heat_no      text,
  p_declared_kg  numeric,
  p_actual_kg    numeric,
  p_grade_id     uuid                    default null,
  p_thickness_mm numeric                 default null,
  p_width_mm     numeric                 default null,
  p_rust         public.rust_condition   default 'light',
  p_vehicle_no   text                    default null
)
returns uuid
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  return public.receive_coil(
    p_client_uuid, p_supplier_id, p_grade_id, p_heat_no,
    p_declared_kg, p_actual_kg, p_thickness_mm, p_width_mm,
    p_rust, p_vehicle_no
  );
end;
$$;

comment on function public.receive_coil(uuid, uuid, text, numeric, numeric, uuid, numeric, numeric, public.rust_condition, text) is
$doc$Receives one coil at the gate -- required arguments first, optional last, so
the generated client type only demands what the gate always knows. Delegates to
the ten-argument form in 0036.$doc$;

grant execute on function public.receive_coil(uuid, uuid, text, numeric, numeric, uuid, numeric, numeric, public.rust_condition, text)
  to authenticated, service_role;
