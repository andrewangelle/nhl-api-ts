---
"@nhl-api-ts/scraper": patch
---

Bugfixes:

- CSV: an empty object ({}) disappeared from the file.
- CSV: a column named like an object built-in (toString, constructor) put function toString() { [native code] } into rows that lacked that field.
- CSV: escapeCell had a branch whose result no input could tell apart from the rest of the function.