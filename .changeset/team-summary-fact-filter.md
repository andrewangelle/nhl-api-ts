---
'@nhl-api-ts/sdk': patch
'@nhl-api-ts/cli': patch
---

`teamSummary` now defaults `factCayenneExp` to `gamesPlayed>=1`. The stats API rejects strict comparisons such as `gamesPlayed>1` with `Unsupported request (FACT_FILTER)`, so every call that used the old default failed with a 400.
