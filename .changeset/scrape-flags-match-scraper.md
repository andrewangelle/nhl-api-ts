---
'@nhl-api-ts/cli': minor
---

`scrape` flags now match the `@nhl-api-ts/scraper` option names. Breaking: `--storage` is now `--out-dir`, `--request-delay` is now `--request-delay-ms`, and the `shifts` source is now `shift-chart-data`. New: `--game-types` (comma separated, default `2,3`) sets which game types `--seasons` includes.
