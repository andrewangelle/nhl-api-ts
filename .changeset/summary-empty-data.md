---
'@nhl-api-ts/sdk': patch
---

**Stats**: `teamSummary` and `skaterStatsSummary` now return `[]` instead of `undefined` when the response has no `data`, like `goalieStatsSummary` and every other stats API method that unwraps `data`.
