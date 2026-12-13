---
'@nhl-api-ts/sdk': minor
'@nhl-api-ts/cli': minor
---

**Misc**: `misc.games` now requires a `gameId`. The stats API `game` endpoint now returns a 400 `Invalid filter` for any filter without an exact game id clause. The `season`, `gameType`, `teamId`, `startDate`, `endDate` and `cayenneExp` filters remain and are joined to the id with `and`, so the result is that one game if it matches them all, otherwise empty. The CLI `misc games` command takes a required `<game-id>`.
