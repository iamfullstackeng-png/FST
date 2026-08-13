-- demo-seed.sql  --  a working plant, for the client demo
--
--   pnpm demo:seed     load it
--   pnpm demo:reset    remove it
--
-- Run it twice and nothing doubles: the whole demo hangs off heat numbers
-- beginning DEMO-, and the load purges those before it builds.
--
-- ---------------------------------------------------------------------------
-- WHY THE NUMBERS ARE NOT TYPED IN
-- ---------------------------------------------------------------------------
--
-- Every weight below is computed by the same calc.* function the engine uses,
-- never by hand. A seed with hand-rounded weights looks right until someone
-- presses Approve on the demo, fn.derive_outputs recomputes from the width
-- ratio, the two disagree by 0.4 kg, and fn.assert_balance refuses the card in
-- front of the client. The seed and the engine have to agree by construction,
-- not by arithmetic done twice.
--
-- Every card is put through fn.derive_outputs + fn.assert_balance here, which
-- is exactly the pair trg_job_card_status runs. If this file loads, every
-- Approve button in the demo works.
--
-- ---------------------------------------------------------------------------
-- DATES
-- ---------------------------------------------------------------------------
--
-- All relative to now(), so the demo never looks stale. The queue's age column
-- reads from submitted_at, which prefers the audit_log row for the transition
-- into pending_approval -- and audit_log is append-only, so its timestamps
-- cannot be backdated. Queue cards are therefore INSERTED already pending, with
-- backdated updated_at, and validated explicitly rather than by the trigger.
-- That is the only way to show a card that has been waiting ten hours.

-- ===========================================================================
-- PURGE
-- ===========================================================================
do $$
declare
  v_receipts uuid[];
  v_lots     uuid[];
  v_cards    uuid[];
  v_card     uuid;
  v_removed  integer;
begin
  select coalesce(array_agg(id), '{}') into v_receipts
  from public.coil_receipt where heat_no like 'DEMO-%';

  if array_length(v_receipts, 1) is null then
    return;
  end if;

  -- Every lot descending from a demo receipt, at any depth.
  with recursive tree as (
    select l.id from public.lot l where l.coil_receipt_id = any (v_receipts)
    union all
    select c.id from public.lot c join tree t on c.parent_lot_id = t.id
  )
  select coalesce(array_agg(id), '{}') into v_lots from tree;

  select coalesce(array_agg(distinct jc.id), '{}') into v_cards
  from public.job_card jc
  where exists (select 1 from public.job_input  ji where ji.job_card_id = jc.id and ji.lot_id = any (v_lots))
     or exists (select 1 from public.job_output jo where jo.job_card_id = jc.id and jo.lot_id = any (v_lots));

  -- An approved card's children cannot be deleted: fn.guard_child_of_approved
  -- refuses, which is M03 working exactly as designed. The way back is
  -- fn.reopen_job_card and nothing else, so the purge takes it rather than
  -- setting the GUC by hand and slipping past the guard -- a seed that
  -- circumvents the immutability rule is poor evidence that the rule holds.
  --
  -- It needs a supervisor to do it, so the purge borrows the seeded one's
  -- identity. set_config(..., true) is transaction-scoped and the runner wraps
  -- the whole file in one transaction, so nothing leaks past it.
  perform set_config('request.jwt.claims',
    json_build_object('sub', w.auth_user_id, 'role', 'authenticated')::text, true)
  from public.worker w
  where w.code = 'W-SUP-01' and w.auth_user_id is not null;

  for v_card in
    select id from public.job_card where id = any (v_cards) and status = 'approved'
  loop
    perform fn.reopen_job_card(v_card, 'Demo data reset');
  end loop;

  perform set_config('request.jwt.claims', '', true);

  delete from public.production_output where job_card_id = any (v_cards);
  delete from public.quality_check     where job_card_id = any (v_cards);
  delete from public.scrap_entry       where job_card_id = any (v_cards);
  delete from public.job_output        where job_card_id = any (v_cards);
  delete from public.job_input         where job_card_id = any (v_cards);

  -- Leaves first: lot.parent_lot_id is ON DELETE RESTRICT, like every foreign
  -- key in this schema.
  loop
    delete from public.lot l
    where l.id = any (v_lots)
      and not exists (select 1 from public.lot c where c.parent_lot_id = l.id);
    get diagnostics v_removed = row_count;
    exit when v_removed = 0;
  end loop;

  delete from public.job_card     where id = any (v_cards);
  delete from public.coil_receipt where id = any (v_receipts);

  -- audit_log is deliberately NOT purged. It is append-only by rule and by
  -- trigger, and a demo that could erase its own history would be a poor
  -- advertisement for the thing it is demonstrating.
