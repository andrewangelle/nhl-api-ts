# @nhl-api-ts/sdk

## 0.9.0

### Minor Changes

- [#45](https://github.com/andrewangelle/nhl-api-ts/pull/45) [`1beb88f`](https://github.com/andrewangelle/nhl-api-ts/commit/1beb88f946dce0eae20819cd57011699becbc503) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Updated types:
  
  **Edge**
  `EdgeTop10Player.sweaterNumber` is now optional.
  The EDGE top-10 endpoints leave it out for a player who has no number yet, such as an AHL callup.
  
  **Stats**
  `TeamSummaryRow` now has `gameDate`, `gameId`, `homeRoad` and `opponentTeamAbbrev`, which the stats API sends on `teamSummary` rows when `isGame: true` and `isAggregate: false`.

## 0.8.1

### Patch Changes

- [#43](https://github.com/andrewangelle/nhl-api-ts/pull/43) [`5b5c856`](https://github.com/andrewangelle/nhl-api-ts/commit/5b5c85693f850999fcfda1af9e7afa3709bc6e87) Thanks [@andrewangelle](https://github.com/andrewangelle)! - `SkaterShotTypeRow` now has `shots`, the total shot count the stats API sends on every `shottype` report row.

- [#43](https://github.com/andrewangelle/nhl-api-ts/pull/43) [`df13912`](https://github.com/andrewangelle/nhl-api-ts/commit/df1391225ca53354a4241f37c4dc0d2022bfa646) Thanks [@andrewangelle](https://github.com/andrewangelle)! - `teamSummary` now defaults `factCayenneExp` to `gamesPlayed>=1`. The stats API rejects strict comparisons such as `gamesPlayed>1` with `Unsupported request (FACT_FILTER)`, so every call that used the old default failed with a 400.

## 0.8.0

### Minor Changes

- [#41](https://github.com/andrewangelle/nhl-api-ts/pull/41) [`821eaad`](https://github.com/andrewangelle/nhl-api-ts/commit/821eaad9175f8e14f1a3dcc53fa7d236f44794fd) Thanks [@andrewangelle](https://github.com/andrewangelle)! - The stats leaders endpoints now require a season and game type: `skaterLeaders`/`goalieLeaders` take a required `season` and an optional `gameType` (default 2), and the CLI's `--season` is required. Goalie `timeOnIce` and `gamesPlayed` leaders are removed; the API no longer supports them.

## 0.7.1

### Patch Changes

- [#39](https://github.com/andrewangelle/nhl-api-ts/pull/39) [`f7c35a2`](https://github.com/andrewangelle/nhl-api-ts/commit/f7c35a21fa94691d68f46468da3c3858bc9aa99c) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Updated types:
  
  **Game center**:
  
  The play-by-play types now include more values the API sends:
  - `situationCode` `'1441'` on `GiveawayPlay`
  - the penalty `descKey` `'delaying-game-unsuccessful-challenge'` on `PenaltyDetails` and `PenaltyEntry`
  - the stoppage `reason` `'net-dislodged-defensive-skater'` and the `secondaryReason` `'chlg-hm-goal-interference'` on `StoppageDetails`.

## 0.7.0

### Minor Changes

- [#37](https://github.com/andrewangelle/nhl-api-ts/pull/37) [`fc73c26`](https://github.com/andrewangelle/nhl-api-ts/commit/fc73c2666e8ca5e90959f6d7eae21fe3be839959) Thanks [@andrewangelle](https://github.com/andrewangelle)! - **Stats**: `goalieStatsSummary` now sends `defaultCayenneExp` as given and no longer adds a `franchiseId` clause to it, as `skaterStatsSummary` already did. `skaterStatsSummary` and `goalieStatsSummary` now also send an empty `defaultCayenneExp` as given instead of `franchiseId=<id> and `, which the stats API rejected with a 400.

### Patch Changes

- [#37](https://github.com/andrewangelle/nhl-api-ts/pull/37) [`5618af0`](https://github.com/andrewangelle/nhl-api-ts/commit/5618af0a7cfabbe0bb51a2ceb4168502ee62873d) Thanks [@andrewangelle](https://github.com/andrewangelle)! - **Stats**: `teamSummary` and `skaterStatsSummary` now return `[]` instead of `undefined` when the response has no `data`, like `goalieStatsSummary` and every other stats API method that unwraps `data`.

## 0.6.0

### Minor Changes

- [#34](https://github.com/andrewangelle/nhl-api-ts/pull/34) [`acf626a`](https://github.com/andrewangelle/nhl-api-ts/commit/acf626ae85ed20bdbca002afe6f33e62270f16dc) Thanks [@andrewangelle](https://github.com/andrewangelle)! - **Misc**: `misc.games` now requires a `gameId`. The stats API `game` endpoint now returns a 400 `Invalid filter` for any filter without an exact game id clause. The `season`, `gameType`, `teamId`, `startDate`, `endDate` and `cayenneExp` filters remain and are joined to the id with `and`, so the result is that one game if it matches them all, otherwise empty. The CLI `misc games` command takes a required `<game-id>`.

### Patch Changes

- [#33](https://github.com/andrewangelle/nhl-api-ts/pull/33) [`73a4c70`](https://github.com/andrewangelle/nhl-api-ts/commit/73a4c70d5b42a80add82612b6091bef220246fbb) Thanks [@andrewangelle](https://github.com/andrewangelle)! - ## Updated types ##
  
    **Game Center**: Make `committedByPlayerId` optional in `PenaltyDetails` and `committedByPlayer` optional in `PenaltyEntry` (bench penalties such as an unsuccessful challenge have no committing player), and make `shotType` optional in `ShotOnGoalDetails`

## 0.5.1

### Patch Changes

- [#31](https://github.com/andrewangelle/nhl-api-ts/pull/31) [`f23cc22`](https://github.com/andrewangelle/nhl-api-ts/commit/f23cc22cacec615532c4d5a8b409580903bceb1f) Thanks [@andrewangelle](https://github.com/andrewangelle)! - ## Updated types ##
  
    **Misc**: Make `actionShot` optional in `MetaPlayer` type

## 0.5.0

### Minor Changes

- [#29](https://github.com/andrewangelle/nhl-api-ts/pull/29) [`d5be4f6`](https://github.com/andrewangelle/nhl-api-ts/commit/d5be4f63e3be64bc3c9e0b3332b97df1a7e42d8c) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Update the EDGE shot-speed `sortBy` buckets to the NHL's new names: `90-100`, `80-90` and `70-80` (were `90-99`, `80-89` and `70-79`, which now return 404). Applies to `edge.skaterShotSpeedTop10` and `edge.teamShotSpeedTop10`.

## 0.4.3

### Patch Changes

- [#27](https://github.com/andrewangelle/nhl-api-ts/pull/27) [`d8e0a97`](https://github.com/andrewangelle/nhl-api-ts/commit/d8e0a9711ca153584c5c59c9b7d1e70ce5070393) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Bugfixes:
  
  - filter.status() with no options left a dangling and in the stats query, so the API returned a 400.
  - Quotes in filter values (nationality, homeRoad, shootCatch) weren't escaped. A ' broke the query or changed which rows it matched.
  - filter.draft(year, 0) silently dropped the round.

## 0.4.2

### Patch Changes

- [#25](https://github.com/andrewangelle/nhl-api-ts/pull/25) [`ba40873`](https://github.com/andrewangelle/nhl-api-ts/commit/ba40873a59172f7fc03a969eef34a7ae603af717) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Updated types:
  
  **Game Center**: Add optional `specialEvent` to DailyScoresGame (for example, the Original 6 Series)

## 0.4.1

### Patch Changes

- [#21](https://github.com/andrewangelle/nhl-api-ts/pull/21) [`91c3588`](https://github.com/andrewangelle/nhl-api-ts/commit/91c358850ef77e1eab801b198774c20d70c21225) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Expose source-only test helpers (`./test-utils/fetch-mock`, `./test-utils/fixtures/*`) to workspace packages. They don't resolve from an install.

## 0.4.0

### Minor Changes

- [#19](https://github.com/andrewangelle/nhl-api-ts/pull/19) [`df4ae95`](https://github.com/andrewangelle/nhl-api-ts/commit/df4ae9556fe3e4afe7f04e7c5ce248b121929028) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Rename the package from `nhl-api-ts` to `@nhl-api-ts/sdk`. Install `@nhl-api-ts/sdk` and import from `'@nhl-api-ts/sdk'` (including `declare module '@nhl-api-ts/sdk'` augmentations). The unscoped `nhl-api-ts` package will be deprecated.

- [#19](https://github.com/andrewangelle/nhl-api-ts/pull/19) [`858ab92`](https://github.com/andrewangelle/nhl-api-ts/commit/858ab92e6860652225bbedfac7c0f7855c19e7f8) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Remove the `nhl-api-ts` bin from the SDK. The CLI is now published separately as `@nhl-api-ts/cli`.

## 0.3.3

### Patch Changes

- [#17](https://github.com/andrewangelle/nhl-api-ts/pull/17) [`5b68b9c`](https://github.com/andrewangelle/nhl-api-ts/commit/5b68b9c40ae7eee7580880c8724615973518f5fc) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Updated types:
  
  **Edge**: Update `decision` from required to optional in Goalie5v5Last10Game and GoalieSaveLast10Game

## 0.3.2

### Patch Changes

- [#13](https://github.com/andrewangelle/nhl-api-ts/pull/13) [`e700c9f`](https://github.com/andrewangelle/nhl-api-ts/commit/e700c9f68669708a56bb38b436683953ade8eed0) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Updated types:
  
  **Schedule**: Add optional `specialEvent` to ClubScheduleGame (for example, the Original 6 Series)

## 0.3.1

### Patch Changes

- [#12](https://github.com/andrewangelle/nhl-api-ts/pull/12) [`61f2017`](https://github.com/andrewangelle/nhl-api-ts/commit/61f2017fa4bbc98d5a7b3b2a6262f8c46a9814a3) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Updated types:
  
  **Misc**: Update PartnerGameOdd.description with MONEY_LINE_2_WAY_TNB literal
  
  **Edge**: Update GoalieComparisonLocationArea.savePctg to be optional
  
  **Shared**: Update PositionCode union with 2 new literals: 'all' | 'F'

- [#9](https://github.com/andrewangelle/nhl-api-ts/pull/9) [`d94c162`](https://github.com/andrewangelle/nhl-api-ts/commit/d94c16205724da0a02d1b4c6c05cb26df1429149) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Update fields on PeriodDescriptor type

- [#12](https://github.com/andrewangelle/nhl-api-ts/pull/12) [`1b033e4`](https://github.com/andrewangelle/nhl-api-ts/commit/1b033e453329dd083c1eda6bfac829e02ec24fc9) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Updated types:
  
  **Game center**:Add new failed-bank-attempt literal to MissedShotDetails union.
  
  **EDGE**: Make goalsAgainst and goalsAgainstPercentile nullable in CatGoalieLocationSummary.

## 0.3.0

### Minor Changes

- [#8](https://github.com/andrewangelle/nhl-api-ts/pull/8) [`436ac17`](https://github.com/andrewangelle/nhl-api-ts/commit/436ac175b2afd491108622e31d35e1cb99b9cf52) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Add 45 new endpoints, a new `draft` module and EDGE top-10 leaderboards
  
  Every new method is typed from live responses, has a matching CLI command and is listed in `openapi.yaml`.
  
  **New `draft` module** (`client.draft`)
  
  - `rankings({ [season], [category] })`: Central Scouting rankings. `category` is a `ProspectCategory` (NA/Intl skater, NA/Intl goalie).
  - `tracker()`: the live draft tracker.
  - `picks({ [season], [round] })`: picks for one round (1-7) or `'all'`.
  - Draft years use the 4-digit `YYYY` format (`2023`), not `YYYYYYYY`.
  
  **EDGE**
  
  - 13 top-10 leaderboards for skaters, goalies and teams, e.g. `skaterSpeedTop10`, `goalie5v5Top10` and `teamZoneTimeTop10`. Each one takes a required `sortBy` and optional `positions`, `strength` or `category` filters. The new `EdgePositions`, `EdgeStrengths` and `EdgeZones` constants list the allowed values.
  - `teamComparison({ teamId })` and `byTheNumbers({ [season], [gameType] })`, which return league highlights.
  
  **Game center**: `scoreboard`, `wscPlayByPlay`, `playReplay` (experimental) and `gameMeta`.
  
  **Schedule**: `playoffSeriesMeta({ year, series })`.
  
  **Stats**
  
  - `skaterStatsLeaders` and `goalieStatsLeaders`: current leaders grouped by category.
  - `clubStats({ teamAbbr })`: a team's skater and goalie stats.
  - `skaterLeaders` and `goalieLeaders`: the top 10 all-time or single-season records.
  - `skaterMilestones` and `goalieMilestones`: career milestones that active players are close to.
  
  **Teams**: `rosterSeasons`, `teamScoreboard`, `statsTeams` and `teamById`.
  
  **Players**: `playerSpotlight` and `playerSearch`. `playerSearch` matches part of a name and can also filter by team or position. The API returns at most 5 rows per request, so use `start` to page.
  
  **Misc**: `componentSeasons`, `games`, `ping`, `seasonIds`, `tvSchedule`, `meta`, `partnerGameOdds`, `location` and `postalLookup`. The last three are experimental.
  
  **Season and date are now optional** on `teamRoster`, `playersByTeam`, `teamSeasonSchedule`, `calendarSchedule` and `playerGameLog`. If you leave them out, you get the current season or date. Some endpoints don't accept `now` and need `current` instead, and the SDK sends the right one for each.
  
  **Type updates from a fresh API probe**
  
  - Several `unknown[]` fields on EDGE goalie types now have real types.
  - Play-by-play `summary` now has a type, including the live `iceSurface` data.
  - Penalty `drawnBy`/`drawnByPlayerId` are now optional. Misconducts, for example, have no player who drew the penalty.
  - Penalties now include `servedBy`/`servedByPlayerId` when someone other than the penalized player serves the penalty.
  - Code that reads `drawnBy` may need a null check.
  
  **Other**: an array value in query params now repeats the key once per element (`include=a&include=b`).

### Patch Changes

- [#6](https://github.com/andrewangelle/nhl-api-ts/pull/6) [`2e0d573`](https://github.com/andrewangelle/nhl-api-ts/commit/2e0d5734c3753747a8e392a0ebae2e450b70c18a) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Retain generics in stats api with a bindFn impl

## 0.2.1

### Patch Changes

- [#4](https://github.com/andrewangelle/nhl-api-ts/pull/4) [`8be2bac`](https://github.com/andrewangelle/nhl-api-ts/commit/8be2bac592f8760fa5b64b982cb55f45d1da2c8f) Thanks [@andrewangelle](https://github.com/andrewangelle)! - add condensedGameFr field to DailyScoresGame type. Update fixtures, comments, and descriptions in openapi

## 0.2.0

### Minor Changes

- [#2](https://github.com/andrewangelle/nhl-api-ts/pull/2) [`e6d4e77`](https://github.com/andrewangelle/nhl-api-ts/commit/e6d4e77041d8ea1fe4101413352f57a7227d579b) Thanks [@andrewangelle](https://github.com/andrewangelle)! - Add types to api responses. Add utils and tests for probing and infering types from the live api

## 0.1.0

### Minor Changes

- Initial release
