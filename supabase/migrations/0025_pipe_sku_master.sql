-- 0025_pipe_sku_master.sql  --  M06, pipe SKU master
--
-- Seeds the client's product range from "PRODUCT (PIPE) RANGE" (a photograph of
-- a printed table, DP-01 Q-07). The source has four problems; each is handled
-- explicitly below rather than seeded around, because a silent correction is
-- indistinguishable from a mistake six months from now.
--
-- Implements: DP-01 M06. SYSTEM_DESIGN §4 (pipe_sku), §5 (formulas).

-- ===========================================================================
-- 1. Gauge lookup -- a DISPLAY LABEL, never an input to a calculation
-- ===========================================================================
create table if not exists public.wall_gauge (
  code        text primary key,
  standard    text          not null,
  wall_mm     numeric(10,2) not null,
  is_active   boolean       not null default true,
  created_at  timestamptz   not null default now(),
  updated_at  timestamptz   not null default now(),

  constraint wall_gauge_wall_positive check (wall_mm > 0)
);

comment on table public.wall_gauge is
$doc$Gauge label to wall thickness in mm.

UNCONFIRMED -- NEEDS CLIENT SIGN-OFF. The client stated a range of "16 to 23
gauge, 0.6 - 1.6 mm" and gave no table. SWG (Imperial Standard Wire Gauge) fits
that range almost exactly at both ends:

    SWG 16 = 1.626 mm   (stated top of range 1.6)
    SWG 23 = 0.610 mm   (stated bottom of range 0.6)

US Manufacturers' Standard Gauge does not fit -- 23 MSG is 0.683 mm, well above
the stated 0.6. SWG is therefore INFERRED, not confirmed.

It lives in a table rather than hardcoded so a correction is an UPDATE, not a
migration. If the client turns out to use a different table, change wall_mm
here and re-run the derived values; nothing else needs touching.

DIRECTION OF AUTHORITY: wall_mm is authoritative and every calculation reads
it. The gauge code is a label the floor speaks, and NOTHING computes from it.
SYSTEM_DESIGN §5 formulas take wall_mm; none of them has ever seen a gauge.$doc$;

comment on column public.wall_gauge.wall_mm is
  'Authoritative thickness. calc.strip_width and calc.kg_per_m read this; nothing reads the code.';

select util.attach_updated_at('public.wall_gauge');
alter table public.wall_gauge enable row level security;
grant select, insert, update, delete on public.wall_gauge to authenticated, service_role;

-- PRECISION: SWG is defined to three decimals (16 = 1.626, 23 = 0.610) but the
-- M01 convention fixes every dimension at numeric(10,2), so the third decimal
-- is truncated on the way in. The effect is small and one-directional -- at
-- worst 0.005 mm of wall, which moves a strip width by about 0.02 mm and a
-- kg/m by about 0.0002 -- but it is a real difference from published SWG and is
-- recorded here rather than discovered later.
insert into public.wall_gauge (code, standard, wall_mm) values
  ('16', 'SWG', 1.63),
  ('17', 'SWG', 1.42),
  ('18', 'SWG', 1.22),
  ('19', 'SWG', 1.02),
  ('20', 'SWG', 0.91),
  ('21', 'SWG', 0.81),
  ('22', 'SWG', 0.71),
  ('23', 'SWG', 0.61)
on conflict (code) do nothing;

-- ===========================================================================
-- 2. pipe_sku columns
-- ===========================================================================

-- DP-01 M06: "The client prunes to what they actually make. Do NOT guess which
-- combinations are real."
alter table public.pipe_sku add column if not exists is_produced boolean not null default false;
alter table public.pipe_sku add column if not exists price numeric(12,2);
alter table public.pipe_sku add column if not exists gauge_code text references public.wall_gauge (code) on delete restrict;
alter table public.pipe_sku add column if not exists size_label_mm text;
alter table public.pipe_sku add column if not exists size_label_inch text;

comment on column public.pipe_sku.is_produced is
$doc$Does the client actually make this combination?

Defaults to false for all 136 rows. The seed sets it true only for the four
highlighted sizes across all gauges, which is a STARTING HYPOTHESIS drawn from
highlighting on a photographed table -- not a statement of fact. The client
prunes from here, and the M06 bulk toggle exists so that is one sitting rather
than 136 edits.$doc$;

comment on column public.pipe_sku.gauge_code is
  'DISPLAY LABEL ONLY. wall_mm is authoritative; no calculation reads this. DP-01 M06.';
comment on column public.pipe_sku.size_label_inch is
$doc$Trade label as printed by the client. NOT a conversion and NEVER an input.

Several rows are nominal rather than exact: row 11 is 48 mm called "2 inch",
where 2 inch is 50.8 mm. Deriving mm from this column would silently widen that
SKU by 2.8 mm and every strip weight with it. mm is authoritative.$doc$;

