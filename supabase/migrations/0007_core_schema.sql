-- 0007_core_schema.sql  --  M01, schema foundation
--
-- The complete Phase 1 table set, written in one pass. DP-01 M01: "Partial
-- schemas invite migration churn later -- write it all now, even tables not
-- used until M16."
--
-- Implements: SYSTEM_DESIGN §4 (data model), §5 (units), DP-01 M01.
--
-- Conventions, applied without exception:
--   weights      numeric(12,3)  kg
--   dimensions   numeric(10,2)  mm
--   lengths      numeric(10,3)  m
--   percentages  numeric(7,3)   %
--   money        numeric(12,4)
-- Never float or double precision: a mass-balance rule compared against an
-- epsilon of 0.5 kg cannot be built on a type that does not compare exactly.
--
--   every weight column        CHECK (col >= 0)
--   every table                id uuid, created_at, updated_at, created_by, plant_id
--   every FK                   ON DELETE RESTRICT -- never CASCADE
--   no hard deletes            is_active flag or a status enum
--
-- Two enums are created here rather than in 0002 because they belong to tables
-- introduced by M01, not to the boilerplate: tolerance_action and qc_status.

-- ---------------------------------------------------------------------------
-- M01-scoped enums
-- ---------------------------------------------------------------------------

-- The verdict fn.evaluate_tolerance returns (M03). Declaration order is
-- severity order, so `max(action)` over several rules picks the worst -- which
-- is exactly the resolution rule we want when bands overlap.
do $$ begin
  create type tolerance_action as enum ('ok', 'reason_required', 'approval_required');
exception when duplicate_object then null; end $$;

comment on type tolerance_action is
  'Tolerance verdict, in severity order so max() resolves overlapping bands. SYSTEM_DESIGN §8, DP-01 M03.';

do $$ begin
  create type qc_status as enum ('pending', 'pass', 'fail');
exception when duplicate_object then null; end $$;

-- ===========================================================================
-- Reference / master data
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- supplier
-- ---------------------------------------------------------------------------
create table if not exists public.supplier (
  id         uuid primary key default gen_random_uuid(),
  plant_id   uuid not null references public.plant (id) on delete restrict,
  name       text not null,
  ntn        text,                       -- Pakistan National Tax Number
  phone      text,
  address    text,
  is_active  boolean     not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users (id) on delete restrict,

  constraint supplier_name_not_blank check (length(btrim(name)) > 0),
  constraint supplier_name_unique_per_plant unique (plant_id, name),
  constraint supplier_ntn_unique_per_plant  unique (plant_id, ntn)
);

comment on table public.supplier is
  'Steel suppliers. Soft-deleted via is_active -- a supplier referenced by a coil receipt is never removed. SYSTEM_DESIGN §4.';

select util.attach_updated_at('public.supplier');

-- ---------------------------------------------------------------------------
-- steel_grade
-- ---------------------------------------------------------------------------
create table if not exists public.steel_grade (
  id               uuid primary key default gen_random_uuid(),
  plant_id         uuid not null references public.plant (id) on delete restrict,
  code             text not null,
  name             text not null,

  -- Null means use the system default of 7.85 (SYSTEM_DESIGN §5 coil-length
  -- formula). Only a grade whose density genuinely differs sets this; storing
  -- 7.85 explicitly everywhere would hide which grades were actually measured.
  density_override numeric(6,3),

  is_active        boolean     not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  created_by       uuid references auth.users (id) on delete restrict,

  constraint steel_grade_code_unique_per_plant unique (plant_id, code),
  constraint steel_grade_code_not_blank check (length(btrim(code)) > 0),
  constraint steel_grade_name_not_blank check (length(btrim(name)) > 0),
  constraint steel_grade_density_positive check (density_override is null or density_override > 0)
);

comment on column public.steel_grade.density_override is
  'g/cm3. Null = use the 7.85 default from the SYSTEM_DESIGN §5 coil-length formula.';

select util.attach_updated_at('public.steel_grade');

