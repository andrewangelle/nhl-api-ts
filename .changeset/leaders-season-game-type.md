---
'@nhl-api-ts/sdk': minor
'@nhl-api-ts/cli': minor
---

The stats leaders endpoints now require a season and game type: `skaterLeaders`/`goalieLeaders` take a required `season` and an optional `gameType` (default 2), and the CLI's `--season` is required. Goalie `timeOnIce` and `gamesPlayed` leaders are removed; the API no longer supports them.
