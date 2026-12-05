---
"@nhl-api-ts/sdk": patch
---

Bugfixes:

- filter.status() with no options left a dangling and in the stats query, so the API returned a 400.
- Quotes in filter values (nationality, homeRoad, shootCatch) weren't escaped. A ' broke the query or changed which rows it matched.
- filter.draft(year, 0) silently dropped the round.