# lots

Lot browser, genealogy tree, QR labels. SYSTEM_DESIGN §9, DP-01 M08/M09.

**Belongs here:** lot list with stage filter, the genealogy tree view, lot
detail, label printing and the scanner wiring.

**Notes:** width is read from the lot, never from the coil record.
SYSTEM_DESIGN §2 — width changes twice, at the HR cutter and at slitting, and a
stale width produces wrong yield figures silently. A consumed lot can never be
an input again.
