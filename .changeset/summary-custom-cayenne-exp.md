---
'@nhl-api-ts/sdk': minor
---

**Stats**: `goalieStatsSummary` now sends `defaultCayenneExp` as given and no longer adds a `franchiseId` clause to it, as `skaterStatsSummary` already did. `skaterStatsSummary` and `goalieStatsSummary` now also send an empty `defaultCayenneExp` as given instead of `franchiseId=<id> and `, which the stats API rejected with a 400.
