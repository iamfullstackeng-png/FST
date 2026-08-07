# reports

Exactly four reports. SYSTEM_DESIGN §9, DP-01 M16.

1. Coil-to-pipe yield — one coil, six stages. The headline.
2. Scrap by process by shift.
3. Theoretical vs actual pipe count — gap attributed stage by stage.
4. Scrap reconciliation — reported scrap vs scrap sold.

**Belongs here:** the presentation layer only. The figures come from Postgres
views so the logic stays with the data.

**Notes:** a fifth report dilutes the demo. Date ranges snap to shift
boundaries, never midnight.
