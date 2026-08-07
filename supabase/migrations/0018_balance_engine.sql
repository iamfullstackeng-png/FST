-- 0018_balance_engine.sql  --  M03 Parts B and C, the balance & tolerance engine
--
-- SYSTEM_DESIGN §1: "The entire system is one rule applied six times --
--   input weight = output weight + scrap weight + loss weight
-- If a job card doesn't balance, it cannot close. This constraint lives in the
-- database, not the application."
--
-- Everything above this module inherits its weaknesses. The rule must hold
-- against a stale offline client, against the service role, and against
-- hand-written SQL.

create schema if not exists fn;

comment on schema fn is
  'Business rules that protect data integrity: balance, derivation, tolerance, reopen. Not exposed via PostgREST. SYSTEM_DESIGN §3.';

grant usage on schema fn to authenticated, service_role;

-- ===========================================================================
-- PART B.3 -- fn.evaluate_tolerance
-- ===========================================================================
--
-- Declared first: the status trigger calls it last, but derive_outputs has no
-- dependency on it and Postgres resolves names at run time either way.
create or replace function fn.evaluate_tolerance(
  p_process       process_type,
  p_condition_key text,
  p_actual_pct    numeric
)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_action     tolerance_action;
  v_rule_count integer;
begin
  if p_process is null or p_actual_pct is null then
    return 'ok';
  end if;

  -- Does ANY rule exist for this process? Asked separately from the band match
  -- so that "no rules configured" and "value falls outside every band" stay
  -- distinguishable -- they mean very different things.
  select count(*) into v_rule_count
  from public.tolerance_rule tr
  where tr.is_active
    and tr.process_type = p_process
    and (tr.condition_key = coalesce(p_condition_key, '*') or tr.condition_key = '*');

  if v_rule_count = 0 then
    -- Permissive, but never silent. DP-01 M03: a missing rule must be visible
    -- in the log rather than quietly waving material through.
    raise warning 'fn.evaluate_tolerance: no tolerance_rule configured for process % / condition % -- returning ok. Configure bands at M18.',
      p_process, coalesce(p_condition_key, '*');
    return 'ok';
  end if;

  -- Bands flag in BOTH directions: a value below min_pct is as suspicious as
  -- one above max_pct. A suspiciously LOW pickling loss usually means
  -- weight-out was copied from weight-in.
  --
  -- Resolution when bands overlap: highest priority wins; within a priority,
  -- the most severe action wins. tolerance_action is declared in severity
  -- order, so max() is exactly "worst verdict".
  select tr.action into v_action
  from public.tolerance_rule tr
  where tr.is_active
    and tr.process_type = p_process
    and (tr.condition_key = coalesce(p_condition_key, '*') or tr.condition_key = '*')
    and p_actual_pct >= tr.min_pct
    and p_actual_pct <= tr.max_pct
  order by tr.priority desc, tr.action desc
  limit 1;

  -- Rules exist but none contains this value -- it is off the end of every
  -- configured band, which is a flag, not a pass.
  if v_action is null then
    return 'reason_required';
  end if;

  return v_action::text;
end;
$$;

comment on function fn.evaluate_tolerance(process_type, text, numeric) is
$doc$Tolerance verdict for a measured percentage: ok | reason_required | approval_required.

Looks up tolerance_rule by process and condition_key ('*' matches any
condition). Flags BOTH directions -- below the band is as suspicious as above
it, because a suspiciously low pickling loss usually means weight-out was
copied from weight-in.

Overlap resolution: highest priority first, then most severe action.
tolerance_action is declared in severity order so max/desc means "worst".

No rule configured at all -> returns ok and RAISEs a WARNING, so a missing band
shows up in the log instead of silently permitting everything.
Rules exist but none matches -> reason_required, since the value is off the end
of every configured band.

Out of tolerance NEVER blocks recording. SYSTEM_DESIGN §8: "Never prevent an
operator from recording reality." It demands a reason code and routes to
approval. DP-01 M03.$doc$;

-- ===========================================================================
-- PART B.2 -- fn.derive_outputs
-- ===========================================================================

-- Finds the single is_derived_only scrap reason for a process. Derived scrap is
-- written by the engine and can never be picked by an operator (DP-01 M12).
create or replace function fn.derived_scrap_reason(p_process process_type, p_plant_id uuid)
returns uuid
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select sr.id
  from public.scrap_reason sr
  where sr.process_type = p_process
    and sr.plant_id = p_plant_id
    and sr.is_derived_only
    and sr.is_active
  order by sr.code
  limit 1;
