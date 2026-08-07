-- Down: 0013_m01_corrections.sql
--
-- Restores the weaker 0007 state. lot_root_has_receipt survives this rollback
-- and still forbids the orphan case; only the "both parent and receipt" case
-- becomes storable again.

alter table public.lot drop constraint if exists lot_root_xor_child;

comment on table public.tolerance_rule is
  'Tolerance bands per process and condition, flagging both directions. Seeded for pickling at 0008; other processes get bands at M11/M18. DP-01 M01, M03.';
