# Forest Steel ERP — System Design

**Doc ref:** FSF-ERP-SD-01 · v1.0
**Companion to:** FSF-ERP-EP-01 (execution plan)
**Scope:** Phase 1 architecture. Phases 2–4 noted where they affect Phase 1 decisions.

---

## 1. What this system does

An ERW pipe mill turns hot-rolled steel coils into pipe through six stages. Steel is lost
at every stage. Nobody currently knows how much, or where.

This system tracks every kilogram from coil receipt to finished pipe bundle, enforces that
the numbers balance, and reports the gap between what a coil *should* have produced and
what it *did*.

**The entire system is one rule applied six times:**

    input weight = output weight + scrap weight + loss weight

If a job card doesn't balance, it cannot close. This constraint lives in the database, not
the application.

---

## 2. Confirmed process route

    Receipt  →  HR cutter  →  Pickling  →  Rolling  →  Slitting  →  Pipe mill
     weigh      width ↓        weigh out   thickness   strip width   count
                derived                    weigh crop  derived       pieces

| Stage | Changes | Weight source | Scrap |
|---|---|---|---|
| Receipt | — | **Weighed** | — |
| HR cutter | Width ↓ | Derived by width ratio | Side trim (remainder) |
| Pickling | Weight only | **Weighed** | Scale loss (derived) |
| Rolling | Thickness | Derived = in − crop | Crop, reject (weighed) |
| Slitting | Width → strips | Derived by width ratio | Side trim (remainder) |
| Pipe mill | Strip → pipe | Derived from piece count | Weld reject, end crop |

**Three weighing points in the entire plant.** Everything else is derived. This is
deliberate — every weight a human types is a place the data can be wrong.

### Width chain — critical

Width changes twice: at the HR cutter and at slitting. Every stage must read width from
**its own input lot**, never from the original coil record. A stale width produces wrong
pipe yield figures silently, with no error raised.

---

## 3. Architecture

    ┌─────────────────────────────────────────────┐
    │  React PWA (installed to home screen)        │
    │  ├── Dexie (IndexedDB) — cache + outbox      │
    │  └── Service worker (Workbox)                │
    └──────────────────┬──────────────────────────┘
                       │ HTTPS, retries on reconnect
    ┌──────────────────▼──────────────────────────┐
    │  Supabase                                    │
    │  ├── Auth (JWT, PIN login for operators)     │
    │  ├── PostgREST (auto API over schema)        │
    │  ├── Storage (scale photos)                  │
    │  └── PostgreSQL 16                           │
    │      ├── RLS policies (per role)             │
    │      ├── CHECK constraints (mass balance)    │
    │      ├── Triggers (derivations, audit)       │
    │      └── Functions (yield, genealogy)        │
    └─────────────────────────────────────────────┘

### Where logic lives

| Logic | Location | Why |
|---|---|---|
| Mass balance enforcement | Postgres CHECK + trigger | An offline client on a stale build cannot bypass it |
| Width-ratio derivation | Postgres function | Single definition, survives frontend rewrites |
| Strip count, kg/m | Postgres function | Same |
| Tolerance evaluation | Postgres trigger | Cannot be skipped by a client |
| Genealogy traversal | Recursive CTE | One query instead of N round trips |
| Form validation | Zod (client) mirroring DB constraints | Fast feedback; DB remains the authority |
| Offline queue | Client (Dexie) | Only place it can live |

**Rule:** if a rule protects data integrity, it goes in the database. The client may
duplicate it for UX, never own it.

---

## 4. Data model