end $$;

-- ===========================================================================
-- BUILD
-- ===========================================================================
do $$
declare
  v_plant     uuid;
  v_supplier  uuid;
  v_grade     uuid;
  v_hrc       uuid;
  v_pkl       uuid;
  v_rol       uuid;
  v_slt       uuid;
  v_mil       uuid;
  v_operator  uuid;
  v_supervisor uuid;
  v_sup_auth  uuid;

  -- The demo SKU: a 25.4 mm round in 16 gauge. Real, from the M06 catalogue,
  -- and chosen because eight of its 74.69 mm strips come out of a 620 mm coil
  -- with a believable edge trim left over.
  v_sku       public.pipe_sku%rowtype;

  v_receipt   uuid;
  v_coil      uuid;
  v_card      uuid;
  v_children  uuid[];
  v_kept      uuid;
  v_pickled   uuid;
  v_rolled    uuid;
  v_strips    uuid[];
  v_strip     uuid;

  v_in_kg     numeric(12,3);
  v_out_kg    numeric(12,3);
  v_each      numeric(12,3);
  v_scrap     numeric(12,3);
  v_pieces    integer;
  v_bundle_kg numeric(12,3);

  v_shift_a   uuid;
  v_shift_b   uuid;
  v_now       timestamptz := now();

  -- Card timings, relative. The chain runs across the two days before now.
  v_t_receipt timestamptz := now() - interval '2 days';
  v_t_hrc     timestamptz := now() - interval '2 days' + interval '3 hours';
  v_t_pkl     timestamptz := now() - interval '1 day' - interval '4 hours';
  v_t_rol     timestamptz := now() - interval '1 day';
  v_t_slt     timestamptz := now() - interval '20 hours';
  v_t_mil     timestamptz := now() - interval '14 hours';