$$;

comment on function fn.derived_scrap_reason(process_type, uuid) is
  'The engine-written scrap category for a process (side trim, scale loss, mill scrap). Never selectable by an operator. DP-01 M12.';

-- Writes or replaces the single derived scrap row for a job card.
create or replace function fn.upsert_derived_scrap(
  p_job_card_id uuid,
  p_process     process_type,
  p_plant_id    uuid,
  p_weight_kg   numeric
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_reason_id uuid;
begin
  v_reason_id := fn.derived_scrap_reason(p_process, p_plant_id);

  if v_reason_id is null then
    raise exception 'fn.derive_outputs: process % has no is_derived_only scrap_reason configured -- cannot record the derived residual',
      p_process
      using errcode = '23503';
  end if;

  -- Negative residual means outputs exceed inputs: mass appeared from nowhere.
  -- Clamping it to zero would let the balance close on a physical impossibility.
  if p_weight_kg < 0 then
    raise exception 'fn.derive_outputs: derived residual for job card % is negative (% kg) -- outputs exceed inputs, which is physically impossible',
      p_job_card_id, round(p_weight_kg, 3)
      using errcode = '22023';
  end if;

  delete from public.scrap_entry
  where job_card_id = p_job_card_id and is_derived;

  -- A zero residual is not written: an empty row would clutter every scrap
  -- report with nothing to say.
  if p_weight_kg > 0 then
    insert into public.scrap_entry
      (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived, note)
    values
      (p_plant_id, p_job_card_id, v_reason_id, round(p_weight_kg, 3), true,
       'Derived by fn.derive_outputs -- residual of input against accounted output');
  end if;
end;
$$;

create or replace function fn.derive_outputs(p_job_card_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_card          public.job_card%rowtype;
  v_input_kg      numeric(12,3);
  v_input_lot     public.lot%rowtype;
  v_input_count   integer;
  v_output_kg     numeric(12,3);
  v_manual_scrap  numeric(12,3);
  v_derived_kg    numeric(12,3);
  v_row           record;
begin
  select * into v_card from public.job_card where id = p_job_card_id;
  if not found then
    raise exception 'fn.derive_outputs: job card % not found', p_job_card_id
      using errcode = 'P0002';
  end if;

  select coalesce(sum(ji.weight_kg), 0), count(*)
    into v_input_kg, v_input_count
  from public.job_input ji
  where ji.job_card_id = p_job_card_id;

  select coalesce(sum(se.weight_kg), 0) into v_manual_scrap
  from public.scrap_entry se
  where se.job_card_id = p_job_card_id and not se.is_derived;

  -- -------------------------------------------------------------------------
  -- The input lot, and the width chain
  -- -------------------------------------------------------------------------
  --
  -- CRITICAL -- SYSTEM_DESIGN §2, "Width chain -- critical":
  --
  --   "Every stage must read width from ITS OWN INPUT LOT, never from the
  --    original coil record. A stale width produces wrong pipe yield figures
  --    silently, with no error raised."
  --
  -- Width changes TWICE in this plant, at the HR cutter and again at slitting.
  -- By the time a coil reaches the slitter its width is not the width on its
  -- GRN. Reading coil_receipt.width_mm here would still return a number, the
  -- arithmetic would still succeed, every job card would still balance, and
  -- every strip weight would be wrong. Nothing downstream would catch it.
  --
  -- So: v_input_lot.width_mm. Never v_input_lot -> coil_receipt -> width_mm.
  -- Test 17 in supabase/tests/balance.sql exists solely to prove this line is
  -- reading the lot, by constructing a lot whose width deliberately differs
  -- from its receipt and asserting the two produce different answers.
  if v_input_count = 1 then
    select l.* into v_input_lot
    from public.job_input ji
    join public.lot l on l.id = ji.lot_id
    where ji.job_card_id = p_job_card_id;
  end if;

  -- -------------------------------------------------------------------------
  -- Per-process derivation
  -- -------------------------------------------------------------------------
  case v_card.process_type

    -- receipt: nothing is transformed. Derive the coil's length from the
    -- weight that was actually put on the weighbridge.
    when 'receipt' then
      update public.lot l
      set length_m = calc.coil_length(l.weight_kg, l.thickness_mm, l.width_mm)
      from public.job_output jo
      where jo.job_card_id = p_job_card_id
        and l.id = jo.lot_id
        and l.thickness_mm is not null
        and l.width_mm is not null;

    -- hr_cutter and slitting: the same operation at different target widths,
    -- so they share one branch and one calc function (calc.width_split).
    -- Output weight is the width ratio of the INPUT LOT's width; side trim is
    -- whatever is left over.
    when 'hr_cutter', 'slitting' then
      if v_input_count <> 1 then
        raise exception 'fn.derive_outputs: % expects exactly one input lot, found % -- width ratio is undefined otherwise',
          v_card.process_type, v_input_count
          using errcode = '22023';
      end if;
      if v_input_lot.width_mm is null then
        raise exception 'fn.derive_outputs: input lot % has no width -- cannot derive a width split',
          v_input_lot.lot_code
          using errcode = '22023';
      end if;

      for v_row in
        select jo.id as job_output_id, l.id as lot_id, l.width_mm, l.lot_code
        from public.job_output jo
        join public.lot l on l.id = jo.lot_id
        where jo.job_card_id = p_job_card_id
      loop
        if v_row.width_mm is null then
          raise exception 'fn.derive_outputs: output lot % has no width -- cannot derive its share',
            v_row.lot_code
            using errcode = '22023';
        end if;

        -- v_input_lot.width_mm: the lot's own width, not its receipt's.
        update public.job_output
        set weight_kg = round(calc.width_split(v_input_kg, v_input_lot.width_mm, v_row.width_mm), 3)
        where id = v_row.job_output_id;

        update public.lot
        set weight_kg = round(calc.width_split(v_input_kg, v_input_lot.width_mm, v_row.width_mm), 3)
        where id = v_row.lot_id;
      end loop;

      select coalesce(sum(jo.weight_kg), 0) into v_output_kg
      from public.job_output jo where jo.job_card_id = p_job_card_id;

      -- Side trim is the residual, not an estimate. calc.width_split is exact.
      perform fn.upsert_derived_scrap(
        p_job_card_id, v_card.process_type, v_card.plant_id,
        v_input_kg - v_output_kg - v_manual_scrap
      );

    -- pickling: weight only. SYSTEM_DESIGN §2 -- no width change, no edge trim.
    -- Output is WEIGHED, not derived; the scale loss is the residual.
    when 'pickling' then
      select coalesce(sum(jo.weight_kg), 0) into v_output_kg
      from public.job_output jo where jo.job_card_id = p_job_card_id;

      -- The pickled coil keeps its width and thickness; only mass changes.
      update public.lot l
      set width_mm     = coalesce(l.width_mm, v_input_lot.width_mm),
          thickness_mm = coalesce(l.thickness_mm, v_input_lot.thickness_mm)
      from public.job_output jo
      where jo.job_card_id = p_job_card_id and l.id = jo.lot_id;

      perform fn.upsert_derived_scrap(
        p_job_card_id, 'pickling', v_card.plant_id,
        v_input_kg - v_output_kg - v_manual_scrap
      );

    -- rolling: thickness changes. Crop and reject are weighed and entered by
    -- hand, so the output is simply what is left. Nothing is derived as scrap.
    --
    -- SYSTEM_DESIGN §2: "Rolling | Thickness | Derived = in - crop".
    -- loss_kg is deliberately NOT subtracted here. Folding it into the output
    -- would make the balance equation close for any loss the client cared to
    -- send, since output would absorb it. Leaving it out means a rolling card
    -- carrying an unexplained loss fails assert_balance, which is the point:
    -- at rolling every kilogram is either output or weighed scrap.
    when 'rolling' then
      update public.job_output jo
      set weight_kg = round(v_input_kg - v_manual_scrap, 3)
      where jo.job_card_id = p_job_card_id;

      update public.lot l
      set weight_kg = round(v_input_kg - v_manual_scrap, 3)
      from public.job_output jo
      where jo.job_card_id = p_job_card_id and l.id = jo.lot_id;

    -- pipe_mill: counts pieces, never weighs a bundle (DP-01 M11). Output kg
    -- comes from the piece count through the SKU's FROZEN kg_per_m -- not a
    -- fresh calc.kg_per_m call, which would restate history if the formula were
    -- ever corrected.
    when 'pipe_mill' then
      for v_row in
        select po.id as production_output_id, po.piece_count,
               po.bundle_lot_id, s.cut_length_m, s.kg_per_m, s.code as sku_code
        from public.production_output po
        join public.pipe_sku s on s.id = po.sku_id
        where po.job_card_id = p_job_card_id
      loop
        update public.production_output
        set weight_kg = round(
              calc.mill_output(v_row.piece_count, v_row.cut_length_m, v_row.kg_per_m), 3)
        where id = v_row.production_output_id;

        update public.lot
        set weight_kg = round(
              calc.mill_output(v_row.piece_count, v_row.cut_length_m, v_row.kg_per_m), 3),
            piece_count = v_row.piece_count
        where id = v_row.bundle_lot_id;

        update public.job_output
        set weight_kg = round(
              calc.mill_output(v_row.piece_count, v_row.cut_length_m, v_row.kg_per_m), 3)
        where job_card_id = p_job_card_id and lot_id = v_row.bundle_lot_id;
      end loop;

      select coalesce(sum(jo.weight_kg), 0) into v_output_kg
      from public.job_output jo where jo.job_card_id = p_job_card_id;

      perform fn.upsert_derived_scrap(
        p_job_card_id, 'pipe_mill', v_card.plant_id,
        v_input_kg - v_output_kg - v_manual_scrap
      );

  end case;
end;
$$;

comment on function fn.derive_outputs(uuid) is
$doc$Computes every derived weight for a job card, server-side, so the client
never supplies one. DP-01 M03, M10 ("Enter two, derive the third").

Per process:
  receipt     length_m via calc.coil_length
  hr_cutter   output weights via calc.width_split; side trim = residual
  pickling    scale loss = input - output; width and thickness unchanged
  rolling     output = input - crop/reject - loss; nothing derived as scrap
  slitting    strip weights via calc.width_split; side trim = residual
  pipe_mill   output via calc.mill_output from piece count; mill scrap = residual

WIDTH SOURCE -- the line that matters. hr_cutter and slitting read width from
the INPUT LOT, never from coil_receipt. Width changes twice in this plant, so
by slitting the coil's width is not the width on its GRN. Reading the receipt
would still return a number and every card would still balance -- the figures
would just be wrong, silently. SYSTEM_DESIGN §2, EP-01 P1-36.

Derived scrap is written with is_derived = true and can never be typed by an
operator. A negative residual raises rather than clamping to zero: outputs
exceeding inputs is mass from nowhere, not a rounding artefact.$doc$;

-- ===========================================================================
-- PART B.1 -- fn.assert_balance
-- ===========================================================================
create or replace function fn.assert_balance(
  p_job_card_id uuid,
  p_loss_kg     numeric default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_card         public.job_card%rowtype;
  v_input_kg     numeric(12,3);
  v_output_kg    numeric(12,3);
  v_scrap_kg     numeric(12,3);
  v_loss_kg      numeric(12,3);
  v_input_rows   integer;
  v_output_rows  integer;
  v_scrap_rows   integer;
  v_epsilon      numeric(8,3);
  v_expected     numeric(12,3);
  v_imbalance    numeric(12,3);
  v_loss_given   boolean;
begin
  select * into v_card from public.job_card where id = p_job_card_id;
  if not found then
    raise exception 'fn.assert_balance: job card % not found', p_job_card_id
      using errcode = 'P0002';
  end if;

  -- p_loss_kg is how the BEFORE UPDATE trigger passes NEW.loss_kg. Reading the
  -- table here would see the OLD row, so a card could be approved against a
  -- loss figure it is in the act of changing.
  v_loss_given := p_loss_kg is not null or v_card.loss_kg is not null;
  v_loss_kg    := coalesce(p_loss_kg, v_card.loss_kg, 0);

  select coalesce(sum(ji.weight_kg), 0), count(*) into v_input_kg, v_input_rows
  from public.job_input ji where ji.job_card_id = p_job_card_id;

  select coalesce(sum(jo.weight_kg), 0), count(*) into v_output_kg, v_output_rows
  from public.job_output jo where jo.job_card_id = p_job_card_id;

  select coalesce(sum(se.weight_kg), 0), count(*) into v_scrap_kg, v_scrap_rows
  from public.scrap_entry se where se.job_card_id = p_job_card_id;

  -- -------------------------------------------------------------------------
  -- Degenerate cards -- raised explicitly, not caught by accident
  -- -------------------------------------------------------------------------
  --
  -- Without these, a card with nothing on it balances trivially (0 = 0) and
  -- sails through to approved. That is the easiest way to manufacture a clean
  -- job card, so each is named and refused.
  if v_input_rows = 0 then
    raise exception 'fn.assert_balance: job card % has no input -- a job card that consumed nothing cannot be approved',
      p_job_card_id
      using errcode = '23514';
  end if;

  if v_input_kg <= 0 then
    raise exception 'fn.assert_balance: job card % has zero input weight -- nothing was consumed',
      p_job_card_id
      using errcode = '23514';
  end if;

  if v_output_rows = 0 and v_scrap_rows = 0 then
    raise exception 'fn.assert_balance: job card % has neither output nor scrap -- % kg of steel entered and nothing came out',
      p_job_card_id, round(v_input_kg, 3)
      using errcode = '23514';
  end if;

  -- Pickling exists to measure loss. A null loss there is an operator who never
  -- recorded it, which is a different thing from a measured zero -- and 0.000
  -- unaccounted on an acid bath is not a credible reading.
  if v_card.process_type = 'pickling' and not v_loss_given then
    raise exception 'fn.assert_balance: job card % is pickling with loss_kg NULL -- loss must be recorded, not defaulted. A null is "not measured", which is not the same as zero',
      p_job_card_id
      using errcode = '23514';
  end if;

  -- -------------------------------------------------------------------------
  -- The rule -- SYSTEM_DESIGN §1
  -- -------------------------------------------------------------------------
  select ps.balance_epsilon_kg into v_epsilon
  from public.process_setting ps where ps.process_type = v_card.process_type;

  -- A missing setting must not mean "no limit". Fall back to the documented
  -- default rather than letting epsilon default to null and the comparison to
  -- unknown, which would pass everything.
  v_epsilon := coalesce(v_epsilon, 0.500);

  v_expected  := v_output_kg + v_scrap_kg + v_loss_kg;
  v_imbalance := v_input_kg - v_expected;

  if abs(v_imbalance) > v_epsilon then
    raise exception
      'fn.assert_balance: job card % does not balance. in % kg = out % kg + scrap % kg + loss % kg (= % kg). Imbalance % kg (%), epsilon % kg',
      p_job_card_id,
      round(v_input_kg, 3),
      round(v_output_kg, 3),
      round(v_scrap_kg, 3),
      round(v_loss_kg, 3),
      round(v_expected, 3),
      round(v_imbalance, 3),
      case when v_imbalance > 0 then 'output side short' else 'output side over' end,
      v_epsilon
      using errcode = '23514';
  end if;
end;
$$;

comment on function fn.assert_balance(uuid, numeric) is
$doc$Enforces SYSTEM_DESIGN §1, the one rule the whole system rests on:

    sum(job_input) = sum(job_output) + sum(scrap_entry) + job_card.loss_kg

compared within process_setting.balance_epsilon_kg. Raises 23514 on failure
with both sides, the signed imbalance and the epsilon in the message, plus
which side is short -- a supervisor reading the log should not need a query
tool to see what happened.

p_loss_kg overrides the stored value. The BEFORE UPDATE trigger passes
NEW.loss_kg, because reading the table mid-update would see the OLD row and
approve a card against a figure it is in the act of changing.

Degenerate cards are refused by name, not by accident: no inputs, zero input
weight, and no output-or-scrap all balance trivially at 0 = 0 and would
otherwise be the easiest possible way to manufacture a clean job card.

A missing process_setting falls back to 0.500 rather than null -- a null
epsilon would make the comparison unknown, and unknown passes.

HOW THIS INTERACTS WITH fn.derive_outputs -- read before changing either.

derive_outputs writes the physical residual (side trim, scale loss, mill scrap)
as derived scrap. That is deliberate: DP-01 M10, "Enter two, derive the third.
The engine never accepts input, output and scrap together -- one is always
computed and locked, so the balance cannot be satisfied by fudging."

The consequence is that after derivation the scrap side already accounts for
everything the physics explains, so loss_kg is the one free variable left. A
card balances exactly when loss_kg is consistent with the weights, and fails
when a client sends a loss figure the weights do not support. That is where
this function bites, along with negative residuals (mass from nowhere) and the
degenerate cards above.

What stops an operator inventing an output weight is therefore derivation, not
this function -- derive_outputs overwrites client-supplied weights before this
ever runs. The two are one mechanism and the trigger always calls them in that
order. Skipping derivation would leave this check verifying numbers the client
chose.$doc$;

-- ===========================================================================
-- PART C -- the status trigger
-- ===========================================================================

-- Percentage loss for the tolerance check, and the condition key that selects
-- the band. For pickling the key is the rust condition recorded at GRN, which
-- is a prediction of how much scale there is to dissolve.
create or replace function fn.job_card_loss_pct(p_job_card_id uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_input_kg  numeric(12,3);
  v_output_kg numeric(12,3);
begin
  select coalesce(sum(ji.weight_kg), 0) into v_input_kg
  from public.job_input ji where ji.job_card_id = p_job_card_id;

  if v_input_kg is null or v_input_kg <= 0 then
    return null;
  end if;

  select coalesce(sum(jo.weight_kg), 0) into v_output_kg
  from public.job_output jo where jo.job_card_id = p_job_card_id;

  return (v_input_kg - v_output_kg) / v_input_kg * 100;
end;
$$;

comment on function fn.job_card_loss_pct(uuid) is
  'Loss as a percentage of input, for fn.evaluate_tolerance. DP-01 M03.';

create or replace function fn.job_card_condition_key(p_job_card_id uuid)
returns text
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_process process_type;
  v_rust    rust_condition;
begin
  select jc.process_type into v_process
  from public.job_card jc where jc.id = p_job_card_id;

  -- Only pickling bands are condition-dependent. DP-01 M11: "Tolerance band
  -- selected by the rust condition recorded at M07."
  if v_process is distinct from 'pickling' then
    return '*';
  end if;

  -- Walk the genealogy from the input lot up to its root coil, which is the
  -- only lot carrying a receipt. A pickling input is usually a child of the
  -- HR cutter, so its own coil_receipt_id is null by the 0013 XOR constraint.
  with recursive ancestry as (
    select l.id, l.parent_lot_id, l.coil_receipt_id
    from public.job_input ji
    join public.lot l on l.id = ji.lot_id
    where ji.job_card_id = p_job_card_id
    union all
    select p.id, p.parent_lot_id, p.coil_receipt_id
    from ancestry a
    join public.lot p on p.id = a.parent_lot_id
  )
  select cr.rust_condition into v_rust
  from ancestry a
  join public.coil_receipt cr on cr.id = a.coil_receipt_id
  limit 1;

  return coalesce(v_rust::text, '*');
end;
$$;

comment on function fn.job_card_condition_key(uuid) is
  'Selects the tolerance band. For pickling this walks lot genealogy to the root coil''s rust_condition, since the pickling input is usually a child lot with no receipt of its own. DP-01 M11.';

-- ---------------------------------------------------------------------------
-- The reopen path -- the ONLY route from approved back to editable
-- ---------------------------------------------------------------------------
create or replace function fn.reopen_job_card(p_job_card_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_card  public.job_card%rowtype;
  v_role  user_role;
  v_actor uuid := util.current_actor_id();
begin
  if p_reason is null or length(btrim(p_reason)) = 0 then
    raise exception 'fn.reopen_job_card: a reason is required -- reopening an approved card without one leaves an unexplained gap in the audit trail'
      using errcode = '22023';
  end if;

  select * into v_card from public.job_card where id = p_job_card_id;
  if not found then
    raise exception 'fn.reopen_job_card: job card % not found', p_job_card_id
      using errcode = 'P0002';
  end if;

  if v_card.status <> 'approved' then
    raise exception 'fn.reopen_job_card: job card % is %, not approved -- there is nothing to reopen',
      p_job_card_id, v_card.status
      using errcode = '22023';
  end if;

  -- Supervisor or above. SECURITY DEFINER means this runs with the owner's
  -- rights, so the role check has to be explicit -- RLS will not do it here.
  v_role := authz.user_role();
  if v_role is null or v_role not in ('supervisor', 'office', 'owner') then
    raise exception 'fn.reopen_job_card: role % may not reopen an approved job card -- supervisor or above only',
      coalesce(v_role::text, 'unauthenticated')
      using errcode = '42501';
  end if;
  if v_role = 'owner' then
    raise exception 'fn.reopen_job_card: owner is read-only by design (SYSTEM_DESIGN §6) and may not reopen job cards'
      using errcode = '42501';
  end if;

  -- The audit row is written BEFORE the status changes, so the reason survives
  -- even if what follows fails. audit_log is append-only by rule.
  insert into public.audit_log
    (table_name, record_id, field_name, old_value, new_value,
     operation, actor_id, device_id, plant_id)
  values
    ('job_card', p_job_card_id, 'reopen_reason', v_card.status::text, p_reason,
     'UPDATE', v_actor, util.current_device_id(), v_card.plant_id);

  -- Transaction-local token naming this exact card. trg_job_card_immutable
  -- checks for it; nothing else sets it.
  perform set_config('fn.reopen_job_card_id', p_job_card_id::text, true);

  update public.job_card
  set status         = 'pending_approval',
      approved_by    = null,
      approved_at    = null,
      rejection_note = null
  where id = p_job_card_id;

  perform set_config('fn.reopen_job_card_id', '', true);
end;
$$;

comment on function fn.reopen_job_card(uuid, text) is
$doc$The ONLY documented route from approved back to editable. DP-01 M03, M14.

Writes the reason to audit_log first, then returns the card to
pending_approval and clears the approval. Requires supervisor or office --
owner is read-only by design (SYSTEM_DESIGN §6). Raises if the card is not
approved.

Sets a transaction-local GUC naming the specific card, which
trg_job_card_immutable requires before it will allow an approved row to change.
Nothing else sets that GUC, so every other path to editing an approved card
raises.$doc$;

-- ---------------------------------------------------------------------------
-- Approved cards are immutable
-- ---------------------------------------------------------------------------
create or replace function fn.guard_job_card_immutable()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if OLD.status <> 'approved' then
    return NEW;
  end if;

  -- Only fn.reopen_job_card sets this, transaction-locally, for one card id.
  if coalesce(current_setting('fn.reopen_job_card_id', true), '') = OLD.id::text then
    if NEW.status <> 'pending_approval' then
      raise exception 'fn.reopen_job_card: a reopened card must return to pending_approval, not %', NEW.status
        using errcode = '23514';
    end if;
    return NEW;
  end if;

  raise exception 'job card % is approved and immutable. Use fn.reopen_job_card(id, reason), which records the reason in audit_log and returns the card to pending_approval',
    OLD.id
    using errcode = '42501';
end;
$$;

comment on function fn.guard_job_card_immutable() is
  'Blocks every UPDATE on an approved job card except the one fn.reopen_job_card performs. DP-01 M03.';

drop trigger if exists trg_job_card_immutable on public.job_card;
create trigger trg_job_card_immutable
  before update on public.job_card
  for each row
  execute function fn.guard_job_card_immutable();

-- Children of an approved card are frozen too. Without this, "approved is
-- immutable" would be false: the card's own row would be locked while a scrap
-- row could still be deleted underneath it, breaking a balance that has already
-- been certified. This answers M03 test 6 with "fails" rather than "re-checks".
create or replace function fn.guard_child_of_approved()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_card_id uuid;
  v_status  job_card_status;
begin
  v_card_id := case TG_OP when 'DELETE' then OLD.job_card_id else NEW.job_card_id end;

  select jc.status into v_status from public.job_card jc where jc.id = v_card_id;

  if v_status = 'approved'
     and coalesce(current_setting('fn.reopen_job_card_id', true), '') <> v_card_id::text then
    raise exception '% on %.% is blocked: job card % is approved and its weights are certified. Reopen it with fn.reopen_job_card(id, reason) first',
      TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME, v_card_id
      using errcode = '42501';
  end if;

  return case TG_OP when 'DELETE' then OLD else NEW end;
end;
$$;

comment on function fn.guard_child_of_approved() is
  'Freezes job_input, job_output, scrap_entry, quality_check and production_output once their job card is approved. Answers DP-01 M03 test 6: the delete FAILS. DP-01 M03.';

do $$
declare
  t text;
begin
  foreach t in array array['job_input','job_output','scrap_entry','quality_check','production_output']
  loop
    execute format('drop trigger if exists trg_frozen_when_approved on public.%I', t);
    execute format(
      'create trigger trg_frozen_when_approved
         before insert or update or delete on public.%I
         for each row execute function fn.guard_child_of_approved()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- The status trigger itself
-- ---------------------------------------------------------------------------
create or replace function fn.job_card_status_gate()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_verdict   text;
  v_loss_pct  numeric;
  v_condition text;
begin
  -- Only the transitions into review or approval are gated. Draft edits and
  -- rejections stay free: SYSTEM_DESIGN §8, "Never prevent an operator from
  -- recording reality."
  if NEW.status not in ('pending_approval', 'approved') then
    return NEW;
  end if;
  if OLD.status = NEW.status then
    return NEW;
  end if;

  -- 1. Derive, so the client never supplies a weight it could have fudged.
  perform fn.derive_outputs(NEW.id);

  -- 2. Balance. NEW.loss_kg is passed explicitly -- in a BEFORE trigger the
  --    stored row still holds the OLD value.
  perform fn.assert_balance(NEW.id, NEW.loss_kg);

  -- 3. Tolerance. Runs in the same trigger so a client cannot skip it.
  v_loss_pct  := fn.job_card_loss_pct(NEW.id);
  v_condition := fn.job_card_condition_key(NEW.id);
  v_verdict   := fn.evaluate_tolerance(NEW.process_type, v_condition, v_loss_pct);

  -- Out of tolerance does not block the record. It routes it to a supervisor,
  -- regardless of what the caller asked for.
  if v_verdict = 'approval_required' and NEW.status = 'approved' then
    raise notice 'job card %: loss %%% on condition % requires approval -- forcing status to pending_approval',
      NEW.id, round(v_loss_pct, 3), v_condition;
    NEW.status      := 'pending_approval';
    NEW.approved_by := null;
    NEW.approved_at := null;
  end if;

  return NEW;
end;
$$;

comment on function fn.job_card_status_gate() is
$doc$BEFORE UPDATE gate on the transition to pending_approval or approved.
DP-01 M03, in this order:

  1. fn.derive_outputs   -- server computes every derived weight
  2. fn.assert_balance   -- SYSTEM_DESIGN §1, the one rule
  3. fn.evaluate_tolerance -- approval_required forces pending_approval,
                              whatever the caller asked for

Runs as a trigger rather than in application code so an offline client on a
stale build cannot skip it, and so it fires for direct SQL and the service role
alike. service_role cannot disable it -- ALTER TABLE ... DISABLE TRIGGER
requires table ownership, which service_role does not have.

Being out of tolerance never blocks the write. It demands a reason code and
routes to approval: SYSTEM_DESIGN §8, "Never prevent an operator from recording
reality."$doc$;

-- Ordering matters. Postgres fires BEFORE ROW triggers in name order, and
-- trg_job_card_immutable must run first so an approved card is refused before
-- the gate does any derivation work on it. 'a_' and 'b_' prefixes would be
-- clearer still, but these names are fixed by DP-01; 'trg_job_card_immutable'
-- sorts before 'trg_job_card_status' already.
drop trigger if exists trg_job_card_status on public.job_card;
create trigger trg_job_card_status
  before update on public.job_card
  for each row
  execute function fn.job_card_status_gate();

grant execute on all functions in schema fn to authenticated, service_role;

-- ===========================================================================
-- Base table grants
-- ===========================================================================
--
-- Supabase's default privileges gave anon/authenticated/service_role only
-- TRUNCATE, REFERENCES and TRIGGER on the tables these migrations created --
-- no SELECT, INSERT, UPDATE or DELETE. Nothing could read or write them.
--
-- This matters to M03 specifically, not just to the application: without DML
-- grants, the "service_role cannot approve an unbalanced card" test passes with
-- "permission denied for table job_card" rather than with the balance error.
-- That is a false pass -- it proves the role has no access, not that the gate
-- holds. Granting DML makes service_role genuinely able to try, so the trigger
-- is what refuses it.
--
-- RLS is the access boundary for `authenticated` (SYSTEM_DESIGN §6) and the
-- policies live in M04. service_role has BYPASSRLS, which is exactly why the
-- balance rule is a trigger and not a policy.
--
-- anon gets nothing: there is no unauthenticated surface in this system.
grant select, insert, update, delete on
  public.supplier, public.steel_grade, public.pipe_sku, public.scrap_reason,
  public.tolerance_rule, public.process_setting, public.coil_receipt, public.lot,
  public.job_card, public.job_input, public.job_output, public.scrap_entry,
  public.quality_check, public.production_output
to authenticated, service_role;

grant select, insert, update, delete on
  public.plant, public.shift, public.machine, public.worker
to authenticated, service_role;

-- audit_log is append-only by rule (0004). No DELETE or UPDATE is granted even
-- so -- two independent barriers rather than one.
grant select, insert on public.audit_log to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