### Core tables

    plant                    -- always 1 for now; keeps multi-plant open
    supplier
    steel_grade
    machine                  -- process_type, plant_id
    shift                    -- name, start_time, end_time, crosses_midnight
    worker                   -- operator/supervisor, pin_hash, badge_code
    pipe_sku                 -- shape, od/width/height, wall, length
                             -- strip_width_mm + kg_per_m FROZEN at creation
    scrap_reason             -- code, label_en, label_ur, process_type
    tolerance_rule           -- process_type, condition, min_pct, max_pct, action

    coil_receipt             -- GRN: supplier, heat_no, grade, dims,
                             -- declared_kg, actual_kg, variance_pct,
                             -- rust_condition, photo_path

    lot                      -- THE CORE TABLE
      id, lot_code, parent_lot_id (self-ref), plant_id,
      lot_type (coil|strip|bundle),
      coil_receipt_id, sku_id,
      weight_kg, width_mm, thickness_mm, length_m, piece_count,
      status (available|in_process|consumed|scrapped),
      location, qr_payload

    job_card                 -- process_type, machine_id, shift_id, worker_id,
                             -- started_at, ended_at,
                             -- status (draft|pending_approval|approved|rejected),
                             -- approved_by, approved_at,
                             -- client_uuid  ← idempotency key

    job_input                -- job_card_id, lot_id, weight_kg
    job_output               -- job_card_id, lot_id, weight_kg
    scrap_entry              -- job_card_id, scrap_reason_id, weight_kg,
                             -- is_derived, photo_path

    quality_check            -- job_card_id, check_type, measured, spec,
                             -- tolerance, passed
    production_output        -- job_card_id, sku_id, bundle_lot_id,
                             -- piece_count, weight_kg, qc_status

    audit_log                -- append only: table, record_id, field,
                             -- old_value, new_value, actor_id, at, device

### Genealogy

`lot.parent_lot_id` self-reference. One coil → several narrower coils → one pickled coil →
one rolled coil → 8 strips → 40 bundles. Any finished bundle traces back to its heat
number by recursive CTE.

**Build this in Phase 1 even though it isn't surfaced until Phase 3.** Retrofitting
genealogy onto flat lot tables is a rewrite.

### The balance constraint

```sql
-- Enforced by trigger on job_card status → approved
sum(job_input.weight_kg)
  = sum(job_output.weight_kg)
  + sum(scrap_entry.weight_kg)
  + coalesce(loss_kg, 0)
-- within a configured epsilon (default 0.5 kg)
```

### Conventions

- All weights in **kg**, all dimensions in **mm**, all lengths in **m**. Display units
  convert; storage never does.
- No hard deletes anywhere. Soft delete or status change only.
- Every mutable table carries `created_at`, `updated_at`, `created_by`.
- Job cards belong to a **shift**, not a calendar date. Night shift crossing midnight must
  not split across reporting days.
- `client_uuid` on every write from a device, unique-indexed. Retries are idempotent by
  construction.

---

## 5. Calculation reference

    Coil length (m)      = kg × 1000 / (7.85 × thickness_mm × width_mm)

    Width-cut output     = input_kg × (new_width / old_width)
    Side trim scrap      = input_kg − Σ output_kg
                           (same engine at HR cutter and slitting)

    Strip width, round   = π × (OD − t)
    Strip width, square  = 2 × (A + B) − 4.3 × t

    Strips per coil      = floor((width − edge_trim) / strip_width)

    Pipe kg/m, round     = (OD − t) × t × 0.02466
    Pipe kg/m, square    = 0.0157 × t × (A + B − 2.86 × t)

    Mill output kg       = pieces × cut_length_m × kg_per_m

**Validation case** — the build must reproduce this exactly:

5,000 kg coil, 1250 × 2.0 mm → 254.8 m. After 2% pickling loss: 4,900 kg. Target SKU
50.8 OD × 2.0, 6 m. Strip width 153.3 mm → 8 strips from 1240 usable mm, 93 kg side trim.
4,807 kg strip × 95% mill yield = 4,567 kg ÷ 2.407 kg/m = 1,897 m ÷ 6 m = **316 pipes**.

---

## 6. Roles and access

