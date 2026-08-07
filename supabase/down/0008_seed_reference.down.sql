-- Down: 0008_seed_reference.sql
--
-- Removes seeded reference data. Deliberately does NOT delete the plant row:
-- by the time anyone runs this, production rows almost certainly reference it,
-- and the FKs are RESTRICT, so the delete would fail anyway.

delete from public.pipe_sku       where is_placeholder;
delete from public.tolerance_rule where process_type = 'pickling';
delete from public.scrap_reason
  where code in ('REC-DAMAGE','REC-SHORT','HRC-TRIM','HRC-EDGE','HRC-SETUP',
                 'PKL-SCALE','PKL-OVER','PKL-SURFACE','ROL-CROP','ROL-REJECT','ROL-THICK',
                 'SLT-TRIM','SLT-EDGE','SLT-SETUP','MIL-WELD','MIL-ENDCROP','MIL-SETUP','MIL-SHAPE');
delete from public.balance_setting where process_type is null;