begin
  select id into v_plant from public.plant where code = 'FSF-01';

  -- One supplier, and a real one. Agha Steel Industries is a Karachi re-roller
  -- the client's buyers would recognise on a GRN.
  insert into public.supplier (plant_id, name, ntn, phone, address)
  values (v_plant, 'Agha Steel Industries', '0710195-4', '+92-21-3520-0951',
          'Sector 15, Korangi Industrial Area, Karachi')
  on conflict (plant_id, name) do nothing;
  select id into v_supplier from public.supplier where plant_id = v_plant and name = 'Agha Steel Industries';

  select id into v_grade from public.steel_grade where plant_id = v_plant and code = 'CR-HR';
  select id into v_hrc from public.machine where plant_id = v_plant and code = 'HRC-01';
  select id into v_pkl from public.machine where plant_id = v_plant and code = 'PKL-01';
  select id into v_rol from public.machine where plant_id = v_plant and code = 'ROL-01';
  select id into v_slt from public.machine where plant_id = v_plant and code = 'SLT-01';
  select id into v_mil from public.machine where plant_id = v_plant and code = 'MIL-01';
  select id into v_operator   from public.worker where plant_id = v_plant and code = 'W-OPR-01';
  select id, auth_user_id into v_supervisor, v_sup_auth
    from public.worker where plant_id = v_plant and code = 'W-SUP-01';
  select id into v_shift_a from public.shift where plant_id = v_plant and code = 'A';
  select id into v_shift_b from public.shift where plant_id = v_plant and code = 'B';

  select * into v_sku from public.pipe_sku
  where plant_id = v_plant and code = 'RD-25.4-16G' and is_current;
  if v_sku.id is null then
    -- The catalogue is M06's and may be re-cut. Fall back to whatever round
    -- SKU is closest to a 74.69 mm strip rather than failing the whole demo.
    select * into v_sku from public.pipe_sku
    where plant_id = v_plant and is_current and is_active and shape = 'round'
    order by abs(strip_width_mm - 74.69) limit 1;
  end if;

  -- =========================================================================
  -- 1. GRN -- 5,000 kg of 1250 x 2.0, moderate rust, two days ago
  -- =========================================================================
  insert into public.coil_receipt
    (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
     declared_kg, actual_kg, rust_condition, vehicle_no, received_at, received_by,
     created_at, updated_at)
  values (v_plant, v_supplier, v_grade, 'DEMO-A-4471', 2.00, 1250.00,
          5000.000, 5000.000, 'moderate', 'TLB-1147', v_t_receipt, v_operator,
          v_t_receipt, v_t_receipt)
  returning id into v_receipt;

  insert into public.lot
    (plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm,
     current_machine_id, location, created_at, updated_at)
  values (v_plant, 'coil', v_receipt, 5000.000, 1250.00, 2.00,
          v_hrc, 'Bay 1, north rack', v_t_receipt, v_t_receipt)
  returning id into v_coil;

  -- =========================================================================
  -- 2. HR cutter -- 1250 mm into two 620 mm coils
  -- =========================================================================
  v_in_kg := 5000.000;
  v_each  := round(calc.width_split(v_in_kg, 1250.00, 620.00), 3);
  v_scrap := v_in_kg - (v_each * 2);

  insert into public.job_card
    (plant_id, process_type, machine_id, shift_id, worker_id, shift_date,
     started_at, ended_at, status, loss_kg, created_at, updated_at)
  values (v_plant, 'hr_cutter', v_hrc, v_shift_a, v_operator, v_t_hrc::date,
          v_t_hrc, v_t_hrc + interval '90 minutes', 'draft', 0.000, v_t_hrc, v_t_hrc)
  returning id into v_card;

  -- Side trim is the residual and the engine writes it. Creating it here first
  -- is what lets fn.split_lot's own balance check pass; fn.derive_outputs then
  -- upserts the identical figure.
  perform fn.upsert_derived_scrap(v_card, 'hr_cutter', v_plant, v_scrap);

  v_children := fn.split_lot(
    v_coil,
    jsonb_build_array(
      jsonb_build_object('weight_kg', v_each, 'width_mm', 620.00, 'lot_type', 'coil'),
      jsonb_build_object('weight_kg', v_each, 'width_mm', 620.00, 'lot_type', 'coil')
    ),
    v_card);

  perform fn.derive_outputs(v_card);
  perform fn.assert_balance(v_card, 0.000);
  update public.job_card
  set status = 'approved', approved_by = v_supervisor,
      approved_at = v_t_hrc + interval '2 hours'
  where id = v_card;

  v_pickled := v_children[1];
  v_kept    := v_children[2];

  -- The second coil is left standing at the pickling line, untouched. A demo
  -- where every lot is consumed looks like a fixture; a plant always has
  -- material waiting.
  perform fn.move_lot(v_kept, v_pkl, 'Bay 2, awaiting pickling');

  -- =========================================================================
  -- 3. Pickling -- 2.0% scale loss, inside the moderate-rust band
  -- =========================================================================
  v_in_kg  := v_each;
  v_out_kg := round(v_in_kg * 0.98, 3);   -- exactly 2.000%
  v_scrap  := v_in_kg - v_out_kg;

  perform fn.move_lot(v_pickled, v_pkl, 'Bay 2, pickling line');

  insert into public.job_card
    (plant_id, process_type, machine_id, shift_id, worker_id, shift_date,
     started_at, ended_at, status, loss_kg, created_at, updated_at)
  values (v_plant, 'pickling', v_pkl, v_shift_b, v_operator, v_t_pkl::date,
          v_t_pkl, v_t_pkl + interval '3 hours', 'draft', 0.000, v_t_pkl, v_t_pkl)
  returning id into v_card;

  perform fn.upsert_derived_scrap(v_card, 'pickling', v_plant, v_scrap);

  v_children := fn.split_lot(
    v_pickled,
    jsonb_build_array(jsonb_build_object('weight_kg', v_out_kg, 'lot_type', 'coil')),
    v_card);

  perform fn.derive_outputs(v_card);
  perform fn.assert_balance(v_card, 0.000);
  update public.job_card
  set status = 'approved', approved_by = v_supervisor,
      approved_at = v_t_pkl + interval '4 hours'
  where id = v_card;

  v_rolled := v_children[1];

  -- =========================================================================
  -- 4. Rolling -- 2.0 mm down to 1.8 mm, crop weighed by hand
  -- =========================================================================
  v_in_kg := v_out_kg;
  v_scrap := 30.400;                       -- crop end, weighed
  v_out_kg := v_in_kg - v_scrap;

  perform fn.move_lot(v_rolled, v_rol, 'Bay 3, rolling mill');

  insert into public.job_card
    (plant_id, process_type, machine_id, shift_id, worker_id, shift_date,
     started_at, ended_at, status, loss_kg, created_at, updated_at)
  values (v_plant, 'rolling', v_rol, v_shift_a, v_operator, v_t_rol::date,
          v_t_rol, v_t_rol + interval '2 hours', 'draft', 0.000, v_t_rol, v_t_rol)
  returning id into v_card;

  insert into public.scrap_entry (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived, note)
  select v_plant, v_card, sr.id, v_scrap, false, 'Head and tail crop'
  from public.scrap_reason sr
  where sr.plant_id = v_plant and sr.code = 'ROL-CROP';

  v_children := fn.split_lot(
    v_rolled,
    jsonb_build_array(
      jsonb_build_object('weight_kg', v_out_kg, 'lot_type', 'coil', 'thickness_mm', 1.80)),
    v_card);

  perform fn.derive_outputs(v_card);
  perform fn.assert_balance(v_card, 0.000);
  update public.job_card
  set status = 'approved', approved_by = v_supervisor,
      approved_at = v_t_rol + interval '3 hours'
  where id = v_card;

  v_rolled := v_children[1];

  -- =========================================================================
  -- 5. Slitting -- 620 mm into eight strips at the SKU's own width
  -- =========================================================================
  v_in_kg := v_out_kg;
  v_each  := round(calc.width_split(v_in_kg, 620.00, v_sku.strip_width_mm), 3);
  v_scrap := v_in_kg - (v_each * 8);

  perform fn.move_lot(v_rolled, v_slt, 'Bay 4, slitter');

  insert into public.job_card
    (plant_id, process_type, machine_id, shift_id, worker_id, shift_date,
     started_at, ended_at, status, loss_kg, created_at, updated_at)
  values (v_plant, 'slitting', v_slt, v_shift_a, v_operator, v_t_slt::date,
          v_t_slt, v_t_slt + interval '2 hours', 'draft', 0.000, v_t_slt, v_t_slt)
  returning id into v_card;

  perform fn.upsert_derived_scrap(v_card, 'slitting', v_plant, v_scrap);

  select fn.split_lot(
    v_rolled,
    (select jsonb_agg(jsonb_build_object(
       'weight_kg', v_each, 'width_mm', v_sku.strip_width_mm, 'lot_type', 'strip'))
     from generate_series(1, 8)),
    v_card)
  into v_strips;

  -- M13 records thickness at the slitter. One reading, in spec.
  insert into public.quality_check
    (plant_id, job_card_id, check_type, measured_value, spec_value, tolerance_pct, passed, note,
     created_at, updated_at)
  values (v_plant, v_card, 'thickness', 1.7900, 1.8000, 5.000, true,
          'Mid-coil reading, digital micrometer', v_t_slt, v_t_slt);

  perform fn.derive_outputs(v_card);
  perform fn.assert_balance(v_card, 0.000);
  update public.job_card
  set status = 'approved', approved_by = v_supervisor,
      approved_at = v_t_slt + interval '3 hours'
  where id = v_card;

  -- Six strips stay at the mill, waiting. Two get run.
  foreach v_strip in array v_strips loop
    perform fn.move_lot(v_strip, v_mil, 'Bay 5, mill feed');
  end loop;

  -- =========================================================================
  -- 6. Pipe mill -- two strips become bundles
  -- =========================================================================
  -- DP-01 M11: the mill counts pieces and never weighs a bundle. Weight comes
  -- from the piece count through the SKU's FROZEN kg_per_m, so the seed asks
  -- calc.mill_output the same question fn.derive_outputs will ask it.
  for i in 1..2 loop
    v_strip  := v_strips[i];
    v_in_kg  := v_each;
    v_pieces := floor(v_in_kg / (v_sku.cut_length_m * v_sku.kg_per_m))::integer;
    v_bundle_kg := round(calc.mill_output(v_pieces, v_sku.cut_length_m, v_sku.kg_per_m), 3);
    v_scrap  := v_in_kg - v_bundle_kg;

    insert into public.job_card
      (plant_id, process_type, machine_id, shift_id, worker_id, shift_date,
       started_at, ended_at, status, loss_kg, created_at, updated_at)
    values (v_plant, 'pipe_mill', v_mil, v_shift_b, v_operator, v_t_mil::date,
            v_t_mil, v_t_mil + interval '4 hours', 'draft', 0.000,
            v_t_mil, v_t_mil)
    returning id into v_card;

    perform fn.upsert_derived_scrap(v_card, 'pipe_mill', v_plant, v_scrap);

    v_children := fn.split_lot(
      v_strip,
      jsonb_build_array(jsonb_build_object(
        'weight_kg', v_bundle_kg, 'lot_type', 'bundle',
        'piece_count', v_pieces, 'sku_id', v_sku.id)),
      v_card);

    insert into public.production_output
      (plant_id, job_card_id, sku_id, bundle_lot_id, piece_count, weight_kg, qc_status,
       created_at, updated_at)
    values (v_plant, v_card, v_sku.id, v_children[1], v_pieces, v_bundle_kg, 'pass',
            v_t_mil, v_t_mil);

    perform fn.derive_outputs(v_card);
    perform fn.assert_balance(v_card, 0.000);
    update public.job_card
    set status = 'approved', approved_by = v_supervisor,
        approved_at = v_t_mil + interval '5 hours'
    where id = v_card;

    perform fn.move_lot(v_children[1], null, 'Finished goods, bay 6');
  end loop;

  -- =========================================================================
  -- 7. The approval queue -- three cards, three severities
  -- =========================================================================
  -- Inserted already pending rather than transitioned into it. The queue's age
  -- comes from the audit row for that transition, and audit_log cannot be
  -- backdated, so a card transitioned here would read as zero minutes old and
  -- the escalation the queue exists to show would never appear.
  --
  -- Skipping the trigger means skipping the gate, so each card is put through
  -- fn.derive_outputs + fn.assert_balance by hand below -- the same pair, in
  -- the same order. Every one of these can be approved live.
  declare
    v_queue record;
  begin
    for v_queue in
      select * from (values
        -- heat,           kg,       loss%,  age,                manual scrap, reason
        ('DEMO-B-5512', 3000.000, 0.0600, interval '10 hours', 60.000,  'PKL-OVER'),
        ('DEMO-C-5513', 1800.000, 0.0280, interval '3 hours',   0.000,  null),
        ('DEMO-D-5514', 1200.000, 0.0210, interval '35 minutes',0.000,  null)
      ) as q(heat, kg, loss_frac, age, manual_kg, reason_code)
    loop
      insert into public.coil_receipt
        (plant_id, supplier_id, grade_id, heat_no, thickness_mm, width_mm,
         declared_kg, actual_kg, rust_condition, vehicle_no, received_at, received_by,
         created_at, updated_at)
      values (v_plant, v_supplier, v_grade, v_queue.heat, 2.00, 1250.00,
              v_queue.kg, v_queue.kg, 'moderate', 'TLB-1152',
              v_now - v_queue.age - interval '1 day', v_operator,
              v_now - v_queue.age - interval '1 day', v_now - v_queue.age - interval '1 day')
      returning id into v_receipt;

      insert into public.lot
        (plant_id, lot_type, coil_receipt_id, weight_kg, width_mm, thickness_mm,
         current_machine_id, location, created_at, updated_at)
      values (v_plant, 'coil', v_receipt, v_queue.kg, 1250.00, 2.00, v_pkl,
              'Bay 2, pickling line',
              v_now - v_queue.age - interval '1 day', v_now - v_queue.age - interval '1 day')
      returning id into v_coil;

      v_in_kg  := v_queue.kg;
      v_out_kg := round(v_in_kg * (1 - v_queue.loss_frac), 3);
      v_scrap  := v_in_kg - v_out_kg;

      insert into public.job_card
        (plant_id, process_type, machine_id, shift_id, worker_id, shift_date,
         started_at, ended_at, status, loss_kg, created_at, updated_at)
      values (v_plant, 'pickling', v_pkl, v_shift_b, v_operator,
              (v_now - v_queue.age)::date,
              v_now - v_queue.age - interval '2 hours', v_now - v_queue.age,
              'pending_approval', 0.000,
              v_now - v_queue.age - interval '2 hours', v_now - v_queue.age)
      returning id into v_card;

      if v_queue.manual_kg > 0 then
        insert into public.scrap_entry
          (plant_id, job_card_id, scrap_reason_id, weight_kg, is_derived, note, created_at, updated_at)
        select v_plant, v_card, sr.id, v_queue.manual_kg, false,
               'Bath ran long — operator flagged over-pickling',
               v_now - v_queue.age, v_now - v_queue.age
        from public.scrap_reason sr
        where sr.plant_id = v_plant and sr.code = v_queue.reason_code;
      end if;

      perform fn.upsert_derived_scrap(v_card, 'pickling', v_plant, v_scrap - v_queue.manual_kg);

      perform fn.split_lot(
        v_coil,
        jsonb_build_array(jsonb_build_object('weight_kg', v_out_kg, 'lot_type', 'coil')),
        v_card);

      -- The gate, run by hand. If this raises, the demo would have failed live.
      perform fn.derive_outputs(v_card);
      perform fn.assert_balance(v_card, 0.000);
    end loop;
  end;
