# @nhl-api-ts/cli

## 0.6.2

### Patch Changes

- Updated dependencies [[`1beb88f`](https://github.com/andrewangelle/nhl-api-ts/commit/1beb88f946dce0eae20819cd57011699becbc503)]:
  - @nhl-api-ts/sdk@0.9.0
  - @nhl-api-ts/scraper@0.1.6

## 0.6.1

### Patch Changes

- [#43](https://github.com/andrewangelle/nhl-api-ts/pull/43) [`df13912`](https://github.com/andrewangelle/nhl-api-ts/commit/df1391225ca53354a4241f37c4dc0d2022bfa646) Thanks [@andrewangelle](https://github.com/andrewangelle)! - `teamSummary` now defaults `factCayenneExp` to `gamesPlayed>=1`. The stats API rejects strict comparisons such as `gamesPlayed>1` with `Unsupported request (FACT_FILTER)`, so every call that used the old default failed with a 400.
- Updated dependencies [[`5b5c856`](https://github.com/andrewangelle/nhl-api-ts/commit/5b5c85693f850999fcfda1af9e7afa3709bc6e87), [`df13912`](https://github.com/andrewangelle/nhl-api-ts/commit/df1391225ca53354a4241f37c4dc0d2022bfa646)]:
  - @nhl-api-ts/sdk@0.8.1

## 0.6.0

### Minor Changes

- [#41](https://github.com/andrewangelle/nhl-api-ts/pull/41) [`821eaad`](https://github.com/andrewangelle/nhl-api-ts/commit/821eaad9175f8e14f1a3dcc53fa7d236f44794fd) Thanks [@andrewangelle](https://github.com/andrewangelle)! - The stats leaders endpoints now require a season and game type: `skaterLeaders`/`goalieLeaders` take a required `season` and an optional `gameType` (default 2), and the CLI's `--season` is required. Goalie `timeOnIce` and `gamesPlayed` leaders are removed; the API no longer supports them.

### Patch Changes

- Updated dependencies [[`821eaad`](https://github.com/andrewangelle/nhl-api-ts/commit/821eaad9175f8e14f1a3dcc53fa7d236f44794fd)]:
  - @nhl-api-ts/sdk@0.8.0
  - @nhl-api-ts/scraper@0.1.5

## 0.5.1

### Patch Changes

- Updated dependencies [[`fc73c26`](https://github.com/andrewangelle/nhl-api-ts/commit/fc73c2666e8ca5e90959f6d7eae21fe3be839959), [`5618af0`](https://github.com/andrewangelle/nhl-api-ts/commit/5618af0a7cfabbe0bb51a2ceb4168502ee62873d)]:
  - @nhl-api-ts/sdk@0.7.0
  - @nhl-api-ts/scraper@0.1.4

## 0.5.0

### Minor Changes

- [#34](https://github.com/andrewangelle/nhl-api-ts/pull/34) [`acf626a`](https://github.com/andrewangelle/nhl-api-ts/commit/acf626ae85ed20bdbca002afe6f33e62270f16dc) Thanks [@andrewangelle](https://github.com/andrewangelle)! - **Misc**: `misc.games` now requires a `gameId`. The stats API `game` endpoint now returns a 400 `Invalid filter` for any filter without an exact game id clause. The `season`, `gameType`, `teamId`, `startDate`, `endDate` and `cayenneExp` filters remain and are joined to the id with `and`, so the result is that one game if it matches them all, otherwise empty. The CLI `misc games` command takes a required `<game-id>`.

### Patch Changes

- Updated dependencies [[`73a4c70`](https://github.com/andrewangelle/nhl-api-ts/commit/73a4c70d5b42a80add82612b6091bef220246fbb), [`acf626a`](https://github.com/andrewangelle/nhl-api-ts/commit/acf626ae85ed20bdbca002afe6f33e62270f16dc)]:
  - @nhl-api-ts/sdk@0.6.0
  - @nhl-api-ts/scraper@0.1.3

## 0.4.0

### Minor Changes

- [#29](https://github.com/andrewangelle/nhl-api-ts/pull/29) [`d5be4f6`](https://github.com/andrewangelle/nhl-api-ts/commit/d5be4f63e3be64bc3c9e0b3332b97df1a7e42d8c) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Update the EDGE shot-speed `sortBy` buckets to the NHL's new names: `90-100`, `80-90` and `70-80` (were `90-99`, `80-89` and `70-79`, which now return 404). Applies to `edge.skaterShotSpeedTop10` and `edge.teamShotSpeedTop10`.

### Patch Changes

- Updated dependencies [[`d5be4f6`](https://github.com/andrewangelle/nhl-api-ts/commit/d5be4f63e3be64bc3c9e0b3332b97df1a7e42d8c)]:
  - @nhl-api-ts/sdk@0.5.0
  - @nhl-api-ts/scraper@0.1.2

## 0.3.0

### Minor Changes

- [#23](https://github.com/andrewangelle/nhl-api-ts/pull/23) [`8f1bae2`](https://github.com/andrewangelle/nhl-api-ts/commit/8f1bae2af84b35e429483b637dea7f70b1b5a85e) Thanks [@andrewangelle](https://github.com/andrewangelle)! - `scrape` flags now match the `@nhl-api-ts/scraper` option names. Breaking: `--storage` is now `--out-dir`, `--request-delay` is now `--request-delay-ms`, and the `shifts` source is now `shift-chart-data`. New: `--game-types` (comma separated, default `2,3`) sets which game types `--seasons` includes.

## 0.2.0

### Minor Changes

- [#21](https://github.com/andrewangelle/nhl-api-ts/pull/21) [`91c3588`](https://github.com/andrewangelle/nhl-api-ts/commit/91c358850ef77e1eab801b198774c20d70c21225) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Add the `scrape` command: `nhl-api-ts scrape pbp|shifts (--seasons <first> [last] | --games <id...> | --retry-failures) [--storage <dir>] [--format json|json.gz|csv]`. It runs `@nhl-api-ts/scraper`.

### Patch Changes

- Updated dependencies [[`91c3588`](https://github.com/andrewangelle/nhl-api-ts/commit/91c358850ef77e1eab801b198774c20d70c21225), [`91c3588`](https://github.com/andrewangelle/nhl-api-ts/commit/91c358850ef77e1eab801b198774c20d70c21225)]:
  - @nhl-api-ts/scraper@0.1.0
  - @nhl-api-ts/sdk@0.4.1

## 0.1.0

### Minor Changes

- [#19](https://github.com/andrewangelle/nhl-api-ts/pull/19) [`858ab92`](https://github.com/andrewangelle/nhl-api-ts/commit/858ab92e6860652225bbedfac7c0f7855c19e7f8) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Initial release. The `nhl-api-ts` command moves out of the SDK into its own package: `npx @nhl-api-ts/cli <module> <command>`, or `pnpm add -g @nhl-api-ts/cli`. `--version` now prints both versions, for example `@nhl-api-ts/cli 0.1.0 (sdk 0.4.0)`.

### Patch Changes

- Updated dependencies [[`df4ae95`](https://github.com/andrewangelle/nhl-api-ts/commit/df4ae9556fe3e4afe7f04e7c5ce248b121929028), [`858ab92`](https://github.com/andrewangelle/nhl-api-ts/commit/858ab92e6860652225bbedfac7c0f7855c19e7f8)]:
  - @nhl-api-ts/sdk@0.4.0
