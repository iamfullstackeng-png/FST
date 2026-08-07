-- 0024_lot_api.sql  --  M08 Part E, the surface the screens call
--
-- fn.lot_ancestry and fn.lot_descendants live in schema fn, which is absent from
-- the [api] schemas in config.toml and therefore unreachable over HTTP. That is
-- correct and should stay that way: exposing fn would publish the whole balance
-- engine -- fn.assert_balance, fn.reopen_job_card -- as callable RPC.
--
-- So the genealogy screens get two thin wrappers in public instead, and nothing
-- else moves.

-- ---------------------------------------------------------------------------
-- Who may walk a lot's genealogy
-- ---------------------------------------------------------------------------
--
-- The functions underneath are SECURITY DEFINER on purpose: a bundle's ancestry
-- crosses lots the caller cannot see directly -- an operator at the pipe mill
-- has no policy on the coil their pipe came from -- and a walk that stopped at
-- the first invisible generation would report a bundle with no heat number,
-- which is worse than refusing.
--
-- That would leak the whole plant's genealogy if the entry point were also
-- unguarded. So these wrappers are SECURITY INVOKER and check one thing: can
-- the caller see the lot they are asking about? The `select 1 from public.lot`
-- runs as the caller, so the lot policies from 0016/0022 answer it. Visible lot,
-- full ancestry. Invisible lot, nothing -- and no way to probe for existence,
-- because an invisible lot and a nonexistent one give the same empty answer.

create or replace function public.lot_ancestry(p_lot_id uuid)
returns table (
  depth                   integer,
  lot_id                  uuid,
  lot_code                text,
  lot_type                lot_type,
  status                  lot_status,
  weight_kg               numeric(12,3),
  width_mm                numeric(10,2),
  thickness_mm            numeric(10,2),
  piece_count             integer,
  parent_lot_id           uuid,
  produced_by_job_card_id uuid,
  process_type            process_type,
  machine_code            text,
  coil_receipt_id         uuid,
  heat_no                 text
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.lot l where l.id = p_lot_id) then
    return;
  end if;
  return query select * from fn.lot_ancestry(p_lot_id);
end;
$$;

comment on function public.lot_ancestry(uuid) is
$doc$Walks a lot upward to its root coil and heat number, for the genealogy
screens. PostgREST-callable wrapper over fn.lot_ancestry.

SECURITY INVOKER, and returns nothing unless the caller can already see the lot
being asked about -- the visibility check runs under the caller''s own policies.
Past that entry point the walk is complete, including generations the caller has
no policy on, because a bundle whose ancestry stops early reports no heat number
at all. DP-01 M08 Part E.$doc$;

create or replace function public.lot_descendants(p_lot_id uuid)
returns table (
  depth                   integer,
  lot_id                  uuid,
  lot_code                text,
  lot_type                lot_type,
  status                  lot_status,
  weight_kg               numeric(12,3),
  width_mm                numeric(10,2),
  thickness_mm            numeric(10,2),
  piece_count             integer,
  parent_lot_id           uuid,
  produced_by_job_card_id uuid,
  process_type            process_type,
  machine_code            text,
  coil_receipt_id         uuid,
  heat_no                 text
)
language plpgsql
stable
security invoker
set search_path = public, pg_temp
as $$
begin
  if not exists (select 1 from public.lot l where l.id = p_lot_id) then
    return;
  end if;
  return query select * from fn.lot_descendants(p_lot_id);
end;
$$;

comment on function public.lot_descendants(uuid) is
$doc$Walks a lot downward to every bundle made from it. Same visibility gate as
public.lot_ancestry.

NOT what the genealogy TREE calls. The tree expands one generation at a time
against public.lot, so a coil that became 320 bundles costs one small query per
node the user actually opens. This is for the whole-subtree answer -- yield
reports, and "where did this coil end up" as a single result. DP-01 M08.$doc$;

revoke all on function public.lot_ancestry(uuid)    from public;
revoke all on function public.lot_descendants(uuid) from public;
grant execute on function public.lot_ancestry(uuid)    to authenticated, service_role;
grant execute on function public.lot_descendants(uuid) to authenticated, service_role;
