# @nhl-api-ts/scraper

Resumable bulk scraper for NHL play-by-play and shift chart data, built on
[`@nhl-api-ts/sdk`](../sdk). It saves one file per game, skips games already
on disk, retries with backoff, paces itself under the API's rate limit and
records failures so you can retry them.

Node.js >= 24, ESM only. Its only dependency is `@nhl-api-ts/sdk`.

Recipes: [bulk-download a range of seasons](docs/recipes/bulk-download-seasons.md),
[scrape specific games](docs/recipes/scrape-specific-games.md),
[load scraped data](docs/recipes/load-scraped-data.md) (Node, jq, DuckDB, pandas).

## Installation

```bash
npm install @nhl-api-ts/scraper
```

From the command line, the same scraper runs as
[`nhl-api-ts scrape`](../cli/README.md#scraping).

## Usage

```ts
import { createNHLScraperClient } from '@nhl-api-ts/scraper';

const scraper = createNHLScraperClient({
  outDir: './data', // defaults to `${process.cwd()}/.nhl-api-scraper`
  format: 'json.gz', // 'json' | 'json.gz' | 'csv'
});

await scraper.pbp.scrapeSeasons({ firstSeason: '20152016', lastSeason: '20172018' });
await scraper.pbp.scrapeGames({ gameIds: ['2015020001', '2016020001'] });
await scraper.shiftChartData.scrapeSeasons({ firstSeason: '20152016', lastSeason: '20172018' });
await scraper.shiftChartData.scrapeGames({ gameIds: ['2015020001', '2016020001'] });

// re-scrape the games recorded in <outDir>/pbp-failures.json
await scraper.pbp.retryFailures();
```

`scraper.pbp` and `scraper.shiftChartData` each have three methods:

| Method | What it scrapes |
| --- | --- |
| `scrapeSeasons({ firstSeason, lastSeason? })` | Every game of a season range (`lastSeason` defaults to `firstSeason`). Games are listed from the league-wide weekly schedule, so defunct teams (ATL, PHX, ARI) are covered. |
| `scrapeGames({ gameIds })` | The given 10-digit game ids, any season or game type. Ids are deduped and grouped by season. No season-rules or schedule requests are made. |
| `retryFailures()` | The ids recorded in this source's failures file, written in the client's current `format`. |

Each resolves with a `ScrapeResult`:

```ts
interface ScrapeResult {
  seasons: { season: number; total: number; fetched: number; skipped: number; failed: number; durationMs: number }[];
  failures: { gameId: number; error: string }[]; // this run's failures
  failuresPath?: string; // set when the failures file exists after the run
  durationMs: number;
}
```

Failed games don't reject. A call rejects only for invalid input
(`RangeError`: a bad season, game id or option), or when reading the season
rules or listing a season's games still fails after retries.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `outDir` | `<cwd>/.nhl-api-scraper` | Root directory. A relative path is resolved against `process.cwd()` when the client is created. |
| `format` | `'json.gz'` | Per-game file format: `'json'`, `'json.gz'` or `'csv'`. |
| `concurrency` | `2` | Games fetched in parallel. |
| `requestDelayMs` | `1000` | Pause after each fetched game, per worker. Cached and failed games don't pause. |
| `gameTypes` | `[2, 3]` | Game types `scrapeSeasons` includes (1 preseason, 2 regular season, 3 playoffs). `scrapeGames` ignores it. |
| `timeout` | `30` | SDK request timeout in seconds. |
| `debug` | `false` | SDK request logging to stderr. |
| `logger` | console | Progress output. `false` silences it; a `ScraperLogger` captures it. |

### Rate limits

The API starts answering `429` at around 3 requests per second. The defaults
(2 workers, 1 s pause after each fetch) stay under that. Don't raise
`concurrency` above 2–3. A `429` is retried after 30 s × 2^n; other errors
after 2 s × 2^n, 6 attempts in all. `404` and `400` aren't retried.

## Storage layout

```
<outDir>/
  game-ids/<season>.json        every listed game id of a finished season (JSON array)
  pbp/<season>/<gameId>.<ext>
  shifts/<season>/<gameId>.<ext>
  pbp-failures.json
  shifts-failures.json
```

- **Resumable.** A game whose file exists is skipped with no request, so an
  interrupted run picks up where it stopped. Files are written to a temp file
  and renamed, so there are never partial files. The skip check is per
  format: a game stored as `.json.gz` is fetched again for `csv`.
- **Game-id lists** are cached only once the season is over. A season in
  progress is listed again on every run. Only games in state `FINAL` or `OFF`
  with schedule state `OK` are listed.
- **Unfinished data isn't cached.** Play-by-play for a game that isn't
  `FINAL`/`OFF` fails with `game not final (<state>)`, and an empty shift
  chart fails with `no shift data returned`. Both are retried on the next run.
- **Failure files** list `[{ gameId, error }]`, sorted by id. At the end of a
  run, entries for every game the run processed are replaced by this run's
  failures; entries for other games are kept. The file is deleted when it's
  empty. Retry with `retryFailures()`, or by running the same seasons again.

## Formats

`format` only affects per-game files. `game-ids/` and the failure files are
always JSON.

- `json`: the API response, compact `JSON.stringify`.
- `json.gz`: the same, gzipped.
- `csv`: RFC 4180 quoting with a header row, and LF (`\n`) line endings.
  Nested fields become dot-path columns (`periodDescriptor.number`), arrays
  become JSON strings, and an empty object is written as `{}`. The columns
  below are always written, in this order; any field the list doesn't know is
  appended, sorted, so nothing is dropped. Two exceptions, for keys the API
  doesn't send: a key that itself contains a `.` shares its column with the
  nested path of the same name, and a top-level field named `__proto__` is
  not written.

**Shifts CSV:** one row per shift in `data`: `id, gameId, teamId, teamAbbrev,
teamName, playerId, firstName, lastName, period, shiftNumber, startTime,
endTime, duration, typeCode, detailCode, eventNumber, eventDescription,
hexValue`. The `total` field is dropped.

**Play-by-play CSV:** one row per play, in the order the API sends them. The game
columns come first: `gameId, season, gameType, gameDate, awayTeamId,
awayTeamAbbrev, homeTeamId, homeTeamAbbrev`. Then the play: `eventId,
sortOrder, periodDescriptor.*, timeInPeriod, timeRemaining, situationCode,
homeTeamDefendingSide, typeCode, typeDescKey, pptReplayUrl` and every
`details.*` field (coordinates, zone, shot type, the players involved,
scores, shots on goal, penalty fields, highlight clips).

The play-by-play CSV leaves out `rosterSpots`, broadcasts and the other
game-level fields. Use `json` or `json.gz` when you need them.

## Output

Progress goes to stdout and warnings to stderr. On a TTY one status line is
redrawn in place; when piped, a progress line prints every 100 games and at
the end of each season.

```
[1/3] 20152016  listing games...
[1/3] 20152016  100/1312 (7%)  0.9 games/s  ETA 22m 26s  failures: 0
[1/3] 20152016  game 2015020123 failed: no shift data returned
[1/3] 20152016  done: 1312 games (1311 fetched, 0 already cached, 1 failed) in 24m 13s
finished 3 season(s) in 1h 13m
1 games failed, see /data/shifts-failures.json. Re-run to retry them.
```

Retries print `<what> failed (attempt <n>/6), retrying in <s>s: <name> <message>`
to stderr.

To capture or silence the output:

```ts
createNHLScraperClient({ logger: false }); // silent

createNHLScraperClient({
  logger: {
    isTTY: false, // true enables the in-place status line, drawn with write()
    write: (text) => {},
    log: (line) => myLog.info(line),
    warn: (line) => myLog.warn(line),
  },
});
```

## License

[MIT](LICENSE)
