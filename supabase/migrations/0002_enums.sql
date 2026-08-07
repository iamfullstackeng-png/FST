-- 0002_enums.sql
--
-- Every enumerated domain in the system. These are Postgres enums rather than
-- lookup tables because they are closed sets fixed by the physical process --
-- a new process_type means a new machine on the floor and a new migration,
-- which is exactly the review gate we want.
--
-- Implements: SYSTEM_DESIGN §2 (process route), §4 (data model), §6 (roles).
--
-- Idempotent: each type is created only if absent. Adding a value later must be
-- done with `alter type ... add value`, never by editing this file.

-- §2. The six stages, in physical order. Order matters: enum comparison follows
-- declaration order, so `process_type` sorts as the material actually flows.
do $$ begin
  create type process_type as enum (
    'receipt',
    'hr_cutter',
    'pickling',
    'rolling',
    'slitting',
    'pipe_mill'
  );
exception when duplicate_object then null; end $$;

-- §4. What a lot physically is. One coil becomes strips; strips become bundles.
do $$ begin
  create type lot_type as enum ('coil', 'strip', 'bundle');
exception when duplicate_object then null; end $$;

-- §4. Lot lifecycle. `consumed` is terminal for inputs -- a consumed lot can
-- never be an input again (enforced at M08). No hard deletes: `scrapped` is a
-- status, not a DELETE.
do $$ begin
  create type lot_status as enum ('available', 'in_process', 'consumed', 'scrapped');
exception when duplicate_object then null; end $$;

-- §4. Job card lifecycle. The transition into pending_approval/approved is the
-- one the balance trigger guards (M03).
do $$ begin
  create type job_card_status as enum ('draft', 'pending_approval', 'approved', 'rejected');
exception when duplicate_object then null; end $$;

-- §6. Roles. Declaration order runs least- to most-privileged for entry, which
-- is not the same as most-privileged overall: `owner` is read-only.
do $$ begin
  create type user_role as enum ('owner', 'office', 'supervisor', 'operator');
exception when duplicate_object then null; end $$;

-- §4 coil_receipt. Recorded at GRN, and it selects the pickling tolerance band
-- later -- a heavy-rust coil is expected to lose more in the acid bath than a
-- light-rust one, so the same loss % is normal for one and suspect for the other.
do $$ begin
  create type rust_condition as enum ('light', 'moderate', 'heavy');
exception when duplicate_object then null; end $$;

-- §5. Drives which strip-width and kg/m formula applies. `square` and
-- `rectangular` share a formula; they are separate values because the SKU
-- master and the shop floor treat them as different products.
do $$ begin
  create type pipe_shape as enum ('round', 'square', 'rectangular');
exception when duplicate_object then null; end $$;

comment on type process_type is
  'The six production stages in physical order. SYSTEM_DESIGN §2.';
comment on type lot_status is
  'Lot lifecycle. No hard deletes anywhere -- scrapped is a status. SYSTEM_DESIGN §4.';
comment on type rust_condition is
  'Selects the pickling tolerance band at M11. SYSTEM_DESIGN §4, coil_receipt.';
