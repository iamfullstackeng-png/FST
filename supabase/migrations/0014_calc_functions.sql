-- 0014_calc_functions.sql  --  M02, calculation engine
--
-- Every formula from SYSTEM_DESIGN §5, as IMMUTABLE Postgres functions.
-- These are the authority. src/shared/calc mirrors them in TypeScript for
-- instant UI feedback and is never authoritative -- SYSTEM_DESIGN §3,
-- "The client may duplicate it for UX, never own it."
--
-- Conventions:
--   * numeric throughout, never float -- a mass balance compared against a
--     0.5 kg epsilon cannot rest on a type that does not compare exactly
--   * NULL in any argument -> NULL out. Never coalesced to zero: a missing
--     width must not silently become a valid calculation
--   * RAISE EXCEPTION on physically impossible input, so a wrong number
--     fails loudly instead of propagating

create schema if not exists calc;

comment on schema calc is
  'The SYSTEM_DESIGN §5 formulas, one definition each. Called by triggers, views and the API alike. Not exposed via PostgREST.';

grant usage on schema calc to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Constants
-- ---------------------------------------------------------------------------

-- SYSTEM_DESIGN §5 fixes steel density at 7.85 g/cm3 in the coil-length
-- formula. It lives in a function rather than inline so that
-- steel_grade.density_override has exactly one place to land: when a grade is
-- threaded through, this becomes coalesce(grade_override, 7.85) and no formula
-- changes. Today every caller gets the default.
create or replace function calc.steel_density()
returns numeric
language sql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$ select 7.85::numeric $$;

comment on function calc.steel_density() is
  'Steel density, g/cm3. SYSTEM_DESIGN §5. Single home for the constant so steel_grade.density_override has somewhere to land without touching a formula.';

-- pi() returns double precision. A numeric literal keeps the whole engine in
-- exact decimal arithmetic, so a result never depends on binary float rounding.
create or replace function calc.pi()
returns numeric
language sql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$ select 3.14159265358979323846::numeric $$;

comment on function calc.pi() is
  'Pi as numeric. Keeps calc.* in exact decimal arithmetic rather than inheriting double-precision rounding from pg_catalog.pi().';

-- ---------------------------------------------------------------------------
-- calc.coil_length
-- ---------------------------------------------------------------------------
create or replace function calc.coil_length(
  kg           numeric,
  thickness_mm numeric,
  width_mm     numeric
)
returns numeric
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
begin
  if kg is null or thickness_mm is null or width_mm is null then
    return null;
  end if;

  if thickness_mm <= 0 then
    raise exception 'calc.coil_length: thickness must be positive, got % mm', thickness_mm
      using errcode = '22023';
  end if;
  if width_mm <= 0 then
    raise exception 'calc.coil_length: width must be positive, got % mm', width_mm
      using errcode = '22023';
  end if;
  if kg < 0 then
    raise exception 'calc.coil_length: weight cannot be negative, got % kg', kg
      using errcode = '22023';
  end if;

  return kg * 1000 / (calc.steel_density() * thickness_mm * width_mm);
end;
$$;

comment on function calc.coil_length(numeric, numeric, numeric) is
$doc$Coil length in metres from weight and section. SYSTEM_DESIGN §5:

    length_m = kg * 1000 / (7.85 * thickness_mm * width_mm)

Derived, never measured -- nobody unrolls a coil to check. Surfaced live on the
GRN screen (M07) as the operator types weight and dimensions.$doc$;

-- ---------------------------------------------------------------------------
-- calc.width_split
-- ---------------------------------------------------------------------------
create or replace function calc.width_split(
  input_kg     numeric,
  old_width_mm numeric,
  new_width_mm numeric
)
returns numeric
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
begin
  if input_kg is null or old_width_mm is null or new_width_mm is null then
    return null;
  end if;

  if old_width_mm <= 0 then
    raise exception 'calc.width_split: old width must be positive, got % mm', old_width_mm
      using errcode = '22023';
  end if;
  if new_width_mm <= 0 then
    raise exception 'calc.width_split: new width must be positive, got % mm', new_width_mm
      using errcode = '22023';
  end if;
  -- A width cut removes material. Producing something wider than the input is
  -- not a cut, it is a data-entry error, and it would create mass from nothing.
  if new_width_mm > old_width_mm then
    raise exception 'calc.width_split: cannot widen a coil -- new width % mm exceeds old width % mm',
      new_width_mm, old_width_mm
      using errcode = '22023';
  end if;
  if input_kg < 0 then
    raise exception 'calc.width_split: input weight cannot be negative, got % kg', input_kg
      using errcode = '22023';
  end if;

  return input_kg * new_width_mm / old_width_mm;
end;
$$;

comment on function calc.width_split(numeric, numeric, numeric) is
$doc$Weight of a narrower coil cut from a wider one. SYSTEM_DESIGN §5:

    output_kg = input_kg * new_width / old_width

