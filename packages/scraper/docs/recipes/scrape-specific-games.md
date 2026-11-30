# Scrape specific games

`scrapeGames` takes a list of game ids and skips the season listing
entirely: no season-rules or schedule requests. Use it when you only need
some games, for example one team's season or a playoff series.

Game ids are `YYYYTTNNNN`: the season's start year, the game type (`01`
preseason, `02` regular season, `03` playoffs) and a number. `2023020280`
is regular-season game 280 of 2023-24.

## A handful of games

```ts
import { createNHLScraperClient } from '@nhl-api-ts/scraper';

const scraper = createNHLScraperClient({ outDir: './data' });

await scraper.pbp.scrapeGames({ gameIds: ['2023020280', '2023030411'] });
```

```bash
nhl-api-ts scrape pbp --games 2023020280 2023030411 --out-dir ./data
```

Ids are deduped and grouped by season, so ids from several seasons in one
call are fine. Each season gets its own `[i/n] <season>` progress and
summary lines. An id that isn't 10 digits throws a `RangeError` before any
request is made.

## One team's season

Build the list with the SDK, then hand it to the scraper:

```ts
import { createNHLClient } from '@nhl-api-ts/sdk';
import { createNHLScraperClient } from '@nhl-api-ts/scraper';

const client = createNHLClient();
const scraper = createNHLScraperClient({ outDir: './data' });

const schedule = await client.schedule.teamSeasonSchedule({
  teamAbbr: 'TOR',
  season: 20232024,
});
const gameIds = schedule.games
  .filter((game) => game.gameType === 2 && ['FINAL', 'OFF'].includes(game.gameState))
  .map((game) => game.id);

await scraper.pbp.scrapeGames({ gameIds });
await scraper.shiftChartData.scrapeGames({ gameIds });
```

Filtering to final games up front keeps unplayed games out of the failures
file. Without it, they'd be recorded as `game not final (FUT)`.

## A list from a file

From the command line, ids can come from anywhere that prints them. Commas
or spaces both work:

```bash
nhl-api-ts scrape shift-chart-data --games "$(paste -sd, game-ids.txt)" --out-dir ./data
```

## Games already on disk

`scrapeGames` uses the same cache as `scrapeSeasons`: a game whose file
exists in the client's `format` is skipped with no request. Scraping a few
games by hand into the same `outDir` as a season download is safe, and the
later season run skips them.

Failures from `scrapeGames` go into the same failures file. A re-run of a
season range doesn't cover hand-picked ids from another season, so retry
them with `retryFailures()` or `--retry-failures`.
