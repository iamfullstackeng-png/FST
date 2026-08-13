-- 0042_supplier_contact_fields.sql  --  M05: the two fields the office asked for
--
-- ---------------------------------------------------------------------------
-- WHAT IS ADDED, AND WHAT WAS ALREADY THERE
-- ---------------------------------------------------------------------------
--
-- public.supplier already carried name, ntn, phone, address and is_active. The
-- office needs two more on the record of who steel comes from:
--
--   contact_person  the human to ring about a short load. Held here rather than
--                   in `notes` because it is a field anyone will want to search
--                   and eventually print on a GRN, and prose is not searchable.
--
--   notes           free text. Payment terms, which gate they deliver to, that
--                   their weighbridge reads light. Deliberately unstructured —
--                   the alternative is inventing columns for facts nobody has
--                   asked to query yet.
--
-- Both are nullable. A supplier can be recorded from a delivery note that names
-- nothing but the company, and refusing the row until someone finds a phone
-- number is how a coil ends up booked in under "Unknown".
--
-- ---------------------------------------------------------------------------
-- DEACTIVATION, NOT DELETION -- ALREADY ENFORCED, AND WHY IT STAYS THAT WAY
-- ---------------------------------------------------------------------------
--
-- coil_receipt.supplier_id is ON DELETE RESTRICT, so Postgres already refuses
-- to remove a supplier any receipt references. That is the guarantee, and this
-- migration deliberately does NOT add a delete policy to make the UI's job
-- easier: `is_active = false` is the retirement mechanism.
--
-- The reason is traceability rather than tidiness. A receipt names who the steel
-- came from, and that claim has to survive the supplier relationship ending —
-- three years later a heat number is disputed and "supplier deleted" is not an
-- answer. Nothing in this schema removes production history.
--
-- There is no supplier_delete_* policy anywhere, and none should be added.

alter table public.supplier
  add column if not exists contact_person text,
  add column if not exists notes          text;

comment on column public.supplier.contact_person is
  'Who to ring at this supplier. Nullable: a delivery note may name only the company.';

comment on column public.supplier.notes is
  'Free text — terms, delivery quirks, weighbridge discrepancies. Not searchable by design.';

comment on column public.supplier.is_active is
  'False retires a supplier: it disappears from the Goods In picker but every past
receipt still resolves its name. This is the ONLY retirement mechanism -- coil_receipt
references supplier ON DELETE RESTRICT and no delete policy exists.';

-- A blank contact person is not a contact person. Same reasoning as
-- supplier_name_not_blank: '' and NULL both mean "nobody recorded one", and
-- letting both exist means every reader has to check for two things.
alter table public.supplier
  drop constraint if exists supplier_contact_person_not_blank;
alter table public.supplier
  add constraint supplier_contact_person_not_blank
  check (contact_person is null or length(btrim(contact_person)) > 0);

alter table public.supplier
  drop constraint if exists supplier_notes_not_blank;
alter table public.supplier
  add constraint supplier_notes_not_blank
  check (notes is null or length(btrim(notes)) > 0);
