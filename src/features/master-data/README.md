# master-data

Suppliers, grades, machines, shifts, workers, scrap reasons, tolerance rules.
SYSTEM_DESIGN §9, DP-01 M05.

**Belongs here:** one generic list-and-drawer engine plus one config per entity.
Seven screens written by hand would be seven places for the same bug.

- `engine/` the generic table, drawer and form
- `configs/` one declarative config per entity
- `hooks/` TanStack Query hooks per entity

**Does not belong here:** `pipe_sku`. It is DP-01 M06 and needs its own
treatment because `strip_width_mm` and `kg_per_m` are frozen at creation and
editing must version rather than mutate.