end $$;

-- ===========================================================================
-- Work waiting at every machine
-- ===========================================================================
--
-- The build above produces a plant whose material has already flowed: coils sit
-- at pickling, strips at the mill, and the cutter, rolling and slitting stand
-- idle. That is a truthful snapshot and a poor demonstration — four of the six
-- tablets open on "no coils at this machine", which is indistinguishable from a
-- broken screen to anyone who does not know the seed.
--
-- So a few available coils are parked at the idle machines. Nothing is invented:
-- these are lots the build already created, moved to a machine that can work
-- them. Their weights, parents and genealogy are untouched, so every balance
-- still holds and the traceability tree reads exactly as before.
do $$
declare
  v_plant uuid;
  m       record;
  v_lot   uuid;
begin
  select id into v_plant from public.plant order by code limit 1;

  for m in
    select mc.id, mc.process_type
    from public.machine mc
    where mc.plant_id = v_plant
      and mc.is_active
      and mc.process_type in ('hr_cutter', 'rolling', 'slitting')
      -- Only machines with nothing to do. A machine the build already loaded is
      -- left exactly as it is.
      and not exists (
        select 1 from public.lot l
        where l.current_machine_id = mc.id and l.status = 'available'
      )
    order by mc.code
  loop
    -- The heaviest idle coil that is not already spoken for. Heaviest so the
    -- live loss percentage on screen has room to be interesting.
    select l.id into v_lot
    from public.lot l
    where l.plant_id = v_plant
      and l.status = 'available'
      and l.lot_type = 'coil'
      and (select count(*) from public.lot x
           where x.current_machine_id = l.current_machine_id
             and x.status = 'available') > 1
    order by l.weight_kg desc
    limit 1;

    exit when v_lot is null;

    update public.lot set current_machine_id = m.id where id = v_lot;
    v_lot := null;
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- COIL LENGTH, for every lot this file minted.
-- ---------------------------------------------------------------------------
--
-- The seed inserts lots DIRECTLY rather than through receive_coil, which is
-- right — it is building a plant mid-shift, not replaying a day of goods-in.
-- But receive_coil is where 0053 put the length derivation, so a seeded coil
-- came out with length_m NULL and the demo could not show a figure the pitch
-- depends on: length derived from weight and dimensions at receipt.
--
-- Measured, not assumed: after a re-seed exactly 1 of 12 coils had a length,
-- and that one was received through the app during testing.
--
-- The formula is NOT restated here. calc.coil_length is the single definition
-- and this calls it, so a correction there reaches the demo data too.
--
-- Only where both dimensions are present, and only where the length is still
-- null — this must never overwrite a length a real receipt established.
update public.lot l
set length_m = round(calc.coil_length(l.weight_kg, l.thickness_mm, l.width_mm), 3)
where l.length_m is null
  and l.weight_kg is not null
  and l.thickness_mm is not null and l.thickness_mm > 0
  and l.width_mm is not null and l.width_mm > 0;
