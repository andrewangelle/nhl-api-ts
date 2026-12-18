# @nhl-api-ts/scraper

## 0.1.6

### Patch Changes

- Updated dependencies [[`1beb88f`](https://github.com/andrewangelle/nhl-api-ts/commit/1beb88f946dce0eae20819cd57011699becbc503)]:
  - @nhl-api-ts/sdk@0.9.0

## 0.1.5

### Patch Changes

- Updated dependencies [[`821eaad`](https://github.com/andrewangelle/nhl-api-ts/commit/821eaad9175f8e14f1a3dcc53fa7d236f44794fd)]:
  - @nhl-api-ts/sdk@0.8.0

## 0.1.4

### Patch Changes

- Updated dependencies [[`fc73c26`](https://github.com/andrewangelle/nhl-api-ts/commit/fc73c2666e8ca5e90959f6d7eae21fe3be839959), [`5618af0`](https://github.com/andrewangelle/nhl-api-ts/commit/5618af0a7cfabbe0bb51a2ceb4168502ee62873d)]:
  - @nhl-api-ts/sdk@0.7.0

## 0.1.3

### Patch Changes

- Updated dependencies [[`73a4c70`](https://github.com/andrewangelle/nhl-api-ts/commit/73a4c70d5b42a80add82612b6091bef220246fbb), [`acf626a`](https://github.com/andrewangelle/nhl-api-ts/commit/acf626ae85ed20bdbca002afe6f33e62270f16dc)]:
  - @nhl-api-ts/sdk@0.6.0

## 0.1.2

### Patch Changes

- Updated dependencies [[`d5be4f6`](https://github.com/andrewangelle/nhl-api-ts/commit/d5be4f63e3be64bc3c9e0b3332b97df1a7e42d8c)]:
  - @nhl-api-ts/sdk@0.5.0

## 0.1.1

### Patch Changes

- [#27](https://github.com/andrewangelle/nhl-api-ts/pull/27) [`b9bf9e8`](https://github.com/andrewangelle/nhl-api-ts/commit/b9bf9e81d311747afae79f247be3a4a59be15a9f) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Bugfixes:
  
  - CSV: an empty object ({}) disappeared from the file.
  - CSV: a column named like an object built-in (toString, constructor) put function toString() { [native code] } into rows that lacked that field.
  - CSV: escapeCell had a branch whose result no input could tell apart from the rest of the function.
- Updated dependencies [[`d8e0a97`](https://github.com/andrewangelle/nhl-api-ts/commit/d8e0a9711ca153584c5c59c9b7d1e70ce5070393)]:
  - @nhl-api-ts/sdk@0.4.3

## 0.1.0

### Minor Changes

- [#21](https://github.com/andrewangelle/nhl-api-ts/pull/21) [`91c3588`](https://github.com/andrewangelle/nhl-api-ts/commit/91c358850ef77e1eab801b198774c20d70c21225) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Initial release. `createNHLScraperClient()` downloads play-by-play and shift chart data per game, by season range or game id, as `json`, `json.gz` or `csv`. It skips games already on disk, retries with backoff and records failures for `retryFailures()`.

### Patch Changes

- Updated dependencies [[`91c3588`](https://github.com/andrewangelle/nhl-api-ts/commit/91c358850ef77e1eab801b198774c20d70c21225)]:
  - @nhl-api-ts/sdk@0.4.1
