# The demo

One flow, three acts, about eight minutes. It follows a single coil from an
operator's wall tablet, through the supervisor who has to sign off on it, to the
office screen that can say where every kilogram of it went.

Everything below has been driven end to end in a real browser. Nothing in it is
mocked, and no screen in the path shows a number a database did not produce.

---

## Preflight — do this before they arrive

Three commands. Budget five minutes, not five seconds.

```bash
npx supabase status          # the stack must be up
pnpm demo:seed               # loads the plant, prints THE COIL TO OPEN
pnpm dev                     # http://localhost:5173 unless you pass --port
```

`pnpm demo:seed` ends with something like:

```
    THE COIL TO OPEN:  COIL-2026-0013
    6 generations, 14 descendants — coil to bundle
```

**Write that code on your hand.** It changes every time you re-seed — lot codes
are generated, so a run sheet that named a fixed one would send you to a coil
that traces back two generations and shows nothing.

The seed prints which database it is touching. Check the port matches
`VITE_SUPABASE_URL` in `.env.local`. Seeding the wrong stack looks like complete
success and leaves the app showing an empty plant.

Re-running `pnpm demo:seed` is safe and idempotent — it purges the `DEMO-` data
first. **Re-seed between rehearsals**, or the queue fills with cards you saved
while practising.

### Credentials

**One login for the whole system**, at `/login`. The role comes from the account
and the sidebar shows what that account can reach.

| Who | Sign in with |
|---|---|
| Office (clerk) | `office@foreststeel.local` / **forest123** |
| Supervisor | `supervisor@foreststeel.local` / **forest123** |
| Owner | `owner@foreststeel.local` / **forest123** |

**The shop floor is the one exception.** `/operator/pickling` is a wall tablet
bolted to a machine, and it asks for a **6-digit PIN — `123456`** — on the same
keypad used for weights. There is no password field on that screen at all.

Say that out loud when you show it: §6 gives operators a PIN and never a
password, because shared passwords destroy the audit trail, and an
unattributable weight is the one thing this system cannot tolerate.

### The sidebar

Read it top to bottom before you click anything — it is the factory:

    PRODUCTION LINE   1 Goods in · 2 HR cutter · 3 Pickling ·
                      4 Rolling · 5 Slitting · 6 Pipe mill
    INVENTORY         Stock (live count) · Traceability
    SUPERVISION       Approvals (live count, amber when work waits)
    MASTER DATA       Catalogue
    INSIGHT           Reports · Dashboard

The numbers match the numbers painted on the machines. Stages 1, 2, 4, 5 and 6
are dimmed because their job card is not built — the data behind them is real,
and the genealogy proves it.

---

## Act 1 — the operator, at the pickling line

*Frame it first: this is a wall tablet, bolted to a machine, seen by a man with
oily gloves through a scratched screen protector. There is no menu and no back
button on purpose.*

1. Open `/operator/pickling` — or from the office app, **Pickling** in the
   sidebar, then **Open the wall tablet**.
2. Type **123456** on the keypad. It signs in on the sixth digit; there is no
   button to press.
3. The coil picker lists only what is queued at this machine. **The tag number
   is the biggest thing on the row** — say why: he is matching it against the
   paper tag wired to the coil, and it is set in the same typeface as the tag.
4. Pick the first coil.
5. Now type a weight on the keypad, slowly. **Watch the left-hand panel while
   you type.** The loss and the percentage recompute on every keystroke.

   Type a weight about **3% below** the input — if it came in at 2,480, type
   **2,401**.

6. The verdict turns amber and states three things: the machine's limit, this
   record's actual loss, and **how many kilograms over that is**. Then it says
   the record will not be held.

   *This is the line worth pausing on.* An out-of-tolerance weight never blocks
   an operator. It asks for a reason and routes to a supervisor. A system that
   refuses to record reality is a system that gets a paper register kept beside
   it.

