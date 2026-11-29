---
'@nhl-api-ts/scraper': minor
---

Initial release. `createNHLScraperClient()` downloads play-by-play and shift chart data per game, by season range or game id, as `json`, `json.gz` or `csv`. It skips games already on disk, retries with backoff and records failures for `retryFailures()`.
