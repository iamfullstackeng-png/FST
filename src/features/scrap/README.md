# scrap

Scrap entry and reason codes. SYSTEM_DESIGN §9, DP-01 M12.

**Belongs here:** the inline scrap section of a job card and the reason picker.

**Notes:** scrap is never one lumped number — one row per category, because each
has a different cause and a different person accountable. Derived scrap (side
trim, scale loss, mill scrap) is written by `fn.derive_outputs` and marked
`is_derived`; it is never typed. Reason codes are filtered by process, so a mill
operator never sees pickling codes.