-- ---------------------------------------------------------------------------
-- pipe_sku
-- ---------------------------------------------------------------------------
--
-- SYSTEM_DESIGN §4: "strip_width_mm + kg_per_m FROZEN at creation".
-- DP-01 M06: "Editing a SKU creates a new version rather than mutating the old
-- one -- historic job cards must keep the values they were produced against."
--
-- Both derived columns are plain NOT NULL columns, not GENERATED. A generated
-- column would recompute if the formula were ever corrected, silently rewriting
-- what historic job cards were produced against. Frozen means frozen.
create table if not exists public.pipe_sku (
  id             uuid primary key default gen_random_uuid(),
  plant_id       uuid       not null references public.plant (id) on delete restrict,
  code           text       not null,
  shape          pipe_shape not null,

  od_mm          numeric(10,2),   -- round only
  side_a_mm      numeric(10,2),   -- square / rectangular only
  side_b_mm      numeric(10,2),   -- square / rectangular only
  wall_mm        numeric(10,2) not null,
  cut_length_m   numeric(10,3) not null,

  version        integer not null default 1,
  is_current     boolean not null default true,

  -- Frozen at creation from calc.strip_width / calc.kg_per_m (M02, applied at M06).
  strip_width_mm numeric(10,2) not null,
  kg_per_m       numeric(12,4) not null,

  -- Placeholder SKUs seeded before the client list arrives (Q-07). Purgeable
  -- by a single predicate; a real SKU must never carry this flag.
  is_placeholder boolean not null default false,

  is_active      boolean     not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete restrict,

  constraint pipe_sku_code_version_unique unique (plant_id, code, version),
  constraint pipe_sku_code_not_blank   check (length(btrim(code)) > 0),
  constraint pipe_sku_version_positive check (version >= 1),

  constraint pipe_sku_wall_positive        check (wall_mm > 0),
  constraint pipe_sku_cut_length_positive  check (cut_length_m > 0),
  constraint pipe_sku_strip_width_positive check (strip_width_mm > 0),
  constraint pipe_sku_kg_per_m_positive    check (kg_per_m > 0),

  -- Shape determines which dimensions are meaningful. A round SKU with a
  -- side_a would silently feed the wrong branch of calc.strip_width.
  constraint pipe_sku_round_dimensions check (
    shape <> 'round' or (od_mm is not null and od_mm > 0 and side_a_mm is null and side_b_mm is null)
  ),
  constraint pipe_sku_box_dimensions check (
    shape = 'round' or (side_a_mm is not null and side_a_mm > 0
                    and side_b_mm is not null and side_b_mm > 0
                    and od_mm is null)
  ),
  -- A square is a rectangle whose sides are equal; recording it as 'square'
  -- with unequal sides would misreport the product.
  constraint pipe_sku_square_is_square check (
    shape <> 'square' or side_a_mm = side_b_mm
  ),
  -- Wall must fit inside the section, or strip width goes negative.
  constraint pipe_sku_wall_fits check (
    case shape
      when 'round' then wall_mm < od_mm / 2
      else wall_mm < least(side_a_mm, side_b_mm) / 2
    end
  )
);

comment on table public.pipe_sku is
  'Finished-pipe catalogue, versioned. strip_width_mm and kg_per_m are frozen at creation so historic job cards keep the values they were produced against. SYSTEM_DESIGN §4, DP-01 M06.';
comment on column public.pipe_sku.is_placeholder is
  'Seeded placeholder pending the client SKU list (DP-01 Q-07). Purge with: delete from pipe_sku where is_placeholder.';

-- Exactly one current version per SKU code. A partial unique index rather than
-- a constraint, because the uniqueness only applies to the current row.
create unique index if not exists pipe_sku_one_current_per_code
  on public.pipe_sku (plant_id, code)
  where is_current;

create index if not exists pipe_sku_shape_idx
  on public.pipe_sku (plant_id, shape)
  where is_current and is_active;

select util.attach_updated_at('public.pipe_sku');

-- ---------------------------------------------------------------------------
-- scrap_reason
-- ---------------------------------------------------------------------------
create table if not exists public.scrap_reason (
  id              uuid         primary key default gen_random_uuid(),
  plant_id        uuid         not null references public.plant (id) on delete restrict,
  code            text         not null,
  label_en        text         not null,
  label_ur        text         not null,
  process_type    process_type not null,

  -- Side trim and scale loss are computed by the engine, never typed. Marking
  -- them here keeps them out of the operator's manual reason picker (M12).
  is_derived_only boolean      not null default false,

  is_active       boolean     not null default true,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references auth.users (id) on delete restrict,

  constraint scrap_reason_code_unique_per_plant unique (plant_id, code),
  constraint scrap_reason_code_not_blank     check (length(btrim(code)) > 0),
  constraint scrap_reason_label_en_not_blank check (length(btrim(label_en)) > 0),
  -- Urdu is not optional. SYSTEM_DESIGN §8 principle 4.
  constraint scrap_reason_label_ur_not_blank check (length(btrim(label_ur)) > 0)
);

