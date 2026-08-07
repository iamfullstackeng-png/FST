-- 0019_assert_balance_guard.sql  --  M03 review follow-up
--
-- Closes the emergent-safety gap found in the M03 report.
--
-- The M03 finding was that fn.assert_balance constrains loss_kg while
-- fn.derive_outputs constrains the output weights, and that the two together
-- are what make a job card trustworthy. That was true, but it held only
-- because trg_job_card_status happened to call them in that order. Emergent
-- safety breaks the moment someone adds a second call site: a direct
-- fn.assert_balance(card_id) would sum whatever weights the client supplied
-- and report a clean balance.
--
-- This migration makes the dependency explicit rather than emergent.
-- fn.derive_outputs stamps a transaction-local token naming the card it just
-- derived, and fn.assert_balance refuses to run without it. A second call site
-- now fails loudly, with a message saying what to call instead.
--
-- Also adds the multi-plant TODO to process_setting, so it is discoverable
-- from a live database rather than only from the 0017 source file.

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

  -- Stamp the derivation token. fn.assert_balance refuses to run without it,
  -- so the two cannot drift apart when a second call site appears.
  -- Transaction-local: it does not leak past COMMIT or ROLLBACK.
  perform set_config('fn.derived_job_card', p_job_card_id::text, true);
end;
$$;

comment on function fn.derive_outputs(uuid) is
$doc$Computes every derived weight for a job card, server-side, so the client
never supplies one. DP-01 M03, M10 ("Enter two, derive the third").

Per process:
  receipt     length_m via calc.coil_length
  hr_cutter   output weights via calc.width_split; side trim = residual
  pickling    scale loss = input - output; width and thickness unchanged
  rolling     output = input - crop/reject; nothing derived as scrap
  slitting    strip weights via calc.width_split; side trim = residual
  pipe_mill   output via calc.mill_output from piece count; mill scrap = residual

WIDTH SOURCE -- the line that matters. hr_cutter and slitting read width from
the INPUT LOT, never from coil_receipt. Width changes twice in this plant, so
by slitting the coil's width is not the width on its GRN. Reading the receipt
would still return a number and every card would still balance -- the figures
would just be wrong, silently. SYSTEM_DESIGN §2, EP-01 P1-36.

Derived scrap is written with is_derived = true and can never be typed by an
operator. A negative residual raises rather than clamping to zero: outputs
exceeding inputs is mass from nowhere, not a rounding artefact.

On success this stamps the transaction-local GUC fn.derived_job_card with the
card id. fn.assert_balance requires it, so the two functions are one mechanism
by construction rather than by call ordering.$doc$;

-- ---------------------------------------------------------------------------
-- fn.assert_balance -- now refuses to run on underived weights
-- ---------------------------------------------------------------------------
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

  -- ------------------------------------------------------------------------
  -- Derivation guard
  -- ------------------------------------------------------------------------
  --
  -- Summing weights the client supplied proves nothing: an operator who types
  -- an output weight and a matching scrap weight balances perfectly and is
  -- still wrong. What makes the sum meaningful is that fn.derive_outputs has
  -- already overwritten the derived side from calc.*, so only loss_kg is left
  -- free.
  --
  -- The token is set by fn.derive_outputs and is transaction-local, so it
  -- cannot survive into a later transaction and pass by accident.
  if coalesce(current_setting('fn.derived_job_card', true), '') <> p_job_card_id::text then
    raise exception 'fn.assert_balance: job card % has not been derived in this transaction. Call fn.derive_outputs(%) first, or go through the UPDATE path that fires trg_job_card_status -- summing client-supplied weights proves nothing',
      p_job_card_id, p_job_card_id
      using errcode = '55000';
  end if;

  v_loss_given := p_loss_kg is not null or v_card.loss_kg is not null;
  v_loss_kg    := coalesce(p_loss_kg, v_card.loss_kg, 0);

  select coalesce(sum(ji.weight_kg), 0), count(*) into v_input_kg, v_input_rows
  from public.job_input ji where ji.job_card_id = p_job_card_id;

  select coalesce(sum(jo.weight_kg), 0), count(*) into v_output_kg, v_output_rows
  from public.job_output jo where jo.job_card_id = p_job_card_id;

  select coalesce(sum(se.weight_kg), 0), count(*) into v_scrap_kg, v_scrap_rows
  from public.scrap_entry se where se.job_card_id = p_job_card_id;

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

  if v_card.process_type = 'pickling' and not v_loss_given then
    raise exception 'fn.assert_balance: job card % is pickling with loss_kg NULL -- loss must be recorded, not defaulted. A null is "not measured", which is not the same as zero',
      p_job_card_id
      using errcode = '23514';
  end if;

  select ps.balance_epsilon_kg into v_epsilon
  from public.process_setting ps where ps.process_type = v_card.process_type;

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

