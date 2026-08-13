# coil-history — item 8

One coil, receipt to pipe. The demo's closing screen.

```
Received     2,400 kg   Amreli Steels · H-88214
HR cutter    2,300 kg   −100 kg
Pickling     2,254 kg   −46 kg
Rolling      2,230 kg   −24 kg · 2.000 → 1.600 mm
Slitting     2,180 kg   −50 kg · 12 strips
Pipe mill    2,050 kg   −130 kg · 340 pipes · 2,072.640 m

Total loss     350 kg   (14.58% of what was received)
```

Every number was already in the database. What did not exist was them in one
column, in the order the steel moved, with the gaps named.

## A journey, not a tree

The genealogy tree already draws this lineage and is the right shape for "what
came out of what". It is the wrong shape for _"2,400 kg went in, 2,050 came out,
where did 350 go"_ — a tree spreads that across twelve branches and leaves the
reader to subtract. Same data, different shape, and the shape is the whole
contribution.

## Built on what exists

- **The chain** is `fn.lot_descendants`. No second recursive walk: one that
  eventually disagreed with the genealogy tree about what a descendant is would
  surface as a loss figure.
- **The stage detail** is `<ProcessLog jobCardId=… />` — the same component the
  approval queue and the lots browser render. Nothing here re-draws a weight, a
  verdict or a loss. `fn.coil_journey` returns `job_card_ids` precisely so the
  screen can hand them over instead of duplicating the renderer.
- **The arithmetic** is in SQL. The deltas, the cumulative loss and its
  percentage all come from `public.coil_journey(lot_id)`, so there is one
  artefact to check — and `coil-journey.test.ts` checks it against the worked
  example above.

## The three states, and why none of them is zero

|                   |                                                                  |
| ----------------- | ---------------------------------------------------------------- |
| `reached = false` | the steel has not got here. Every figure `NULL`.                 |
| `reached = true`  | cards exist; the figures are what they recorded                  |
| `loss_kg IS NULL` | cards exist and recorded **no loss figure** — not a loss of zero |

A row of zeros for a stage that has not run would tell the owner his rolling mill
turned 2,230 kg into nothing. Six rows always come back, always in process order,
and an unreached one says so in words.

Two more marks the screen can show, because hiding them would overstate the
figures: `unapproved_cards` (the row includes cards a supervisor has not accepted
— the steel moved whether or not the paperwork cleared) and `has_mixed_cards` (a
card here also consumed another coil's steel, so its scrap is the card's and is
attributed in full to both journeys).

## Reachability

One click, from both directions: a **History** link on every coil row in the lots
browser, and the coil link on every bundle in finished stock. Coils only — a
strip has no receipt of its own, so the link there would open a screen whose
first row could only say "not reached".

## What must never appear

"No heat number on this chain" is a claim about the plant's records. The fetch
throws rather than returning `[]`, so a failed request renders as _the journey
did not load_ — a fact about the network — with the message and a retry. An empty
result renders as _no coil with that reference is visible to this account_, which
is a different sentence again.
