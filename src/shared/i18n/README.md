# shared/i18n

react-i18next setup, `en.json` and `ur.json`. SYSTEM_DESIGN §8, §9.

**Notes:** shop-floor screens are Urdu-first, office screens English-first, both
always available. `dir` on `<html>` follows the language. Numerals stay Western
Arabic (0–9) in both languages — factory floors read them that way.

Where a real Urdu string is not available, use the key prefixed `TODO_UR_` so it
is greppable and visibly broken rather than silently English.