comment on table public.scrap_reason is
  'Scrap categories per process. Both labels mandatory -- the picker is Urdu-first on the shop floor. SYSTEM_DESIGN §8.';

create index if not exists scrap_reason_process_idx
  on public.scrap_reason (plant_id, process_type)
  where is_active;

select util.attach_updated_at('public.scrap_reason');

-- ---------------------------------------------------------------------------
-- tolerance_rule
-- ---------------------------------------------------------------------------
--
-- Each row is a band [min_pct, max_pct] that yields `action` for a given
-- process and condition. fn.evaluate_tolerance (M03) resolves overlaps by
-- severity. Bands flag in BOTH directions: a suspiciously low pickling loss
-- usually means weight-out was copied from weight-in.
create table if not exists public.tolerance_rule (
  id            uuid             primary key default gen_random_uuid(),
  plant_id      uuid             not null references public.plant (id) on delete restrict,
  process_type  process_type     not null,

  -- What selects this band. For pickling it is the coil's rust_condition
  -- ('light'|'moderate'|'heavy'); '*' applies to every condition.
  condition_key text             not null default '*',

  min_pct       numeric(7,3)     not null,
  max_pct       numeric(7,3)     not null,
  action        tolerance_action not null,

  -- Higher wins when bands overlap, before severity is considered. The global
  -- ">5% needs approval" rule sits above the per-condition ok bands.
  priority      integer          not null default 0,

  note          text,
  is_active     boolean     not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  created_by    uuid references auth.users (id) on delete restrict,

  constraint tolerance_rule_band_ordered check (max_pct >= min_pct),
  constraint tolerance_rule_condition_not_blank check (length(btrim(condition_key)) > 0),
  constraint tolerance_rule_unique_band
    unique (plant_id, process_type, condition_key, min_pct, max_pct, action)
);

comment on table public.tolerance_rule is
  'Tolerance bands per process and condition. Resolved by fn.evaluate_tolerance (M03). Editable at M18 with no deploy. DP-01 M03, M18.';
comment on column public.tolerance_rule.condition_key is
  'Band selector -- rust_condition for pickling, ''*'' for all conditions.';

create index if not exists tolerance_rule_lookup_idx
  on public.tolerance_rule (plant_id, process_type, condition_key)
  where is_active;

select util.attach_updated_at('public.tolerance_rule');

-- ---------------------------------------------------------------------------
-- balance_setting
-- ---------------------------------------------------------------------------
--
-- DP-01 M03: mass-balance epsilon "default 0.5 kg, configurable per process",
-- editable at M18 without a deploy. A NULL process_type row is the fallback.
create table if not exists public.balance_setting (
  id                uuid primary key default gen_random_uuid(),
  plant_id          uuid not null references public.plant (id) on delete restrict,
  process_type      process_type,
  epsilon_kg        numeric(12,3) not null default 0.500,
  edge_trim_mm      numeric(10,2) not null default 10.00,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  created_by        uuid references auth.users (id) on delete restrict,

  constraint balance_setting_epsilon_positive   check (epsilon_kg >= 0),
  constraint balance_setting_edge_trim_positive check (edge_trim_mm >= 0)
);

comment on table public.balance_setting is
  'Per-process mass-balance epsilon and edge-trim allowance. The NULL process_type row is the fallback. DP-01 M03, M18.';

-- One row per process, plus one fallback. Two partial indexes because NULL is
-- not equal to itself in a plain unique constraint.
create unique index if not exists balance_setting_per_process
  on public.balance_setting (plant_id, process_type)
  where process_type is not null;

create unique index if not exists balance_setting_fallback
  on public.balance_setting (plant_id)
  where process_type is null;

select util.attach_updated_at('public.balance_setting');