-- ===========================================================================
-- 3. Seed -- 17 sizes x 8 gauges = 136
-- ===========================================================================
do $$
declare
  v_plant_id constant uuid := '0f5e5f52-0000-4000-8000-000000000001';
begin

  -- The five placeholders from 0008 have served their purpose. Purged by the
  -- flag they were given for exactly this moment.
  delete from public.pipe_sku where is_placeholder;

  -- -------------------------------------------------------------------------
  -- The source range
  -- -------------------------------------------------------------------------
  --
  -- PROBLEM 2 -- row 16, "L SMALL", is EXCLUDED and is not in this list.
  --   An L section is an open angle, not a closed welded tube. SYSTEM_DESIGN §5
  --   gives 2(A+B) - 4.3t for box sections, which assumes a closed perimeter
  --   and a weld seam; an angle has neither. The source also gives it no
  --   dimensions. There is no correct value to seed, so nothing is seeded.
  --
  --   TODO(angle-sections): if the client makes meaningful volume in angle,
  --   that is a SCOPED CHANGE, not a data fix -- a new pipe_shape value, a new
  --   developed-width formula, and its own tolerance bands. Do not add
  --   'l_section' to pipe_shape and improvise a formula.
  --
  -- PROBLEM 3 -- row 3, 10 x 20, is marked SQUARE in the source and is a
  --   RECTANGLE. Seeded as rectangular. Recorded here so nobody "corrects" it
  --   back to match the printed table: 10 and 20 are not equal, and the
  --   pipe_sku_square_is_square constraint from 0007 would reject it anyway.
  with sizes(row_no, shape, od_mm, side_a, side_b, label_mm, label_inch, highlighted) as (
    values
      ( 1, 'square'::pipe_shape,      null::numeric, 10.0::numeric, 10.0::numeric, '10 x 10',     '3/8 x 3/8',  false),
      ( 2, 'square'::pipe_shape,      null,          12.0,          12.0,          '12 x 12',     '1/2 x 1/2',  false),
      -- Source says "square". It is 10 x 20. See PROBLEM 3 above.
      ( 3, 'rectangular'::pipe_shape, null,          10.0,          20.0,          '10 x 20',     '3/8 x 3/4',  false),
      ( 4, 'square'::pipe_shape,      null,          20.0,          20.0,          '20 x 20',     '3/4 x 3/4',  true ),
      ( 5, 'rectangular'::pipe_shape, null,          12.0,          25.0,          '12 x 25',     '1 x 1/2',    false),
      ( 6, 'square'::pipe_shape,      null,          25.0,          25.0,          '25 x 25',     '1 x 1',      true ),
      ( 7, 'rectangular'::pipe_shape, null,          20.0,          38.0,          '20 x 38',     '3/4 x 1.5',  false),
      ( 8, 'rectangular'::pipe_shape, null,          25.0,          38.0,          '25 x 38',     '1 x 1.5',    false),
      ( 9, 'rectangular'::pipe_shape, null,          25.0,          50.0,          '25 x 50',     '1 x 2',      false),
      (10, 'rectangular'::pipe_shape, null,          38.0,          50.0,          '38 x 50',     '1.5 x 2',    true ),
      -- 48 mm, sold as "2 inch". 2 inch is 50.8 mm. mm wins.
      (11, 'square'::pipe_shape,      null,          48.0,          48.0,          '48 x 48',     '2 x 2',      false),
      -- Nominal inch label, not a conversion.
      (12, 'rectangular'::pipe_shape, null,          30.0,          60.0,          '30 x 60',     '1.25 x 2.5', false),
      (13, 'rectangular'::pipe_shape, null,          25.4,          76.2,          '25.4 x 76.2', '1 x 3',      false),
      (14, 'round'::pipe_shape,       25.4,          null,          null,          '25.4 round',  '1 round',    false),
      (15, 'round'::pipe_shape,       19.0,          null,          null,          '19 round',    '3/4 round',  false),
      -- row 16 excluded -- see PROBLEM 2.
      (17, 'rectangular'::pipe_shape, null,          38.0,          76.0,          '38 x 76',     '1.5 x 3',    false),
      (18, 'square'::pipe_shape,      null,          38.0,          38.0,          '38 x 38',     '1.5 x 1.5',  true )
  )
  insert into public.pipe_sku (
    plant_id, code, shape, od_mm, side_a_mm, side_b_mm, wall_mm, cut_length_m,
    gauge_code, size_label_mm, size_label_inch,
    strip_width_mm, kg_per_m, is_produced, is_placeholder, version, is_current
  )
  select
    v_plant_id,
    -- Readable and sortable: shape, size, gauge.
    -- rtrim of a trailing '.' as well as the zeros: FM9999.99 renders 10.0 as
    -- "10." and the bare dot would end up in every whole-numbered code.
    case s.shape
      when 'round' then 'RD-' || rtrim(rtrim(to_char(s.od_mm, 'FM9999.99'), '0'), '.')
      when 'square' then 'SQ-' || rtrim(rtrim(to_char(s.side_a, 'FM9999.99'), '0'), '.')
                              || 'x' || rtrim(rtrim(to_char(s.side_b, 'FM9999.99'), '0'), '.')
      else 'RC-' || rtrim(rtrim(to_char(s.side_a, 'FM9999.99'), '0'), '.')
                 || 'x' || rtrim(rtrim(to_char(s.side_b, 'FM9999.99'), '0'), '.')
    end || '-' || g.code || 'G',
    s.shape, s.od_mm, s.side_a, s.side_b, g.wall_mm,
    -- ALL PIPE LENGTHS ARE 20 FEET. 20 ft = 6.096 m exactly, not 6.0 -- the
    -- 1.6% difference lands directly in every mill_output weight.
    6.096,
    g.code, s.label_mm, s.label_inch,
    -- Derived by calc.*, which is the same code fn.derive_outputs uses. These
    -- values FREEZE here (SYSTEM_DESIGN §4): a later correction to the formula
    -- must not restate what historic job cards were produced against.
    round(calc.strip_width(s.shape, s.od_mm, s.side_a, s.side_b, g.wall_mm), 2),
    round(calc.kg_per_m(s.shape, s.od_mm, s.side_a, s.side_b, g.wall_mm), 4),
    s.highlighted,
    false,
    1, true
  from sizes s
  cross join public.wall_gauge g
  where g.is_active
  on conflict (plant_id, code, version) do nothing;

