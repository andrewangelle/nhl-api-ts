# Load scraped data

Each game is one file under `<outDir>/<source>/<season>/`, named
`<gameId>.<format>`. This recipe reads them back for analysis.

```
data/
  pbp/20232024/2023020280.json.gz
  shifts/20232024/2023020280.json.gz
```

## json.gz in Node

The file is the API response as returned by the SDK (`PlayByPlay` or
`ShiftChart`), gzipped:

```ts
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { PlayByPlay } from '@nhl-api-ts/sdk';

async function* games(dir: string) {
  for (const file of await readdir(dir)) {
    if (file.endsWith('.json.gz')) {
      const raw = await readFile(join(dir, file));
      yield JSON.parse(gunzipSync(raw).toString('utf8')) as PlayByPlay;
    }
  }
}

let goals = 0;
for await (const game of games('./data/pbp/20232024')) {
  goals += game.plays.filter((play) => play.typeDescKey === 'goal').length;
}
console.log(`${goals} goals`);
```

For `format: 'json'`, drop the `gunzipSync` call.

## Shell: zcat and jq

```bash
# shots on goal per game
for file in data/pbp/20232024/*.json.gz; do
  zcat < "$file" | jq -r '[.id, ([.plays[] | select(.typeDescKey == "shot-on-goal")] | length)] | @tsv'
done
```

## CSV with DuckDB

With `format: 'csv'`, every file of a source has the same leading columns,
so one glob reads a whole season:

```sql
-- one row per play, every game of the season
SELECT gameId, typeDescKey, "details.xCoord", "details.yCoord"
FROM read_csv('data/pbp/20232024/*.csv', union_by_name = true)
WHERE typeDescKey = 'shot-on-goal';
```

`union_by_name = true` matters when a file has an extra column the fixed
list doesn't know (a new API field). Those columns are appended at the end,
so files can differ in their trailing columns.

Time on ice per player, from the shift charts:

```sql
SELECT playerId, firstName, lastName, teamAbbrev,
       sum(
         split_part(duration, ':', 1)::int * 60 + split_part(duration, ':', 2)::int
       ) / 60.0 AS minutes
FROM read_csv('data/shifts/20232024/*.csv', union_by_name = true)
WHERE duration IS NOT NULL
GROUP BY ALL
ORDER BY minutes DESC;
```

## CSV with pandas

```python
import glob
import pandas as pd

plays = pd.concat(
    (pd.read_csv(path) for path in glob.glob("data/pbp/20232024/*.csv")),
    ignore_index=True,
)
shifts = pd.concat(
    (pd.read_csv(path) for path in glob.glob("data/shifts/20232024/*.csv")),
    ignore_index=True,
)
```

## Joining play-by-play and shifts

Both sources carry `gameId`, and shifts carry `period`, `startTime` and
`endTime` as `MM:SS` within the period. Play-by-play rows have
`periodDescriptor.number` and `timeInPeriod` in the same form. To find who
was on the ice for an event, match the game and period, then keep shifts
where `startTime <= timeInPeriod < endTime`. Compare the times as seconds,
not as strings.

```sql
WITH plays AS (
  SELECT gameId, eventId, typeDescKey, "periodDescriptor.number" AS period,
         split_part(timeInPeriod, ':', 1)::int * 60 + split_part(timeInPeriod, ':', 2)::int AS t
  FROM read_csv('data/pbp/20232024/*.csv', union_by_name = true)
  WHERE typeDescKey = 'goal'
),
shifts AS (
  SELECT gameId, period, playerId, lastName, teamAbbrev,
         split_part(startTime, ':', 1)::int * 60 + split_part(startTime, ':', 2)::int AS start_s,
         split_part(endTime, ':', 1)::int * 60 + split_part(endTime, ':', 2)::int AS end_s
  FROM read_csv('data/shifts/20232024/*.csv', union_by_name = true)
)
SELECT plays.gameId, plays.eventId, shifts.teamAbbrev, shifts.lastName
FROM plays
JOIN shifts USING (gameId, period)
WHERE shifts.start_s <= plays.t AND plays.t < shifts.end_s;
```

A goal scored at the exact second a shift starts or ends belongs to one side
of that boundary only, so check edge cases against the game's boxscore when
it matters.

## What the CSV leaves out

The play-by-play CSV has one row per play plus a few game columns. It
doesn't include `rosterSpots`, broadcasts or other game-level fields. To map
player ids to names on the play-by-play side, scrape as `json.gz` and read
`rosterSpots`, or join on `playerId` against the shift charts, which carry
`firstName` and `lastName`.
