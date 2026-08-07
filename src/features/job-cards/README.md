# job-cards

The six process stages, built as ONE engine configured six times.
SYSTEM_DESIGN §9, DP-01 M10/M11.

- `engine/` the declarative engine: renders the screen, wires derivations,
  evaluates tolerance, writes the lots
- `configs/` six process configurations

**Belongs here:** nothing process-specific outside `configs/`. DP-01 M11 — "If
any of these needs engine changes, the engine abstraction is wrong; fix the
engine rather than special-casing."

**Notes:** enter two, derive the third. The engine never accepts input, output
and scrap together — one is always computed and locked, so the balance cannot
be satisfied by fudging. Derived values update as the operator types.
