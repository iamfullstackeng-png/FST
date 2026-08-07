# shared/ui

shadcn/ui primitives plus the components SYSTEM_DESIGN §8 names:
`NumericKeypad`, `LotScanner`, `WeightDisplay`, `ToleranceBadge`,
`SyncIndicator`.

**Notes:** three density modes — office 36px, supervisor 48px, operator 64px
(72px for the operator primary action). Do not apply operator spacing to office
screens; those users need information density, not touch targets.

Flat surfaces, 1px borders, no shadows, no gradients. Only the four semantic
colours. Logical properties only (`ms-`, `me-`, `ps-`, `pe-`) — this is an RTL
app.
