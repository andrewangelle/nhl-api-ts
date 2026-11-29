# @nhl-api-ts/scraper

## 0.1.0

### Minor Changes

- [#21](https://github.com/andrewangelle/nhl-api-ts/pull/21) [`91c3588`](https://github.com/andrewangelle/nhl-api-ts/commit/91c358850ef77e1eab801b198774c20d70c21225) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Initial release. `createNHLScraperClient()` downloads play-by-play and shift chart data per game, by season range or game id, as `json`, `json.gz` or `csv`. It skips games already on disk, retries with backoff and records failures for `retryFailures()`.

### Patch Changes

- Updated dependencies [[`91c3588`](https://github.com/andrewangelle/nhl-api-ts/commit/91c358850ef77e1eab801b198774c20d70c21225)]:
  - @nhl-api-ts/sdk@0.4.1