-- ===========================================================================
-- Material
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- coil_receipt
-- ---------------------------------------------------------------------------
create table if not exists public.coil_receipt (
  id             uuid           primary key default gen_random_uuid(),
  plant_id       uuid           not null references public.plant (id) on delete restrict,
  supplier_id    uuid           not null references public.supplier (id) on delete restrict,
  grade_id       uuid           not null references public.steel_grade (id) on delete restrict,

  heat_no        text           not null,
  thickness_mm   numeric(10,2)  not null,
  width_mm       numeric(10,2)  not null,

  declared_kg    numeric(12,3)  not null,
  actual_kg      numeric(12,3)  not null,

  -- DP-01 M07: "Variance = (actual - declared) / declared. Flag beyond +/-1%.
  -- Coils routinely run 1-3% under and nobody checks today." Generated, so it
  -- can never disagree with the two weights it is derived from.
  variance_pct   numeric(7,3)
    generated always as (
      round(((actual_kg - declared_kg) / nullif(declared_kg, 0)) * 100, 3)
    ) stored,

  rust_condition rust_condition not null,
  vehicle_no     text,
  photo_path     text,
  received_at    timestamptz    not null default now(),
  received_by    uuid           references public.worker (id) on delete restrict,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete restrict,

  constraint coil_receipt_heat_no_not_blank check (length(btrim(heat_no)) > 0),
  constraint coil_receipt_thickness_positive check (thickness_mm > 0),
  constraint coil_receipt_width_positive     check (width_mm > 0),
  constraint coil_receipt_declared_positive  check (declared_kg > 0),
  constraint coil_receipt_actual_nonneg      check (actual_kg >= 0)
);

comment on table public.coil_receipt is
  'GRN -- the only place raw steel enters the system. rust_condition is mandatory: it selects the pickling tolerance band at M11. SYSTEM_DESIGN §4, DP-01 M07.';
comment on column public.coil_receipt.variance_pct is
  'Generated: (actual - declared) / declared * 100. Flagged beyond +/-1% at M07.';

-- Heat numbers are deliberately not unique: one heat routinely yields several
-- coils, and each arrives as its own receipt.
create index if not exists coil_receipt_heat_idx     on public.coil_receipt (plant_id, heat_no);
create index if not exists coil_receipt_supplier_idx on public.coil_receipt (supplier_id, received_at desc);
create index if not exists coil_receipt_received_idx on public.coil_receipt (plant_id, received_at desc);

select util.attach_updated_at('public.coil_receipt');

-- ---------------------------------------------------------------------------
-- lot  --  THE CORE TABLE
-- ---------------------------------------------------------------------------
--
-- SYSTEM_DESIGN §4: "lot.parent_lot_id self-reference [...] Any finished bundle
-- traces back to its heat number by recursive CTE. Build this in Phase 1 even
-- though it isn't surfaced until Phase 3. Retrofitting genealogy onto flat lot
-- tables is a rewrite."
create table if not exists public.lot (
  id              uuid       primary key default gen_random_uuid(),
  plant_id        uuid       not null references public.plant (id) on delete restrict,

  lot_code        text       not null,
  parent_lot_id   uuid       references public.lot (id) on delete restrict,
  lot_type        lot_type   not null,

  coil_receipt_id uuid       references public.coil_receipt (id) on delete restrict,
  sku_id          uuid       references public.pipe_sku (id) on delete restrict,

  weight_kg       numeric(12,3) not null,
  width_mm        numeric(10,2),
  thickness_mm    numeric(10,2),
  length_m        numeric(10,3),
  piece_count     integer,

  status          lot_status not null default 'available',
  location        text,
  qr_payload      text,

  -- Phase 3 (M22, inventory valuation). Nullable now; adding it to a populated
  -- production table later would cost a migration window. DP-01 "Phase 2-4".
  cost_per_kg     numeric(12,4),

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references auth.users (id) on delete restrict,

  -- Globally unique, not per-plant: a scanned QR payload must resolve to
  -- exactly one lot without knowing which plant produced it.
  constraint lot_code_unique unique (lot_code),
  constraint lot_code_not_blank check (length(btrim(lot_code)) > 0),

  constraint lot_weight_nonneg      check (weight_kg >= 0),
  constraint lot_width_positive     check (width_mm is null or width_mm > 0),
  constraint lot_thickness_positive check (thickness_mm is null or thickness_mm > 0),
  constraint lot_length_nonneg      check (length_m is null or length_m >= 0),
  constraint lot_piece_count_nonneg check (piece_count is null or piece_count >= 0),

  -- A lot cannot be its own parent. Deeper cycles are prevented by
  -- fn_split_lot at M08; this catches the trivial case at insert time.
  constraint lot_not_own_parent check (parent_lot_id is null or parent_lot_id <> id),

  -- A root coil comes from a receipt and has no parent; anything with a parent
  -- was produced, not received. Without this, genealogy can be orphaned at the
  -- root and no query would notice.
  constraint lot_root_has_receipt check (
    (parent_lot_id is null and coil_receipt_id is not null)
    or parent_lot_id is not null
  ),

  -- SYSTEM_DESIGN §2, "Width chain -- critical": every stage reads width from
  -- its own input lot. A coil or strip with no width cannot be read from, so
  -- a stale-width bug fails loudly instead of producing a wrong number.
  constraint lot_coil_strip_has_width check (
    lot_type = 'bundle' or width_mm is not null
  ),
  constraint lot_bundle_has_pieces check (
    lot_type <> 'bundle' or (piece_count is not null and sku_id is not null)
  )
);

