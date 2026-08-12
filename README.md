# Forest Steel ERP

Production traceability for an ERW steel pipe mill in Faisalabad, Pakistan.

Hot-rolled coil arrives at the gate and leaves as bundles of welded pipe, through
six stages. Steel is lost at every one of them — to acid, to edge trim, to crop
ends, to weld rejects — and until now nobody could say how much, or where.

This system answers that. Not "we track production": **five thousand kilograms
came in, here is where every one of them went, and here is exactly where they
stopped adding up.**

---

## The one rule

```
input = output + scrap + loss
```

Enforced in PostgreSQL, not in the browser. A job card that does not balance
cannot close, and no client can get around it — not the web app, not an offline
tablet running a stale build, not `service_role`.

Everything else in this repository exists to serve that sentence.

---

## Why it is built the way it is

**The database is the authority, and the client may only display.** Every derived
weight is recomputed server-side inside the same trigger that asserts the
balance. The browser duplicates the arithmetic so an operator sees the
consequence of an entry _before_ committing it — but nothing it computes is ever
sent back or trusted.

**Empty and broken must never look the same.** A failed query that renders as an
empty list tells an operator their machine has no steel, and they act on it. This
rule has caught more real defects in this codebase than any other single idea:
a catalogue reading "0 SKUs" over a database holding 136, a sidebar reading
"Stock 0" because the owner had no read permission, an approval queue reporting
"nothing waiting" while failing every five seconds.

**A missing number renders as `—`, never `0`.** `null` means "no reading yet";
`0` means "weighed, and it was nothing". On a system whose purpose is that
weights balance, confusing the two lets someone approve a card believing a weight
was captured.

**Out of tolerance never blocks recording.** An unusual weight asks for a reason
and routes to a supervisor. A system that refuses to record reality is a system
that gets a paper register kept beside it.

**The supervisor cannot edit a weight.** Accept or return, nothing else. The
operator's entry is testimony, and a supervisor who can quietly correct it is a
supervisor who can quietly cover a theft. The owner cannot write anything at all.

---

## The line

Six stages, and the sidebar is ordered the way steel moves rather than the way
the modules were built:

|     | Stage     | What changes                                         |
| --- | --------- | ---------------------------------------------------- |
| 1   | Goods in  | Steel enters. Declared weight vs weighbridge weight. |
| 2   | HR cutter | Width comes down; trim comes off.                    |
| 3   | Pickling  | Acid removes scale. Mass only.                       |
| 4   | Rolling   | Thickness comes down; the metal lengthens.           |
| 5   | Slitting  | One coil becomes many strips. The only fan-out.      |
| 6   | Pipe mill | Strip becomes pipe. Kilograms become **pieces**.     |

---

## Running it

Requires Docker, Node 20.19+, and pnpm.

```bash
pnpm install
npx supabase start           # PostgreSQL 17 + PostgREST + GoTrue
pnpm demo:seed               # loads a working plant, prints THE COIL TO OPEN
pnpm dev                     # http://localhost:5173
```

`pnpm demo:seed` prints which database it is touching and refuses to guess. It is
idempotent — run it again between rehearsals and the practice cards disappear.

### Signing in

One login at `/login`; the role comes from the account.

| Who          | Credentials                                  |
| ------------ | -------------------------------------------- |
| Office clerk | `office@foreststeel.local` / `forest123`     |
| Supervisor   | `supervisor@foreststeel.local` / `forest123` |
| Owner        | `owner@foreststeel.local` / `forest123`      |

The shop floor is the exception. `/operator/pickling` (and each other stage) is a
wall tablet bolted to a machine: it asks for a **6-digit PIN — `123456`** — on
the same keypad used for weights, and has no password field at all. Operators
share passwords and that would destroy the audit trail; a weight nobody can
attribute is worth nothing.

> These are local development seeds. `.env.local` is git-ignored and no real
> credential is in this repository.

### Checks

```bash
pnpm typecheck    # tsc -b, with exactOptionalPropertyTypes
pnpm lint
pnpm test         # vitest — unit and parity tests
pnpm e2e          # playwright — drives the real app against the real database
pnpm db:test      # pgTAP — the database's own tests
```

---

## Layout

```
src/
  app/            routing, the shell, login, the wall-tablet routes
  features/
    job-cards/    the config-driven engine every stage renders through
    approvals/    the supervisor's queue and card review
    lots/         stock browser and the genealogy tree
    master-data/  pipe SKU catalogue
    receipt/      goods received
    reports/      the four reports
    dashboard/    the owner's read-only screen
  shared/         design tokens, i18n, calc mirror, offline outbox, UI
supabase/
  migrations/     the schema, the balance engine, RLS, every RPC
  tests/          pgTAP
  demo/           the demo plant
docs/
  DEMO.md         the run sheet
```

Two documents are authorities, and code defers to both:

- **`SYSTEM_DESIGN.md`** (FSF-ERP-SD-01) — the rules, the schema, §8 design tokens.
- **`docs/forest-steel-erp-development-plan.html`** (FSF-ERP-DP-01) — the module plan.

---

## Design

Two audiences with opposite needs, and no compromise between them. A clerk needs
forty rows of a catalogue on screen; an operator needs one number legible from
three metres, through a scratched screen protector, with oily gloves. So there
are two type scales, two densities and three surface families, selected by a
single `data-density` attribute per screen.

Urdu is not an afterthought — shop-floor screens are Urdu-first and right-to-left,
in Noto Naskh Arabic rather than Nastaliq, chosen for legibility on a damaged
screen. Weights are IBM Plex Mono because the printed tag wired to the coil is
monospace, and the picker's whole job is matching glass against tag.

Colour means status and nothing else. One accent — safety orange — for primary
actions only.

---

## Status

Phase 1 is twenty modules. Built and verified in a browser against a live
database:

**Complete** — M01 schema · M02 calculation engine · M03 balance & tolerance ·
M04 audit & RLS · M05 master data · M06 pipe SKU master · M07 coil receipt ·
M08 lot engine & genealogy · M11 six process configs · M14 approval queue ·
M16 reports · M17 owner dashboard

**Partial** — M10 job card engine (runtime works; some acceptance criteria
outstanding) · M15 offline sync (the outbox is durable; the background worker is
not built)

**Not started** — M09 QR labels · M12 scrap capture · M13 quality check ·
M18 admin · M19 validation harness · M20 hardening

Nothing in the built set renders a number a database did not produce. Screens for
unbuilt modules say which module they need rather than showing sample figures —
a screen showing invented numbers is worse than an empty one, because it cannot
be told apart from production.

---

## Licence

Proprietary. © Forest Steel Factory.
