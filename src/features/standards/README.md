# standards — item 9

The settings the client controls without a developer. Every calculation reads
from here rather than from a constant in code.

## Two thirds of this module already existed

The brief lists four groups of settings. Four of the six panels edit things that
were already in the schema, doing real work — they were simply not reachable from
any screen. Duplicating them would have given the plant two numbers named
"expected loss", one of which drives the balance engine and one of which does
nothing, and the client would have no way to tell which they had just edited.

| panel                                            | where it actually lives                      | new?    |
| ------------------------------------------------ | -------------------------------------------- | ------- |
| Production constants                             | `production_standard`                        | **new** |
| Expected loss % per process, per rust condition  | `tolerance_rule`, the `ok` bands             | no      |
| Edge trim allowance                              | `process_setting.edge_trim_mm`               | no      |
| Per machine — electricity, workers, running cost | four columns on `machine`                    | columns |
| Labour — job titles and monthly salary           | `labour_role`                                | **new** |
| Shift hours                                      | derived from `shift.start_time` / `end_time` | view    |

**Expected loss** is `tolerance_rule` with `condition_key` set to the rust
condition: pickling at light rust is expected to lose 1.0–1.5%, heavy 2.5–4.0%,
seeded at 0008 and selected per card by `fn.job_card_condition_key`. Editing it
here changes what the system counts as normal, which is exactly what the setting
should do. Only the `ok` bands are editable: `reason_required` and
`approval_required` are the plant's escalation policy, and putting all three in
one table would let a clerk quietly widen the band that decides whether a
supervisor gets called.

**Edge trim** was unreachable for a different reason — 0016 left `process_setting`
with RLS enabled and no policies at all, flagged in its own comment as "until M18
writes them". 0050 writes them.

**Shift hours are read-only here**, and the screen says why. The shift table
already records start and end times, and `crosses_midnight` is generated from
them; a stored `hours` number would be a third statement about when the shift
runs, and the first one edited alone would be the one nobody notices is wrong.
Editing shift times needs a master-data config, which belongs in that module.

**Labour roles are not `worker.role`.** That is the `user_role` enum deciding
what a person may write — an authorisation fact. "Mill helper, 42,000 a month" is
a payroll fact about a job, and a plant has far more job titles than permission
levels. Loading salaries onto the auth enum would mean a migration every time the
plant invents one.

## What the standards now actually drive

A setting nothing reads is a text box that lies. Both new constants have real
consumers:

- `fn.standard_pipe_length_m()` was a named constant in 0044, which said in as
  many words that item 9 would replace its body with a lookup and that no caller
  would change. It does, and none did. It is now also the **column default for
  `pipe_sku.cut_length_m`**, so a new SKU is created at the plant's standard —
  and freezes it there, because SD-01 §4 exists so that correcting a setting
  cannot restate what a card was already produced against.
- `fn.steel_density()` reads the row, falling back to `calc.steel_density()`.

The lookup lives in `fn` and not in `calc` because 0003_calc's pgTAP suite
asserts that **every** function in schema `calc` is `IMMUTABLE`, so those
functions stay usable in generated columns and CHECK constraints. A density an
owner can edit is not immutable. To avoid two copies of the coil-length formula,
`calc.coil_length` gained a `density` argument and the original three-argument
form delegates to it; `fn.coil_length_m` delegates to the same expression at the
plant's standard.

### One thing deliberately left

`fn.derive_outputs` still sets `lot.length_m` through the three-argument
`calc.coil_length`, so editing the density does not restate a lot's derived
length. Re-pointing it is a one-line change — `0019_assert_balance_guard.sql`
line 88 — but that function is a ~230-line body which items 4–6 are actively
working inside, and forking it into a second migration to change one call would
leave two copies of the balance engine under two authors. Named here as a single
next step rather than done as a race.

## Blank is not zero

Running through the whole module: a machine with no consumption figure recorded
is not a machine that uses no electricity, and a job title with no salary entered
is not one that pays nothing. Empty inputs are written as `NULL`, and the screen
renders `NULL` as "not recorded".

Reading is every staff role's; writing is the office's, and the screen says so up
front rather than after a failed save — the lesson Goods In paid for.
