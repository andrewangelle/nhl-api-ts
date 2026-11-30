# @nhl-api-ts/cli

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