comment on table public.lot is
  'Every physical parcel of steel, linked to its parent. Makes this an ERP rather than six registers. SYSTEM_DESIGN §4, DP-01 M08.';
comment on column public.lot.parent_lot_id is
  'Genealogy. Recursive CTE walks to the root coil and its heat number. SYSTEM_DESIGN §4.';
comment on column public.lot.width_mm is
  'Read by each stage from ITS OWN input lot, never from the coil record. Width changes twice -- HR cutter and slitting. SYSTEM_DESIGN §2, EP-01 P1-36.';
comment on column public.lot.cost_per_kg is
  'Phase 3 valuation (M22). Nullable placeholder -- adding it later would need a migration window.';

create index if not exists lot_parent_idx      on public.lot (parent_lot_id);
create index if not exists lot_status_plant_idx on public.lot (status, plant_id);
create index if not exists lot_code_idx        on public.lot (lot_code);
create index if not exists lot_receipt_idx     on public.lot (coil_receipt_id);
create index if not exists lot_sku_idx         on public.lot (sku_id);

select util.attach_updated_at('public.lot');

-- ===========================================================================
-- Production
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- job_card
-- ---------------------------------------------------------------------------
create table if not exists public.job_card (
  id             uuid            primary key default gen_random_uuid(),
  plant_id       uuid            not null references public.plant (id) on delete restrict,

  process_type   process_type    not null,
  machine_id     uuid            not null references public.machine (id) on delete restrict,
  shift_id       uuid            not null references public.shift (id) on delete restrict,
  worker_id      uuid            not null references public.worker (id) on delete restrict,

  -- SYSTEM_DESIGN §4: "Job cards belong to a shift, not a calendar date."
  -- shift_date is the shift's BUSINESS day, not the timestamp of the work: a
  -- night shift starting 22:00 Tuesday and ending 06:00 Wednesday carries
  -- shift_date = Tuesday throughout, so reporting never splits it.
  shift_date     date            not null,
  started_at     timestamptz     not null default now(),
  ended_at       timestamptz,

  status         job_card_status not null default 'draft',

  -- Unaccounted mass. The balance rule (M03) is
  --   sum(inputs) = sum(outputs) + sum(scrap) + loss_kg  (within epsilon)
  loss_kg        numeric(12,3)   not null default 0,

  approved_by    uuid            references public.worker (id) on delete restrict,
  approved_at    timestamptz,
  rejection_note text,

  -- Phase 2 (M24, work orders). Nullable, no FK -- the table does not exist yet.
  work_order_id  uuid,

  -- SYSTEM_DESIGN §4: "client_uuid on every write from a device,
  -- unique-indexed. Retries are idempotent by construction." The outbox (§7)
  -- upserts on this, so a duplicate push is a no-op rather than a second card.
  client_uuid    uuid            not null default gen_random_uuid(),

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete restrict,

  constraint job_card_loss_nonneg check (loss_kg >= 0),
  constraint job_card_ends_after_start check (ended_at is null or ended_at >= started_at),

  -- An approved card must say who approved it and when. Without this, approval
  -- is unattributable and the audit trail loses its point.
  constraint job_card_approved_is_attributed check (
    status <> 'approved' or (approved_by is not null and approved_at is not null)
  ),
  -- DP-01 M14: "Rejection returns to the operator with a reason, in Urdu."
  constraint job_card_rejected_has_note check (
    status <> 'rejected' or length(btrim(coalesce(rejection_note, ''))) > 0
  )
);

