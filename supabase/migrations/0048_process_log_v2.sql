-- 0048_process_log_v2.sql  --  the log, rebuilt for items 4-6
--
-- 0044 widened lot.thickness_mm, which meant dropping v_lot_current, which meant
-- dropping v_process_log with it. This recreates it -- and since it has to be
-- rewritten anyway, it gains what items 4-6 produce:
--
--   captured_at / sync_lag   the tablet's own timestamp and the offline gap
--   total_width_used_mm      item 5: how much of the coil the plan used
--   side_trim_mm             item 5: what was left over
--   total_length_m           item 6: metres off the mill
--   pipe_sku                 item 6: which product was run
--
-- Every one of those is a jsonb key or a plain column on an existing row. No
-- caller changes, and the screen renders new keys the moment they appear --
-- which is the whole reason stage_values was jsonb in 0043.

create or replace view public.v_process_log
with (security_invoker = true)
as
select
  r.job_card_id,
  r.plant_id,
  r.process_type,
  r.status,

  -- WHEN. Four different moments, and they are not interchangeable.
  --   started_at   the card was opened at the machine
  --   ended_at     work finished, where a stage records it
  --   submitted_at the status became pending_approval (from audit_log)
  --   received_at  the row reached this database
  r.started_at,
  r.ended_at,
  r.submitted_at,
  r.created_at as received_at,

  -- ITEMS 4-6 BATCH: what the TABLET says, and how far behind the server it was.
  --
  -- BOTH, never one. created_at is authoritative about arrival and silent about
  -- capture; captured_at is a device claim and silent about arrival. §7 makes a
  -- tablet durable first and networked second, so a card entered at 06:00 in a
  -- dead spot and pushed at 14:00 is normal -- and showing only received_at made
  -- it indistinguishable from one entered at 13:59.
  --
  -- sync_lag is an interval and NULL when the tablet sent no capture time. Null,
  -- not zero: "we do not know how long it waited" is not "it did not wait".
  jc.captured_at,
  case when jc.captured_at is null then null else r.created_at - jc.captured_at end as sync_lag,

  -- WHO and WHERE.
  r.machine_id, r.machine_code, r.machine_name_en, r.machine_name_ur,
  r.worker_id,  r.worker_code,  r.worker_name,
  r.shift_id,   r.shift_code,   r.shift_name_en,  r.shift_name_ur,
  r.shift_date,

  -- THE WEIGHTS. input/output/scrap are coalesced to 0 upstream because they
  -- are sums over rows that exist; loss_kg is NOT, and the null is meaningful:
  -- it is "this stage recorded no loss figure", which is a different fact from
  -- "the loss was zero". The screen must render the first as prose and the
  -- second as a number, and this view preserves the difference rather than
  -- flattening it.
  r.input_kg,
  r.output_kg,
  r.scrap_kg,
  r.loss_kg,
  r.loss_pct,

  -- Which of the above a MACHINE produced rather than a PERSON. Straight from
  -- M14's own definition so the log and the approval card cannot disagree about
  -- which number someone typed.
  r.derived_figures,

  r.tolerance_verdict,
  r.has_bands,

  -- THE APPROVAL.
  r.approved_by,
  r.approved_by_name,
  r.approved_at,
  r.rejection_note,

  -- Reason codes the OPERATOR stated. submit_job_card records one as a
  -- zero-weight scrap_entry with is_derived = false, which is what makes it
  -- distinguishable from the derived residual carrying the actual scrap.
  coalesce((
    select jsonb_agg(jsonb_build_object(
             'code', sr.code,
             'label_en', sr.label_en,
             'label_ur', sr.label_ur,
             'note', se.note,
             'weight_kg', se.weight_kg
           ) order by se.created_at)
    from public.scrap_entry se
    join public.scrap_reason sr on sr.id = se.scrap_reason_id
    where se.job_card_id = r.job_card_id
      and not se.is_derived
  ), '[]'::jsonb) as reason_codes,

  -- The lots this card touched, as arrays. See the note above.
  coalesce((
    select array_agg(ji.lot_id) from public.job_input ji where ji.job_card_id = r.job_card_id
  ), '{}'::uuid[]) as input_lot_ids,
  coalesce((
    select array_agg(jo.lot_id) from public.job_output jo where jo.job_card_id = r.job_card_id
  ), '{}'::uuid[]) as output_lot_ids,
  coalesce((
    select array_agg(x.lot_id) from (
      select ji.lot_id from public.job_input  ji where ji.job_card_id = r.job_card_id
      union
      select jo.lot_id from public.job_output jo where jo.job_card_id = r.job_card_id
    ) x
  ), '{}'::uuid[]) as lot_ids,

  -- WHAT THIS STAGE RECORDED beyond the balance. Null keys are stripped, so a
  -- stage contributes only what it has. Items 4-6 extend this object.
  jsonb_strip_nulls(jsonb_build_object(
    -- How many lots came out. One for a 1:1 stage; the strip count at slitting.
    'output_lot_count', (
      select nullif(count(*), 0) from public.job_output jo where jo.job_card_id = r.job_card_id
    ),
    -- Pipes off the mill. Summed over the output lots that carry a count.
    'piece_count', (
      select sum(l.piece_count)
      from public.job_output jo join public.lot l on l.id = jo.lot_id
      where jo.job_card_id = r.job_card_id
    ),
    -- The width chain SD-01 §2 calls critical, before and after.
    'width_in_mm', (
      select max(l.width_mm)
      from public.job_input ji join public.lot l on l.id = ji.lot_id
      where ji.job_card_id = r.job_card_id
    ),
    'width_out_mm', (
      select max(l.width_mm)
      from public.job_output jo join public.lot l on l.id = jo.lot_id
      where jo.job_card_id = r.job_card_id
    ),
    -- Thickness before and after. Rolling is the stage that changes it (item 4);
    -- for every other stage the two are equal and the screen can say so.
    'thickness_in_mm', (
      select max(l.thickness_mm)
      from public.job_input ji join public.lot l on l.id = ji.lot_id
      where ji.job_card_id = r.job_card_id
    ),
    'thickness_out_mm', (
      select max(l.thickness_mm)
      from public.job_output jo join public.lot l on l.id = jo.lot_id
      where jo.job_card_id = r.job_card_id
    ),
    -- Distinct strip widths, so a mixed slitting card reads as what it was.
    -- ITEM 5. The plan as executed: how much of the coil the strips used, and
    -- what was left as side trim. Both derived from the lots, not restated by
    -- the client.
    'total_width_used_mm', (
      select sum(l.width_mm)
      from public.job_output jo join public.lot l on l.id = jo.lot_id
      where jo.job_card_id = r.job_card_id and r.process_type = 'slitting'
    ),
    'side_trim_mm', (
      select (select li.width_mm from public.job_input ji
              join public.lot li on li.id = ji.lot_id
              where ji.job_card_id = r.job_card_id limit 1)
             - coalesce((select sum(lo.width_mm) from public.job_output jo
                         join public.lot lo on lo.id = jo.lot_id
                         where jo.job_card_id = r.job_card_id), 0)
      where r.process_type = 'slitting'
    ),
    -- ITEM 6. Metres off the mill: pieces x the SKU's FROZEN cut length, read
    -- from production_output so it matches exactly what the weight was derived
    -- from rather than recomputing against today's standard.
    'total_length_m', (
      select round(sum(po.piece_count * s.cut_length_m), 3)
      from public.production_output po join public.pipe_sku s on s.id = po.sku_id
      where po.job_card_id = r.job_card_id
    ),
    'pipe_sku', (
      select string_agg(distinct s.code, ', ')
      from public.production_output po join public.pipe_sku s on s.id = po.sku_id
      where po.job_card_id = r.job_card_id
    ),
    'strip_widths_mm', (
      select jsonb_agg(distinct l.width_mm)
      from public.job_output jo join public.lot l on l.id = jo.lot_id
      where jo.job_card_id = r.job_card_id
        and r.process_type = 'slitting'
    )
  )) as stage_values

from public.v_job_card_review r
join public.job_card jc on jc.id = r.job_card_id;

comment on view public.v_process_log is
$doc$The human-readable history of a stage. One row per job card, whichever way it
is asked for:

  by card   ?job_card_id=eq.<id>
  by lot    ?lot_ids=cs.{<id>}

A READ over job_card, job_input, job_output and scrap_entry, composed on top of
v_job_card_review. There is deliberately no process_log table: a stage completing
is already a job card, and a second store would be the same fact written twice in
two places that can disagree.

TWO NULLS THAT MEAN DIFFERENT THINGS, and neither may render as zero:

  loss_kg IS NULL     this stage recorded no loss figure
  loss_kg = 0         a loss was determined, and it was nothing

  tolerance_verdict IS NULL   no bands are configured for this process; the card
                              has not passed, it has not been judged

WHAT THIS VIEW CANNOT TELL YOU: when the tablet captured the entry. `received_at`
is when this database accepted the row. The outbox holds a client-side enqueue
time that is never transmitted, so the offline lag is not recoverable here — and
an entry still sitting in a tablet's outbox does not appear at all, because it
has never existed server-side. Showing `received_at` as though it were capture
time would misstate both.$doc$;

grant select on public.v_process_log to authenticated, service_role;