| Role | Device | Capability |
|---|---|---|
| `owner` | Phone | Read-only dashboards. No entry. |
| `office` | Laptop | GRN, master data, all reports, exports |
| `supervisor` | Tablet | Approval queue, job cards, exceptions, shift summary |
| `operator` | Wall tablet | One job card at their machine. Nothing else. |

Enforced by Postgres RLS, not by hiding UI. Operators authenticate by **PIN or badge
scan** — never a password, because they will share passwords and destroy the audit trail's
value.

---

## 7. Offline behaviour

**Cached locally (read):** SKUs, machines, shifts, scrap reasons, tolerance rules, open
lots at this machine. Refreshed on connect.

**Queued locally (write):** job cards, scrap entries, quality checks, photos.

**Outbox algorithm:**

1. Write to Dexie with `client_uuid` and `synced = false`
2. Show the operator a success confirmation immediately
3. Background worker attempts push on any connectivity event
4. Server upserts on `client_uuid` — duplicate pushes are no-ops
5. Mark `synced = true`; on permanent failure surface to the supervisor

Conflicts are rare by design: job cards are create-mostly, written once, by one operator at
one machine. Do not add a sync framework for this.

**Sync indicator is mandatory.** Supervisors must be able to see any device offline beyond
a threshold.

---

## 8. Design system

The interface has two audiences with opposite needs. Do not compromise between them —
build both.

### Principles

1. **One number per screen** on operator surfaces. If an operator scrolls or zooms, the
   design failed and they will go back to the paper register.
2. **Colour means status, nothing else.** No decorative colour. A green screen means the
   entry is good; it does not mean "this is the primary section."
3. **Readable at arm's length, in daylight, through a scratched screen protector, with
   oily hands.**
4. **Urdu is not an afterthought.** Shop-floor screens are Urdu-first; office screens are
   English-first. Both are always available.

### Tokens

> **AMENDMENT — 2026-08-09, supersedes the original §8 token block.**
> Source: `Forest Steel ERP.dc.html` (Claude Design project `7f616b9b`), 19 screens.
> The original block specified white surfaces, `#0F5F52` teal, Inter, Noto
> Nastaliq Urdu, a 16px floor minimum and a 72px primary action. Every one of
> those is replaced below. The superseded values are recorded here rather than
> deleted, so a reader who finds `#0F5F52` in an old comment or a git blame can
> see it was retired deliberately and on what authority.
>
> Four substantive changes, with the reasoning the design gives:
>
> - **Urdu is now Noto Naskh Arabic, not Nastaliq** — "chosen over Nastaliq for
>   legibility on scratched screens." Nastaliq's steep baseline slope and heavy
>   stroke contrast are what make it beautiful in print and what make it fail
>   through a scratched protector at arm's length. This is principle 3 beating
>   typographic convention.
> - **Floor body text rises 16px → 19px.** Same reason.
> - **Operator primary action rises 72px → 80px** (88px when it carries a
>   consequence, e.g. "save with a reason").
> - **The page is no longer white.** Three surface families now, keyed to the
>   audience, not one page colour compromised across all three.