ONE function serving BOTH the HR cutter and slitting -- SYSTEM_DESIGN §2 lists
them as the same operation at different target widths. Do not add a second.

This is EXACT, not an approximation. Thickness and length are uniform across
the coil, so mass distributes precisely by width ratio. The remainder --
input_kg minus the sum of all outputs -- is the side trim, and it is a
subtraction rather than an estimate.$doc$;

-- ---------------------------------------------------------------------------
-- calc.strip_width
-- ---------------------------------------------------------------------------
--
-- Not STRICT: a round SKU legitimately passes NULL for side_a/side_b, and a box
-- SKU passes NULL for od. STRICT would return NULL for every real call.
create or replace function calc.strip_width(
  shape      pipe_shape,
  od_mm      numeric,
  side_a_mm  numeric,
  side_b_mm  numeric,
  wall_mm    numeric
)
returns numeric
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
begin
  if shape is null or wall_mm is null then
    return null;
  end if;

  if wall_mm <= 0 then
    raise exception 'calc.strip_width: wall must be positive, got % mm', wall_mm
      using errcode = '22023';
  end if;

  if shape = 'round' then
    if od_mm is null then
      return null;
    end if;
    if od_mm <= 0 then
      raise exception 'calc.strip_width: outside diameter must be positive, got % mm', od_mm
        using errcode = '22023';
    end if;
    -- Two walls meeting at the centre leave no bore. At or past that point the
    -- formula still returns a plausible number, which is what makes it dangerous.
    if wall_mm >= od_mm / 2 then
      raise exception 'calc.strip_width: wall % mm cannot reach or exceed the radius (% mm)',
        wall_mm, od_mm / 2
        using errcode = '22023';
    end if;

    return calc.pi() * (od_mm - wall_mm);
  end if;

  -- square and rectangular share one formula
  if side_a_mm is null or side_b_mm is null then
    return null;
  end if;
  if side_a_mm <= 0 or side_b_mm <= 0 then
    raise exception 'calc.strip_width: sides must be positive, got % x % mm', side_a_mm, side_b_mm
      using errcode = '22023';
  end if;
  if wall_mm >= least(side_a_mm, side_b_mm) / 2 then
    raise exception 'calc.strip_width: wall % mm cannot reach or exceed half the shortest side (% mm)',
      wall_mm, least(side_a_mm, side_b_mm) / 2
      using errcode = '22023';
  end if;

  return 2 * (side_a_mm + side_b_mm) - 4.3 * wall_mm;
end;
$$;

comment on function calc.strip_width(pipe_shape, numeric, numeric, numeric, numeric) is
$doc$Flat strip width needed to form one pipe. SYSTEM_DESIGN §5:

    round             = pi * (od - wall)
    square/rectangle  = 2 * (a + b) - 4.3 * wall

The round case is the mean circumference -- the strip forms about the neutral
axis, so it is (od - wall), not od. The 4.3 coefficient on box sections is the
corner-forming allowance: four bends each consume material, and the constant is
empirical rather than derived.

Frozen into pipe_sku.strip_width_mm at SKU creation (M06). Historic job cards
keep the value they were produced against even if this formula is later
corrected.$doc$;

-- ---------------------------------------------------------------------------
-- calc.strips_per_coil
-- ---------------------------------------------------------------------------
create or replace function calc.strips_per_coil(
  width_mm       numeric,
  strip_width_mm numeric,
  edge_trim_mm   numeric
)
returns integer
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
begin
  if width_mm is null or strip_width_mm is null or edge_trim_mm is null then
    return null;
  end if;

  if width_mm <= 0 then
    raise exception 'calc.strips_per_coil: coil width must be positive, got % mm', width_mm
      using errcode = '22023';
  end if;
  if strip_width_mm <= 0 then
    raise exception 'calc.strips_per_coil: strip width must be positive, got % mm', strip_width_mm
      using errcode = '22023';
  end if;
  if edge_trim_mm < 0 then
    raise exception 'calc.strips_per_coil: edge trim cannot be negative, got % mm', edge_trim_mm
      using errcode = '22023';
  end if;
  if strip_width_mm > width_mm then
    raise exception 'calc.strips_per_coil: strip width % mm is wider than the coil (% mm)',
      strip_width_mm, width_mm
      using errcode = '22023';
  end if;
  -- Trimming away the entire coil is not a cut plan, it is bad configuration.
  if edge_trim_mm >= width_mm then
    raise exception 'calc.strips_per_coil: edge trim % mm consumes the whole coil width (% mm)',
      edge_trim_mm, width_mm
      using errcode = '22023';
  end if;

  return floor((width_mm - edge_trim_mm) / strip_width_mm)::integer;
end;
$$;