end $$;

-- ===========================================================================
-- 4. Versioning
-- ===========================================================================
--
-- DP-01 M06: "Editing a SKU creates a new version rather than mutating the old
-- one -- historic job cards must keep the values they were produced against."
create or replace function fn.version_pipe_sku(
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
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_old public.pipe_sku%rowtype;
  v_new_id uuid;
  v_od numeric; v_a numeric; v_b numeric; v_wall numeric;
begin
  select * into v_old from public.pipe_sku where id = p_sku_id;
  if not found then
    raise exception 'fn.version_pipe_sku: SKU % not found', p_sku_id using errcode = 'P0002';
  end if;

  if not v_old.is_current then
    raise exception 'fn.version_pipe_sku: SKU % is version %, which is not current -- version the current row',
      v_old.code, v_old.version
      using errcode = '22023';
  end if;

  v_od   := coalesce(p_od_mm,     v_old.od_mm);
  v_a    := coalesce(p_side_a_mm, v_old.side_a_mm);
  v_b    := coalesce(p_side_b_mm, v_old.side_b_mm);
  v_wall := coalesce(p_wall_mm,   v_old.wall_mm);

  -- The old row is retired, never edited. Its frozen strip_width_mm and
  -- kg_per_m stay exactly as produced, which is the entire point.
  update public.pipe_sku set is_current = false where id = p_sku_id;

  insert into public.pipe_sku (
    plant_id, code, shape, od_mm, side_a_mm, side_b_mm, wall_mm, cut_length_m,
    gauge_code, size_label_mm, size_label_inch,
    strip_width_mm, kg_per_m, is_produced, is_placeholder, price,
    version, is_current, created_by
  )
  values (
    v_old.plant_id, v_old.code, v_old.shape, v_od, v_a, v_b, v_wall,
    coalesce(p_cut_length_m, v_old.cut_length_m),
    coalesce(p_gauge_code, v_old.gauge_code), v_old.size_label_mm, v_old.size_label_inch,
    -- Recomputed for the NEW dimensions, then frozen again.
    round(calc.strip_width(v_old.shape, v_od, v_a, v_b, v_wall), 2),
    round(calc.kg_per_m(v_old.shape, v_od, v_a, v_b, v_wall), 4),
    coalesce(p_is_produced, v_old.is_produced), v_old.is_placeholder,
    coalesce(p_price, v_old.price),
    v_old.version + 1, true, util.current_actor_id()
  )
  returning id into v_new_id;

  return v_new_id;
end;
$$;

comment on function fn.version_pipe_sku(uuid, numeric, numeric, numeric, numeric, text, numeric, boolean, numeric) is
$doc$Edits a SKU by creating version+1 and retiring the old row.

DP-01 M06. The old row is set is_current = false and otherwise left untouched,
so every job card produced against it keeps the strip_width_mm and kg_per_m it
was actually made with. Derived values on the new row are recomputed from the
new dimensions by calc.* and frozen again.

Raises if the target is not the current version -- versioning a retired row
would fork history.$doc$;

grant execute on function fn.version_pipe_sku(uuid, numeric, numeric, numeric, numeric, text, numeric, boolean, numeric)
  to authenticated, service_role;

create index if not exists pipe_sku_produced_idx
  on public.pipe_sku (plant_id, is_produced)
  where is_current and is_active;
