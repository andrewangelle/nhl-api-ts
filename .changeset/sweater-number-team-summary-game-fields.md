---
'@nhl-api-ts/sdk': minor
---

Updated types:

**Edge**
`EdgeTop10Player.sweaterNumber` is now optional. 
The EDGE top-10 endpoints leave it out for a player who has no number yet, such as an AHL callup. 

**Stats**
`TeamSummaryRow` now has `gameDate`, `gameId`, `homeRoad` and `opponentTeamAbbrev`, which the stats API sends on `teamSummary` rows when `isGame: true` and `isAggregate: false`.
