# dashboard

The owner view. SYSTEM_DESIGN §9, DP-01 M17.

**Belongs here:** read-only, phone-first, glanceable. Today's tonnage in and
out, yield vs last week, scrap by stage, pipes by SKU, exceptions pending.

**Does not belong here:** anything tappable that changes data. SYSTEM_DESIGN §6
— owner is read-only, enforced by RLS. If the owner has to think about how to
use it, it has failed.