Three surface families. §8's opening line — "two audiences with opposite needs,
do not compromise between them" — now extends to the surface itself. A screen
declares its audience once, via `data-density`, and gets the whole family.

    Floor  (operator + supervisor tablets, Urdu, RTL)  -- warm paper
      --bg            #F2F0EC     page
      --surface       #FFFFFF     cards, inputs, keypad keys
      --border        #D8D3C8     2px on floor -- see Border below
      --border-soft   #EAE6DD     row dividers inside a card
      --ink           #16181B     primary text
      --ink-2         #5B554A     secondary text
      --ink-3         #7A746A     hints, timestamps, disabled

    Office (clerk laptop, English, LTR)               -- cool grey
      --bg            #F6F7F8     page
      --surface       #FFFFFF     cards, table body
      --border        #E3E6EA     1px
      --border-soft   #EEF0F2     table row rules
      --ink           #1C2126
      --ink-2         #5B636D
      --ink-3         #8B929C

    Dashboard (owner phone, read-only)                -- dark
      --bg            #16181C
      --surface       #1F2228
      --border        #2C3138
      --ink           #FFFFFF
      --ink-2         #C3C9D1
      --ink-3         #8B929C

    Chrome (the topbar, on every surface family)
      --chrome        #1D2024
      --chrome-fg     #FFFFFF
      --chrome-fg-2   #C3C9D1

    Semantic
      --primary       #E15A12     safety orange -- PRIMARY ACTIONS ONLY
      --primary-fg    #FFFFFF
      --primary-edge  #B74408     the 4px bottom edge on floor buttons; also
                                  the ink tint for "the number you are typing"
      --ok            #14532D     text on ok-surface
      --ok-surface    #E4F2E7
      --ok-border     #A9D3B3
      --ok-dot        #34C759     the online dot, and only that
      --warn          #5C4300     text on warn-surface
      --warn-ink      #8A4A00     an over-limit figure on plain paper
      --warn-surface  #FDF1D2
      --warn-border   #E3C96F
      --danger        #8F2B23     text on danger-surface
      --danger-ink    #B3261E     a returned/rejected figure on plain paper
      --danger-surface #FAE7E4
      --danger-border #E8B0AA

    One accent, three statuses. The accent is for primary actions only -- it is
    never a heading colour, never a highlight, never "the brand on this screen."
    Green, amber and red are reserved for balance status (balanced ·
    over-limit · returned) and never decoration. This is principle 2, unchanged.

    Type
      Latin    Barlow Semi Condensed (400, 500, 600, 700)
      Urdu     Noto Naskh Arabic (400, 500, 600, 700)
      Numeric  IBM Plex Mono -- every weight, tag, code and percentage

    Numbers are mono, not tabular-lining-sans. The reason is physical: the
    printed coil tag wired to the steel is set in a monospace face, and the
    operator's job on the picker screen is to match the number on the glass
    against the number on the tag. Same face, same glyphs, no translation step.
    Mono also gives column alignment for free, which is what tabular-nums bought
    before. Numerals stay Western Arabic (0-9) and LTR in both languages.

    Scale -- floor (operator, supervisor)
      display   48px / 600   -- the number being entered
      h1        30px / 600
      h2        24px / 600
      body      19px / 400   -- NEVER below this on a floor screen
      label     17px / 500
      caption   16px / 400

    Scale -- office (clerk laptop)
      display   34px / 700
      h1        21px / 700
      h2        17px / 600
      body      14.5px / 400
      label     12.5px / 700  -- uppercase, 0.06em tracking
      caption   12.5px / 400

    Two scales, not one. The clerk needs 40 rows of the catalogue on screen; the
    operator needs one number legible from three metres. There is no size that
    serves both, which is why there is no single body size.

    Spacing        4 / 8 / 12 / 16 / 24 / 32 / 48
    Radius         floor  10px controls, 14px cards
                   office 6px controls, 10px cards
    Border         office 1px. FLOOR 2px -- a 1px rule disappears through a
                   scratched protector, which is the whole reason floor cards
                   are outlined rather than shadowed.
    Shadow         none, with ONE exception: the floor primary action carries a
                   4px solid bottom edge in --primary-edge. It is not a shadow;
                   it is a physical affordance for a gloved hand, and it is the
                   only place any offset is permitted.

### Touch targets

| Surface | Minimum |
|---|---|
| Office (laptop) | 36px |
| Supervisor (tablet) | 48px |
| **Operator (wall tablet)** | **64px** |
| Operator keypad key | 66px, 80px when the keypad is the whole screen |
| Operator primary action | **80px**, full width — 88px when it carries a consequence |

Nothing tappable under 64px on a floor screen. Primary targets 80–96px, for
gloved hands.