comment on function calc.strips_per_coil(numeric, numeric, numeric) is
$doc$How many strips fit across a coil. SYSTEM_DESIGN §5:

    floor((width - edge_trim) / strip_width)

floor, never round: a partial strip is not a strip. What is left over becomes
side trim, which calc.width_split accounts for as the remainder.

edge_trim is the unusable band at both coil edges. It comes from
balance_setting.edge_trim_mm (default 10 mm) and is editable at M18. Pickling
applies no edge trim -- no width change happens there (DP-01 M11, Q-04).$doc$;

-- ---------------------------------------------------------------------------
-- calc.kg_per_m
-- ---------------------------------------------------------------------------
create or replace function calc.kg_per_m(
  shape      pipe_shape,
  od_mm      numeric,
  side_a_mm  numeric,
  side_b_mm  numeric,
  wall_mm    numeric
)
returns numeric
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
begin
  if shape is null or wall_mm is null then
    return null;
  end if;

  if wall_mm <= 0 then
    raise exception 'calc.kg_per_m: wall must be positive, got % mm', wall_mm
      using errcode = '22023';
  end if;

  if shape = 'round' then
    if od_mm is null then
      return null;
    end if;
    if od_mm <= 0 then
      raise exception 'calc.kg_per_m: outside diameter must be positive, got % mm', od_mm
        using errcode = '22023';
    end if;
    if wall_mm >= od_mm / 2 then
      raise exception 'calc.kg_per_m: wall % mm cannot reach or exceed the radius (% mm)',
        wall_mm, od_mm / 2
        using errcode = '22023';
    end if;

    return (od_mm - wall_mm) * wall_mm * 0.02466;
  end if;

  if side_a_mm is null or side_b_mm is null then
    return null;
  end if;
  if side_a_mm <= 0 or side_b_mm <= 0 then
    raise exception 'calc.kg_per_m: sides must be positive, got % x % mm', side_a_mm, side_b_mm
      using errcode = '22023';
  end if;
  if wall_mm >= least(side_a_mm, side_b_mm) / 2 then
    raise exception 'calc.kg_per_m: wall % mm cannot reach or exceed half the shortest side (% mm)',
      wall_mm, least(side_a_mm, side_b_mm) / 2
      using errcode = '22023';
  end if;

  return 0.0157 * wall_mm * (side_a_mm + side_b_mm - 2.86 * wall_mm);
end;
$$;

comment on function calc.kg_per_m(pipe_shape, numeric, numeric, numeric, numeric) is
$doc$Finished pipe mass per metre. SYSTEM_DESIGN §5:

    round             = (od - wall) * wall * 0.02466
    square/rectangle  = 0.0157 * wall * (a + b - 2.86 * wall)

0.02466 folds pi and steel density into one constant: pi * 7.85 / 1000.
The box constants likewise absorb the corner radii.

Frozen into pipe_sku.kg_per_m at SKU creation (M06). The pipe mill counts
pieces and never weighs a bundle, so this is what converts a piece count into
the kilograms the mass balance is checked against.$doc$;

-- ---------------------------------------------------------------------------
-- calc.mill_output
-- ---------------------------------------------------------------------------
create or replace function calc.mill_output(
  pieces       integer,
  cut_length_m numeric,
  kg_per_m     numeric
)
returns numeric
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, pg_temp
as $$
begin
  if pieces is null or cut_length_m is null or kg_per_m is null then
    return null;
  end if;

  -- Zero pieces is valid: a shift that set up and produced nothing still needs
  -- a job card, and its inputs still have to balance against scrap.
  if pieces < 0 then
    raise exception 'calc.mill_output: piece count cannot be negative, got %', pieces
      using errcode = '22023';
  end if;
  if cut_length_m <= 0 then
    raise exception 'calc.mill_output: cut length must be positive, got % m', cut_length_m
      using errcode = '22023';
  end if;
  if kg_per_m <= 0 then
    raise exception 'calc.mill_output: kg per metre must be positive, got %', kg_per_m
      using errcode = '22023';
  end if;

  return pieces * cut_length_m * kg_per_m;
end;
$$;

comment on function calc.mill_output(integer, numeric, numeric) is
$doc$Finished pipe weight from a piece count. SYSTEM_DESIGN §5:

    kg = pieces * cut_length_m * kg_per_m

DP-01 M11: "Pipe mill counts pieces; it never weighs a bundle." This is the
only bridge from what the mill actually records to the kilograms the balance
rule needs. kg_per_m must be the SKU's FROZEN value, not a fresh calc.kg_per_m
call -- otherwise correcting the formula would silently restate historic
output.

Zero pieces returns zero, not an error: a job that produced nothing is a real
job card whose inputs still have to balance.$doc$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
-- Read-only maths with no table access. Triggers (M03) call these as the
-- invoking user, so the roles that write job cards must be able to execute them.
grant execute on all functions in schema calc to authenticated, service_role;
