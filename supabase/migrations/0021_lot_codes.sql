-- 0021_lot_codes.sql  --  M08 Part C, lot codes
--
-- DP-01 M08: human-readable, sortable, and carrying the lineage visibly:
--
--     COIL-2026-0847          the 847th coil received in 2026
--     STRIP-0847-03           the 3rd strip cut from that coil
--     BDL-0847-03-12          the 12th bundle made from that strip
--
-- A supervisor reads these aloud across a plant floor with a rolling mill
-- running. That is the whole design constraint: the tag on a bundle has to say
-- where it came from without anyone going to a screen, so the code carries the
-- genealogy rather than pointing at it.
--
-- Minted in the database, never by the client. An offline tablet that invented
-- its own codes would collide with another tablet's on sync, and the collision
-- would surface as a unique-violation days later against a bundle already on a
-- truck.

create schema if not exists lot_code;

comment on schema lot_code is
  'Lot code minting. Absent from the [api] schemas in config.toml, so no part of it is reachable over PostgREST. DP-01 M08.';

-- Nothing outside the database calls into here. The trigger that does is
-- SECURITY DEFINER, so no client role needs USAGE.
revoke all on schema lot_code from public;

-- ---------------------------------------------------------------------------
-- Per-year, per-type serial
-- ---------------------------------------------------------------------------
--
-- DP-01 M08: "Sequence per year per type, gap-tolerant -- a rolled-back
-- transaction burning a number is fine; a duplicate is not."
--
-- That is a sequence, exactly. nextval() does not roll back, which is the
-- gap-tolerance being asked for, and it does not block concurrent callers,
-- which a counter row in a table would.
--
-- Per year per type means the sequences are created on demand, the first time
-- a lot of that type is minted in that year. The alternative -- one permanent
-- sequence and a stored per-year offset -- needs the same bookkeeping and adds
-- a read on every insert.
--
-- The duplicate_table handler is the concurrency case: two sessions receiving
-- the first coil of the year at the same moment both find no sequence, both
-- try to create it, and one loses. Losing is fine; the sequence it wanted now
-- exists.
create or replace function lot_code.next_serial(p_lot_type lot_type, p_year integer)
returns bigint
language plpgsql
security definer
set search_path = lot_code, pg_temp
as $$
declare
  seq_ident text := format('serial_%s_%s', p_lot_type, p_year);
  seq_ref   text := format('lot_code.%I', seq_ident);
begin
  return nextval(seq_ref::regclass);
exception when undefined_table then
  begin
    execute format('create sequence lot_code.%I as bigint start with 1', seq_ident);
  exception when duplicate_table then
    null;  -- another session created it between our nextval and our create
  end;
  return nextval(seq_ref::regclass);
end;
$$;

comment on function lot_code.next_serial(lot_type, integer) is
  'The next serial for a lot type in a calendar year, from a sequence created on first use. Gap-tolerant and non-blocking by construction. DP-01 M08.';

-- ---------------------------------------------------------------------------
-- Prefixes
-- ---------------------------------------------------------------------------
--
-- BDL rather than BUNDLE: it is the code that gets printed smallest, on the
-- most tags, and read at the greatest distance.
create or replace function lot_code.type_prefix(p_lot_type lot_type)
returns text
language sql
immutable
as $$
  select case p_lot_type
           when 'coil'   then 'COIL'
           when 'strip'  then 'STRIP'
           when 'bundle' then 'BDL'
         end
$$;

comment on function lot_code.type_prefix(lot_type) is
  'Tag prefix per lot type. BDL is abbreviated because it is printed smallest and read furthest away.';

-- ---------------------------------------------------------------------------
-- Minting
-- ---------------------------------------------------------------------------
--
-- A root lot takes a fresh serial for its type and year. Every descendant
-- inherits its ancestor's serial and appends its own index among its siblings,
-- which is what makes BDL-0847-03-12 legible as "coil 847, strip 3, bundle 12"
-- with no query.
--
-- The year comes from the PLANT's wall clock, not the server's. A coil received
-- at 02:00 in Karachi on the 1st of January is UTC the 31st of December, and a
-- code that says 2025 for a coil everyone at the plant remembers arriving in
-- 2026 is a code nobody trusts. plant.timezone (0020) is what makes this
-- answerable.
create or replace function lot_code.mint(
  p_lot_type      lot_type,
  p_parent_lot_id uuid,
  p_plant_id      uuid
)
returns text
language plpgsql
security definer
set search_path = public, lot_code, pg_temp
as $$
declare
  v_prefix     text := lot_code.type_prefix(p_lot_type);
  v_year       integer;
  v_parent     record;
  v_stem       text;
  v_index      integer;
  v_candidate  text;