### The operator screen — reference layout

    ┌──────────────────────────────────┐
    │ ● Synced      Pickling · Shift A │  ← status bar, 48px
    ├──────────────────────────────────┤
    │                                  │
    │  COIL-2026-0847                  │  ← scanned lot, 18px
    │  In: 4,980 kg · 1180 mm          │  ← context, 16px, ink-2
    │                                  │
    │  ┌────────────────────────────┐  │
    │  │                            │  │
    │  │        4,882               │  │  ← 40px display, tabular
    │  │         kg                 │  │
    │  └────────────────────────────┘  │
    │                                  │
    │  Loss 98 kg · 1.97%   ✓ Normal   │  ← live derived, --ok
    │                                  │
    │  ┌───┬───┬───┐                   │
    │  │ 1 │ 2 │ 3 │                   │  ← keypad, 64px cells
    │  ├───┼───┼───┤                   │
    │  │ 4 │ 5 │ 6 │                   │
    │  ├───┼───┼───┤                   │
    │  │ 7 │ 8 │ 9 │                   │
    │  ├───┼───┼───┤                   │
    │  │ · │ 0 │ ⌫ │                   │
    │  └───┴───┴───┘                   │
    │                                  │
    │  ┌────────────────────────────┐  │
    │  │        SAVE                │  │  ← 72px, --primary
    │  └────────────────────────────┘  │
    └──────────────────────────────────┘

Notes on this screen:

- The **derived loss updates as they type**. This is the single most valuable interaction
  in the system — the operator sees the consequence of their entry before committing it.
- The tolerance verdict (`✓ Normal` / `⚠ Check` / `✕ Approval needed`) appears inline, in
  `--ok` / `--warn` / `--danger`. Never a modal.
- A number outside tolerance does not block saving. It requires a reason code, then routes
  to approval. **Never prevent an operator from recording reality.**
- No back button, no menu, no navigation. Scan → enter → save → next.

### Office and supervisor screens

Standard shadcn/ui density. Data tables, filters, date ranges. The constraint here is
different: these users need **information density**, not touch targets. Do not apply
operator spacing to office screens.

### RTL

Tailwind logical properties throughout (`ms-`, `me-`, `ps-`, `pe-` — never `ml-`, `pr-`).
Set `dir` on `<html>` from the language. Numerals stay Western Arabic (0–9) in both
languages — factory floors read them that way.

---

## 9. Module structure

    src/
      app/                    routing, providers, layout shells
      features/
        auth/                 login, PIN entry, role guards
        master-data/          suppliers, grades, machines, shifts,
                              workers, SKUs, scrap reasons, tolerances
        receipt/              GRN entry, derived length, variance flag
        lots/                 lot browser, genealogy tree, QR
        job-cards/
          engine/             ← ONE generic engine
          configs/            six process configurations
        scrap/                entry, reason codes
        quality/              thickness check at slitting
        approvals/            supervisor queue
        reports/              yield, scrap, theoretical-vs-actual,
                              reconciliation
        dashboard/            owner view
      shared/
        ui/                   shadcn + NumericKeypad, LotScanner,
                              WeightDisplay, ToleranceBadge, SyncIndicator
        offline/              dexie schema, outbox, sync worker
        calc/                 formula helpers (mirror of DB functions)
        i18n/                 en.json, ur.json
        lib/                  supabase client, generated types

**The job card engine is built once and configured six times.** Do not write six screens.
Each config declares: which weights are entered vs derived, which scrap categories apply,
which tolerance rules bind, and what the output lot looks like.

---

## 10. Phase 1 acceptance

The build is done when all four hold:

1. A coil traces from receipt to finished bundle with weight accounted at every stage
2. Every job card balances, enforced by the database
3. All four reports produce correct figures against real historical coils
4. A job card completes with the network disconnected and syncs correctly on reconnect

Item 4 needs an automated Playwright test, not a manual check. The scenario that breaks in
production: enter offline, close the tablet, reopen an hour later, reconnect.
