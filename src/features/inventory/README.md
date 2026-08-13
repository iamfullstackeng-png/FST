# inventory — item 7

Finished pipe: what is on hand, and what moved.

## It owns no table

A bundle arriving in the yard is already recorded twice, deliberately: as a
`lot` of type `bundle`, and as the `production_output` row `fn.record_mill_output`
writes from the pipe mill's job card. Between them they carry everything this
module shows — SKU, piece count, weight, where it is standing, which card made
it, and through `parent_lot_id`, which coil it came off.

So there are three views and no writes:

| view               | question                                                 |
| ------------------ | -------------------------------------------------------- |
| `v_stock_on_hand`  | every bundle standing in the yard, one row each          |
| `v_stock_by_sku`   | what is on hand right now, per product                   |
| `v_stock_movement` | what came in and what left, per business day and product |

`v_stock_by_sku` is built on `v_stock_on_hand` rather than re-joining the tables,
so a total and the bundles behind it cannot disagree.

**The contract with the pipe mill held.** Item 6 was not asked to write anywhere
new. These views read what it already produces.

## Not `v_report_stock`

0035's stock report stays, and answers a different question: every lot of every
type, grouped by where it stands. That is "what steel is in this factory". This
is finished goods — which product, how many pieces, how many metres, off which
coil — and grouping by `lot_type` cannot answer it because it never joins the SKU.

## Two rules that shaped the code

**Length is never a literal.** Every length is `pieces × cut_length`, and the cut
length is `coalesce(pipe_sku.cut_length_m, fn.standard_pipe_length_m())`. The
SKU's figure is frozen at creation (SD-01 §4) — it is the length those pipes were
actually made at, and what their weight was derived from. Recomputing stock
against today's standard would restate metres that left the mill last year. The
standard is the fallback, and it is item 9's editable row. `6.096` appears
nowhere in this feature.

**A failed load never renders as "no stock".** "Nothing in stock" is a sentence a
clerk acts on by refusing an order. Every read throws rather than returning `[]`,
and `DataPanel` has three states: loading, failed with the message and a retry,
and a genuinely empty result that a query actually answered.

## Where "out" is weak, and it says so on the screen

Phase 1 has no dispatch module — nothing records a truck leaving. What is
observable is a bundle lot that is no longer `available`: consumed by a later
card, or scrapped. So `out` means **left stock**, dated by `lot.updated_at`,
which is when it left only if nothing has touched the row since. The screen
prints that caveat above the table. When dispatch lands it writes a real event
with a real date and the out side reads that instead.