begin
  if v_prefix is null then
    raise exception 'lot_code.mint: no prefix defined for lot type %', p_lot_type
      using errcode = '22023';
  end if;

  -- -------------------------------------------------------------------------
  -- Root: PREFIX-YYYY-NNNN
  -- -------------------------------------------------------------------------
  if p_parent_lot_id is null then
    select extract(year from (now() at time zone p.timezone))::integer
      into v_year
    from public.plant p
    where p.id = p_plant_id;

    if v_year is null then
      raise exception 'lot_code.mint: plant % not found, so the plant-local year is unknown', p_plant_id
        using errcode = 'P0002';
    end if;

    -- Four digits carries the format to 9999 lots of one type in one year, an
    -- order of magnitude above this plant. Past that the code grows a digit and
    -- stops sorting lexically against its predecessors -- deliberate, because
    -- silently wrapping would be worse than a visibly wider tag.
    return format('%s-%s-%s', v_prefix, v_year,
                  lpad(lot_code.next_serial(p_lot_type, v_year)::text, 4, '0'));
  end if;

  -- -------------------------------------------------------------------------
  -- Child: PREFIX-<ancestor stem>-II
  -- -------------------------------------------------------------------------
  --
  -- Serialises siblings of the same parent. Two transactions splitting the same
  -- lot cannot both be told they are child 03. fn.split_lot already locks the
  -- parent row, but the trigger this runs under is reachable from any INSERT,
  -- so the lock is taken here as well and not assumed.
  perform pg_advisory_xact_lock(hashtextextended(p_parent_lot_id::text, 0));

  select l.lot_code, (l.parent_lot_id is null) as is_root
    into v_parent
  from public.lot l
  where l.id = p_parent_lot_id;

  if not found then
    raise exception 'lot_code.mint: parent lot % not found', p_parent_lot_id
      using errcode = 'P0002';
  end if;

  -- The stem is the parent's code with its type prefix removed -- and, if the
  -- parent is a root, its year as well, because the year is already carried by
  -- the coil tag and repeating it on every bundle would double the length of
  -- the string being read aloud.
  --
  -- Whether to strip the year is decided by the parent's PARENT, not by the
  -- shape of the string: COIL-2026-0847 and STRIP-0847-03 are the same shape
  -- and a regex cannot tell them apart.
  if v_parent.is_root then
    v_stem := regexp_replace(v_parent.lot_code, '^[A-Za-z]+-[0-9]{4}-', '');
  else
    v_stem := regexp_replace(v_parent.lot_code, '^[A-Za-z]+-', '');
  end if;

  select count(*)::integer into v_index
  from public.lot l
  where l.parent_lot_id = p_parent_lot_id;

  -- Walk forward past anything already taken. A code supplied by hand for a
  -- fixture, or a sibling created out of band, must not make the next mint
  -- collide -- gaps are acceptable, duplicates are not.
  loop
    v_index := v_index + 1;
    if v_index > 9999 then
      raise exception 'lot_code.mint: lot % already has more children than the code format allows', p_parent_lot_id
        using errcode = '54000';
    end if;
    v_candidate := format('%s-%s-%s', v_prefix, v_stem, lpad(v_index::text, 2, '0'));
    exit when not exists (select 1 from public.lot l where l.lot_code = v_candidate);
  end loop;

  return v_candidate;
end;
$$;

comment on function lot_code.mint(lot_type, uuid, uuid) is
$doc$Mints a lot code. Roots get PREFIX-YYYY-NNNN from a per-year, per-type
sequence; descendants inherit the root serial and append their sibling index,
so BDL-0847-03-12 reads as coil 847, strip 3, bundle 12 without a query.

The year is the PLANT's, from plant.timezone -- a coil received at 02:00 in
Karachi is still the previous UTC day, and a tag that disagrees with what the
floor remembers is a tag nobody trusts. DP-01 M08.$doc$;

-- ---------------------------------------------------------------------------
-- The trigger
-- ---------------------------------------------------------------------------
create or replace function lot_code.assign()
returns trigger
language plpgsql
security definer
set search_path = public, lot_code, pg_temp
as $$
begin
  if new.lot_code is not null and length(btrim(new.lot_code)) > 0 then
    -- Server-side callers may supply a code: migrations, fixtures, and the M07
    -- backfill of coils received before this system existed. A client may not.
    -- DP-01 M08: "an offline tablet must not invent lot codes that collide on
    -- sync." No client can INSERT into lot at all today -- there is no policy --
    -- but the guarantee should not rest on that staying true.
    --
    -- current_setting('role'), not current_user. This function is SECURITY
    -- DEFINER, so current_user is already postgres by the time the body runs and
    -- every caller would look like the owner. The `role` GUC is set by SET ROLE
    -- and survives the definer boundary, so it still names who is really asking:
    -- PostgREST issues SET ROLE on every request, and 'none' means a direct
    -- session -- a migration, psql, or a test fixture.
    if current_setting('role') <> 'none' then
      raise exception 'lot_code is minted by the database, not supplied by the client'
        using
          errcode = '42501',
          hint    = 'Insert the lot without lot_code and the trigger mints one. Offline devices must not invent codes -- two tablets would mint the same tag and only collide on sync, days later, against a bundle already on a truck.';
    end if;

    return new;
  end if;

  new.lot_code := lot_code.mint(new.lot_type, new.parent_lot_id, new.plant_id);
  return new;
end;
$$;

comment on function lot_code.assign() is
  'BEFORE INSERT on lot: mints lot_code when the client leaves it null, and refuses a client-supplied one. DP-01 M08.';

drop trigger if exists trg_lot_code on public.lot;
create trigger trg_lot_code
  before insert on public.lot
  for each row execute function lot_code.assign();

-- lot_code_unique already exists from 0007 (unique, and global rather than
-- per-plant, so a scanned QR resolves to exactly one lot). It is the backstop
-- that turns a minting bug into a failed insert rather than two bundles wearing
-- the same tag.
comment on column public.lot.lot_code is
$doc$Human-readable tag, minted by trg_lot_code and never supplied by a client.

  COIL-2026-0847   root coil, 847th of 2026 at this plant
  STRIP-0847-03    3rd strip cut from that coil
  BDL-0847-03-12   12th bundle from that strip

The lineage is in the string on purpose: a supervisor reading a tag aloud on the
floor can say where the steel came from without a screen. DP-01 M08.$doc$;