comment on table public.job_card is
  'One operation at one machine in one shift. The unit the mass-balance rule is enforced against. SYSTEM_DESIGN §4, DP-01 M03.';
comment on column public.job_card.shift_date is
  'The shift''s business day, not a timestamp. A night shift crossing midnight keeps one shift_date so reporting does not split it. SYSTEM_DESIGN §4.';
comment on column public.job_card.client_uuid is
  'Idempotency key for offline sync. Server upserts on it -- duplicate pushes are no-ops. SYSTEM_DESIGN §7.';
comment on column public.job_card.loss_kg is
  'Unaccounted mass closing the balance: inputs = outputs + scrap + loss. SYSTEM_DESIGN §1.';

create unique index if not exists job_card_client_uuid_key on public.job_card (client_uuid);
create index if not exists job_card_machine_shift_idx on public.job_card (machine_id, shift_date);
create index if not exists job_card_status_idx        on public.job_card (status);
create index if not exists job_card_plant_shift_idx   on public.job_card (plant_id, shift_date desc);
create index if not exists job_card_worker_idx        on public.job_card (worker_id, shift_date desc);

select util.attach_updated_at('public.job_card');

-- ---------------------------------------------------------------------------
-- job_input / job_output
-- ---------------------------------------------------------------------------
--
-- Split into two tables rather than one signed-quantity table: the balance rule
-- sums them on opposite sides, and a sign error in a single table would be
-- invisible to every constraint.
create table if not exists public.job_input (
  id          uuid          primary key default gen_random_uuid(),
  plant_id    uuid          not null references public.plant (id) on delete restrict,
  job_card_id uuid          not null references public.job_card (id) on delete restrict,
  lot_id      uuid          not null references public.lot (id) on delete restrict,
  weight_kg   numeric(12,3) not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete restrict,

  constraint job_input_weight_nonneg check (weight_kg >= 0),
  -- The same lot cannot be consumed twice by one card.
  constraint job_input_lot_once_per_card unique (job_card_id, lot_id)
);

comment on table public.job_input is
  'Material consumed by a job card. Left side of the balance rule. SYSTEM_DESIGN §1, §4.';

create index if not exists job_input_lot_idx  on public.job_input (lot_id);
create index if not exists job_input_card_idx on public.job_input (job_card_id);

select util.attach_updated_at('public.job_input');

create table if not exists public.job_output (
  id          uuid          primary key default gen_random_uuid(),
  plant_id    uuid          not null references public.plant (id) on delete restrict,
  job_card_id uuid          not null references public.job_card (id) on delete restrict,
  lot_id      uuid          not null references public.lot (id) on delete restrict,
  weight_kg   numeric(12,3) not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  created_by  uuid references auth.users (id) on delete restrict,

  constraint job_output_weight_nonneg check (weight_kg >= 0),
  constraint job_output_lot_once_per_card unique (job_card_id, lot_id)
);

comment on table public.job_output is
  'Material produced by a job card. Right side of the balance rule. Weights are derived server-side (M03), never supplied by the client. SYSTEM_DESIGN §1, §4.';

create index if not exists job_output_lot_idx  on public.job_output (lot_id);
create index if not exists job_output_card_idx on public.job_output (job_card_id);

select util.attach_updated_at('public.job_output');

-- ---------------------------------------------------------------------------
-- scrap_entry
-- ---------------------------------------------------------------------------
--
-- DP-01 M12: "Scrap is never one lumped number. Separate row per category,
-- because each has a different cause and a different person accountable."
create table if not exists public.scrap_entry (
  id              uuid          primary key default gen_random_uuid(),
  plant_id        uuid          not null references public.plant (id) on delete restrict,
  job_card_id     uuid          not null references public.job_card (id) on delete restrict,
  scrap_reason_id uuid          not null references public.scrap_reason (id) on delete restrict,
  weight_kg       numeric(12,3) not null,

  -- True for side trim and scale loss, which the engine computes. False for
  -- anything an operator typed. Reports must be able to tell them apart.
  is_derived      boolean       not null default false,

  photo_path      text,
  note            text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  created_by      uuid references auth.users (id) on delete restrict,

  constraint scrap_entry_weight_nonneg check (weight_kg >= 0)
);

comment on table public.scrap_entry is
  'One row per scrap category per job card. Derived scrap is written by the engine and flagged; manual scrap always carries a reason code. DP-01 M12.';