7. Press **Save**. Note the button got bigger — it is 88px rather than 80px
   because this save carries a consequence.

**What to say if asked about offline:** it queues on the device and syncs when
signal returns, and the office screen shows both when the operator entered it and
when the server received it — a card typed at 06:00 in a dead spot and pushed at
14:00 reads as eight hours late rather than as fresh. **Do not turn the wifi off
to prove it.** That path is built but not rehearsed, and a demo is not the place
to find its edges.

**If the tolerance question comes up — the band cuts both ways.** A pickling loss
of 0.8% is flagged just as a 3% loss is. That is deliberate and worth saying out
loud, because it reads as fussiness until you explain it: a suspiciously *low*
loss almost always means the weight-out was copied from the weight-in rather than
read off the scale. A system that only looks upward catches the careless and
misses the lazy. (Verified against the live bands: 1.2% passes, 0.8% and 3.0%
ask for a reason, 6.0% needs a supervisor.)

---

## Act 2 — the supervisor

*Frame it: he used to keep the register. Now only the exceptions reach him.*

1. New tab (or sign out), open `/login`, sign in as
   `supervisor@foreststeel.local` / **forest123**, then click **Approvals**.
2. The card you just saved is in the queue, and the sidebar badge has gone up. The count badge is amber because
   work is waiting.
3. Click it. The detail panel shows the whole equation — in, out, scrap, loss —
   and the operator's reason **verbatim**.
4. Point out what he *cannot* do: **there is no way to edit the weight.** Accept
   or return, nothing else. The operator's entry is testimony, and a supervisor
   who can quietly correct it is a supervisor who can quietly cover a theft.
5. Press **Approve**.

---

## Act 3 — the answer the owner has never had

*This is the close. Slow down.*

1. Click **Traceability** in the sidebar.
2. Paste the coil code from preflight into **Search code**.
3. Click the row.

The right panel opens the whole journey by itself — coil, through every stage,
down to the strips and the finished bundles, with the piece count on each.

**Read the amber lines out.** At every generation the panel states how many
kilograms are unaccounted for between a parent and its children. That is the
entire product in one screen: not "we track production", but *five thousand
kilograms came in, here is where every one of them went, and here is exactly
where they stopped adding up.*

Finish on the mass balance: `input = output + scrap + loss`. It is enforced in
Postgres, not in the browser. A job card that does not balance cannot close, and
an offline tablet running an old build cannot get around it.

---

## What not to click

Honest gaps. Better to name them than to be caught by them.

- **Goods in**, **Rolling**, **Slitting**, **Pipe mill**, **Reports** and
  **Dashboard** are designed, not built. They are dimmed in the sidebar. They open a page
  that says which module they need. That is deliberate — showing the design's
  sample figures would put numbers on screen that no database produced. If the
  nav item looks dim, that is why.
- **Only pickling has a job card.** The other five stages exist in the data (the
  genealogy proves it) but have no operator screen yet. If asked: the engine is
  config-driven and the remaining five are configuration, not new code.
- **The keypad has a decimal point**, not a clear key. Whole-kilogram entry is
  the common case but the scale can read tenths, and refusing to record them
  would be the wrong trade.

## If something goes wrong

| Symptom | Do this |
|---|---|
| Coil picker is empty | Re-run `pnpm demo:seed`. Check the port it prints. |
| A screen bounces you to `/login` | The session expired. Sign in again; nothing is lost. |
| Save says saved but the queue never shows it | The push failed and it is sitting in the outbox. Check the browser console for a 4xx on `submit_pickling_card`. |
| A screen is blank | Hard reload. The dev server hot-reloads state away sometimes; the data is fine. |
| Queue is full of practice cards | `pnpm demo:seed` again — it purges first. |

**Rehearse the whole thing once, end to end, on the machine you will present
from.** The flow is covered by `e2e/demo-flow.spec.ts`, so you can also just run
`pnpm e2e` and watch it pass before you walk in.
