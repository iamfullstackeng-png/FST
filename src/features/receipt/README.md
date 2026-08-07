# receipt

Goods-received note. The only place raw steel enters the system.
SYSTEM_DESIGN §9, DP-01 M07.

**Belongs here:** the GRN form, the receipt register with its variance column,
and coil detail.

**Notes:** length derives live from weight and dimensions as the operator types
(`calc.coilLength`). Variance beyond ±1% is flagged — coils routinely run 1–3%
under and nobody checks today. Rust condition is mandatory: it selects the
pickling tolerance band later.