REFUSES TO RUN ON UNDERIVED WEIGHTS. fn.derive_outputs stamps a
transaction-local token; without it this raises 55000. Summing client-supplied
weights proves nothing -- an operator who types an output weight and a matching
scrap weight balances perfectly and is still wrong. Derivation is what
overwrites the derived side from calc.*, leaving loss_kg as the only free
variable, and that is what this function actually verifies.

Safe callers:
  * trg_job_card_status, which calls derive then assert in that order
  * any code that has just called fn.derive_outputs(same_card) in the same
    transaction
Anything else is refused by construction rather than by convention.

p_loss_kg overrides the stored value. The BEFORE UPDATE trigger passes
NEW.loss_kg, because reading the table mid-update would see the OLD row and
approve a card against a figure it is in the act of changing.

Degenerate cards are refused by name, not by accident: no inputs, zero input
weight, and no output-or-scrap all balance trivially at 0 = 0 and would
otherwise be the easiest possible way to manufacture a clean job card.

A missing process_setting falls back to 0.500 rather than null -- a null
epsilon would make the comparison unknown, and unknown passes.$doc$;

-- ---------------------------------------------------------------------------
-- process_setting -- multi-plant TODO, discoverable from a live database
-- ---------------------------------------------------------------------------
-- TODO(multi-plant): re-key on (plant_id, process_type)
comment on table public.process_setting is
$doc$Per-process tuning for the balance engine. Editable from the M18 admin
screen with no deploy, exactly like tolerance_rule.

TODO(multi-plant): re-key on (plant_id, process_type). process_type is
currently the whole primary key, so these settings are global rather than
per-plant. SYSTEM_DESIGN §4 puts plant_id on every table; Phase 1 is one plant,
so nothing breaks today. Doing this after the table carries production data
needs a migration window, which is why it is recorded here rather than left to
be rediscovered.

WHAT EPSILON IS FOR: scale least-count and decimal rounding. A floor scale
reading to 0.5 kg cannot produce a balance that closes to 0.000, and the
derived weights carry a few thousandths of rounding. Epsilon absorbs that and
nothing else.

WHAT EPSILON IS NOT FOR: slack on sloppy entry. It is not a tolerance for
"close enough", and widening it is not a fix for cards that will not balance.
If a process needs epsilon above roughly 2 kg, the problem is in the process --
an uncalibrated scale, a weighing step being skipped, material leaving between
stations -- and raising this number hides exactly the signal the system exists
to surface. SYSTEM_DESIGN §1: "If a job card doesn't balance, it cannot close."$doc$;

-- ---------------------------------------------------------------------------
-- Correction to 0018: audit_log must carry no INSERT grant
-- ---------------------------------------------------------------------------
--
-- 0018 granted `select, insert` on audit_log to authenticated and service_role
-- while fixing the missing-DML-grants gap. The INSERT half was wrong, and M04's
-- audit suite is right to reject it: rows arrive only through
-- util.audit_row_change(), which is SECURITY DEFINER and writes as the owner.
--
-- A client holding INSERT could forge history. Forged history is worse than no
-- history, because it is trusted. SELECT is kept -- M04's own RLS policy
-- narrows who may read which rows.
revoke insert on public.audit_log from authenticated, service_role;
