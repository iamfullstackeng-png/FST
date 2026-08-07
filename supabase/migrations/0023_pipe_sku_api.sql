-- 0023_pipe_sku_api.sql  --  M06 screens: a public entry point for versioning
--
-- fn.version_pipe_sku lives in the `fn` schema, which is deliberately absent
-- from [api] schemas in config.toml -- PostgREST exposes every function in an
-- exposed schema as an RPC endpoint, and fn holds the balance engine.
--
-- Rather than expose the whole schema to let one screen call one function, this
-- is a thin wrapper in public. The rule stays: fn is not reachable over HTTP,
-- and anything that is gets named here one function at a time.
create or replace function public.version_pipe_sku(
  p_sku_id       uuid,
  p_od_mm        numeric default null,
  p_side_a_mm    numeric default null,
  p_side_b_mm    numeric default null,
  p_wall_mm      numeric default null,
  p_gauge_code   text    default null,
  p_cut_length_m numeric default null,
  p_is_produced  boolean default null,
  p_price        numeric default null
)
returns uuid
language sql
security invoker
set search_path = public, pg_temp
as $$
  select fn.version_pipe_sku(
    p_sku_id, p_od_mm, p_side_a_mm, p_side_b_mm, p_wall_mm,
    p_gauge_code, p_cut_length_m, p_is_produced, p_price);
$$;

comment on function public.version_pipe_sku(uuid, numeric, numeric, numeric, numeric, text, numeric, boolean, numeric) is
  'PostgREST entry point for fn.version_pipe_sku. SECURITY INVOKER, so the caller''s RLS still applies. DP-01 M06.';

grant execute on function public.version_pipe_sku(uuid, numeric, numeric, numeric, numeric, text, numeric, boolean, numeric)
  to authenticated, service_role;
