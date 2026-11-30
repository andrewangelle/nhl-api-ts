# Bulk-download a range of seasons

`scrapeSeasons` lists every game of each season from the league-wide weekly
schedule, then saves one file per game. A full regular season plus playoffs
is about 1,400 games. At the default pace (2 workers, 1 s pause after each
fetch) one season and one source take roughly 15 to 25 minutes.

## Start the download

```ts
import { createNHLScraperClient } from '@nhl-api-ts/scraper';

const scraper = createNHLScraperClient({ outDir: './data' });

const pbp = await scraper.pbp.scrapeSeasons({
  firstSeason: '20152016',
  lastSeason: '20172018',
});
const shifts = await scraper.shiftChartData.scrapeSeasons({
  firstSeason: '20152016',
  lastSeason: '20172018',
});

for (const season of pbp.seasons) {
  console.log(season.season, `${season.fetched} fetched, ${season.failed} failed`);
}
```

Or from the command line:

```bash
nhl-api-ts scrape pbp    --seasons 20152016 20172018 --out-dir ./data
nhl-api-ts scrape shift-chart-data --seasons 20152016 20172018 --out-dir ./data
```

By default `scrapeSeasons` keeps regular-season and playoff games
(`gameTypes: [2, 3]`). Pass `gameTypes: [1, 2, 3]` to add preseason.

## Resume after an interruption

Stop the process at any time (Ctrl-C, a crash, a lost connection) and run
the same call again. Games whose file already exists are skipped without a
request, and they count as `already cached` in the summary line:

```
[1/3] 20152016  done: 1312 games (412 fetched, 900 already cached, 0 failed) in 7m 2s
```

Files are written to a temp file and renamed, so an interrupted write never
leaves a partial file that would be skipped later.

The game-id list of a finished season is cached in
`<outDir>/game-ids/<season>.json`, so a re-run makes no schedule requests for
it. The current season is listed again on every run, and only games that are
already final are included. Run the same command again later to pick up the
games played since.

## Retry the games that failed

A failed game doesn't stop the run. It is logged on stderr and recorded in
`<outDir>/pbp-failures.json` or `<outDir>/shifts-failures.json`:

```json
[{ "gameId": 2015020123, "error": "no shift data returned" }]
```

Retry just those games, with no schedule requests:

```ts
const retried = await scraper.shiftChartData.retryFailures();
console.log(`${retried.failures.length} still failing`);
```

```bash
nhl-api-ts scrape shift-chart-data --retry-failures --out-dir ./data
```

Games that now succeed are removed from the file, and the file is deleted
once it's empty. Running the same `scrapeSeasons` call again also retries
them, because failed games have no file on disk.

Common errors:

- `no shift data returned`: the stats API hasn't processed the game's shifts
  yet. This is common for very recent games. Retry later.
- `game not final (LIVE)`: the game was still in progress. Retry once it's
  over.
- A 404 (`ResourceNotFoundException`): the API has no data for the game,
  usually because the game id doesn't exist. It isn't retried.

## Run it unattended

The CLI exits `0` even when some games failed, so a script can't tell from
the exit code alone. Check the failures file, or use the library and inspect
the result:

```ts
const result = await scraper.pbp.scrapeSeasons({ firstSeason: '20232024' });
if (result.failuresPath) {
  console.error(`some games failed, see ${result.failuresPath}`);
  process.exitCode = 1;
}
```

`failuresPath` is set whenever the failures file exists after the run, even if
it only holds entries from earlier runs. `result.failures` lists only this
run's failures.

## Tuning

- Keep `concurrency` at 2 to 3. The API starts answering `429` at around 3
  requests per second, and each `429` waits 30 s, 60 s, 120 s... before the
  next attempt.
- Lower `requestDelayMs` only together with `concurrency: 1`.
- `logger: false` silences progress output, for example in a job whose logs
  you don't read.