comment on column public.scrap_entry.is_derived is
  'True = computed by the engine (side trim, scale loss). False = typed by an operator. Distinguishable in reports.';

create index if not exists scrap_entry_card_idx   on public.scrap_entry (job_card_id);
create index if not exists scrap_entry_reason_idx on public.scrap_entry (scrap_reason_id);

select util.attach_updated_at('public.scrap_entry');

-- ---------------------------------------------------------------------------
-- quality_check
-- ---------------------------------------------------------------------------
--
-- Generic by design: Phase 1 uses it only for thickness at slitting (M13), and
-- the full QC suite (M25) reuses the same table.
create table if not exists public.quality_check (
  id             uuid          primary key default gen_random_uuid(),
  plant_id       uuid          not null references public.plant (id) on delete restrict,
  job_card_id    uuid          not null references public.job_card (id) on delete restrict,

  check_type     text          not null,
  measured_value numeric(12,4) not null,
  spec_value     numeric(12,4) not null,
  tolerance_pct  numeric(7,3)  not null,
  passed         boolean       not null,

  note           text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete restrict,

  constraint quality_check_type_not_blank  check (length(btrim(check_type)) > 0),
  constraint quality_check_measured_nonneg check (measured_value >= 0),
  constraint quality_check_spec_positive   check (spec_value > 0),
  constraint quality_check_tolerance_nonneg check (tolerance_pct >= 0)
);

comment on table public.quality_check is
  'Measurement against spec. Phase 1 records thickness at slitting (M13); the table is generic so M25 needs no migration. SYSTEM_DESIGN §4.';

create index if not exists quality_check_card_idx on public.quality_check (job_card_id);
create index if not exists quality_check_failed_idx
  on public.quality_check (plant_id, created_at desc)
  where not passed;

select util.attach_updated_at('public.quality_check');

-- ---------------------------------------------------------------------------
-- production_output
-- ---------------------------------------------------------------------------
--
-- Finished pipe. DP-01 M11: "Pipe mill counts pieces; it never weighs a
-- bundle" -- weight_kg here is derived from piece count via calc.mill_output.
create table if not exists public.production_output (
  id             uuid          primary key default gen_random_uuid(),
  plant_id       uuid          not null references public.plant (id) on delete restrict,
  job_card_id    uuid          not null references public.job_card (id) on delete restrict,
  sku_id         uuid          not null references public.pipe_sku (id) on delete restrict,
  bundle_lot_id  uuid          not null references public.lot (id) on delete restrict,

  piece_count    integer       not null,
  weight_kg      numeric(12,3) not null,
  qc_status      qc_status     not null default 'pending',

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  created_by     uuid references auth.users (id) on delete restrict,

  constraint production_output_pieces_positive check (piece_count > 0),
  constraint production_output_weight_nonneg   check (weight_kg >= 0),
  -- One bundle lot is produced once. A second row would double-count it in
  -- every yield report.
  constraint production_output_bundle_once unique (bundle_lot_id)
);

comment on table public.production_output is
  'Finished bundles. weight_kg is derived from piece count via calc.mill_output -- the mill never weighs a bundle. SYSTEM_DESIGN §4, DP-01 M11.';

create index if not exists production_output_card_idx on public.production_output (job_card_id);
create index if not exists production_output_sku_idx  on public.production_output (sku_id, created_at desc);

select util.attach_updated_at('public.production_output');

-- ===========================================================================
-- RLS -- enable on every new table
-- ===========================================================================
--
-- Enabled with no policies. Default-deny is correct and deliberate: the full
-- policy set arrives at M04 (0012). Until then only the service role and the
-- table owner can read these, which is exactly right for a half-built system.
-- Do not add a permissive fallback to "unblock" development.

alter table public.supplier          enable row level security;
alter table public.steel_grade       enable row level security;
alter table public.pipe_sku          enable row level security;
alter table public.scrap_reason      enable row level security;
alter table public.tolerance_rule    enable row level security;
alter table public.balance_setting   enable row level security;
alter table public.coil_receipt      enable row level security;
alter table public.lot               enable row level security;
alter table public.job_card          enable row level security;
alter table public.job_input         enable row level security;
alter table public.job_output        enable row level security;
alter table public.scrap_entry       enable row level security;
alter table public.quality_check     enable row level security;
alter table public.production_output enable row level security;
