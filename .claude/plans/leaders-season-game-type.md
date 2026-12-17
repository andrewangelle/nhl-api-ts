# Plan: stats leaders require `season` + `gameType`

## Why

On or before 2026-12-17 the stats API changed `en/leaders/{skaters,goalies}/{attribute}`
(checked live from both Germany and the US, so it isn't regional):

| Request | Now |
| --- | --- |
| no `cayenneExp` (the SDK's "all time" default) | 400 `Leaders need a single season, e.g. season=<id>` |
| `cayenneExp=season=20232024` (what the SDK sends) | 400 `Leaders need a single gameType, e.g. gameType=<id>` |
| `cayenneExp=season=20232024 and gameType=2` | 200 |
| `cayenneExp=gameType=2 and season=20232024` | 200 (order doesn't matter) |
| `season=20252026 and gameType=1` | 200, `{"data":[],"total":0}` |
| `season=19992000 and gameType=2` | 200 (old seasons work) |
| `season=current and gameType=2` | 400 (no `current`/`now` alias; `now` is a 404 HTML page) |
| goalies `timeOnIce`, `gamesPlayed` (and `wins`) | 400 `Unsupported attribute for leaders: <attr>` |
| goalies `gaa`, `savePctg`, `shutouts`; skaters `points`, `goals`, `assists`, `gamesPlayed` | 200 |

nhl.com's own stats bundle (`dcs.nhl.com/stats/static/js/client.bundle.js`) builds
`/leaders/{group}/{measure}?cayenneExp=season=<id> and gameType=<id>` and only
asks for goalie `gaa`/`savePctg`/`shutouts`, which matches this.

Out of scope: the `en/skater/*`, `en/goalie/*` and `en/team/summary` 400s
(`Unsupported request (PARAM)`). They fail from nhl.com itself too; we'll
revisit them once the site works again. The edge `BUF`/`playoffs` 404s are expected
(Buffalo missed the 2023-24 playoffs) and were already 404 in the Nov 10 cache.

## Breaking changes

- `StatsApiLeadersParams.season` becomes **required** (there is no all-time mode
  and no `current` alias).
- New optional `gameType` (default `2`).
- `GoalieLeaderRows` loses `timeOnIce` and `gamesPlayed`; their row interfaces
  (`GoalieTimeOnIceLeaderRow`, `GoalieGamesPlayedLeaderRow`) are deleted.

Pre-1.0, so a **minor** changeset for `@nhl-api-ts/sdk` and `@nhl-api-ts/cli`.

## Steps

### 1. SDK method (`packages/sdk/src/api/stats.mts`)

- `StatsApiLeadersParams<Attribute>`:
  - `season: Id` (required). JSDoc: "Season in YYYYYYYY format, e.g. 20232024.
    Required: the leaders endpoints have no all-time or current mode."
  - `gameType?: number`, JSDoc "2 = regular season (default), 3 = playoffs.
    1 (preseason) returns no rows."
  - Update the `attribute` comment: unknown attributes are now a 400 with
    `Unsupported attribute for leaders`, not a 500.
- `getStatsLeaders`: always send
  `{ cayenneExp: \`season=${season} and gameType=${gameType ?? 2}\` }`.
  Drop the `undefined` branch. Update its doc comment: the filter takes exactly
  `season` and `gameType` (not `seasonId`/`gameTypeId`).
- **Decided:** throw before any request when `season` is `undefined`, `null`
  or `''` (JS callers who bypass the type, or a CLI call without `--season`).
  Message: `Leaders need a season, e.g. season: 20232024.`. Match the
  `throw new RangeError(...)` style in `src/api/draft.mts` and
  `src/api/schedule.mts`. Don't check the season's format; the API answers a
  bad season.
- `packages/sdk/docs/errors.md`: add a row to the `RangeError` table
  (~line 142):
  `| \`Leaders need a season, e.g. season: 20232024.\` | \`stats.skaterLeaders\`, \`stats.goalieLeaders\` | Pass a season in \`YYYYYYYY\` format. The leaders endpoints have no all-time or current mode. |`
- `skaterLeaders` / `goalieLeaders` JSDoc:
  - Reword to "top 10 of one season" (drop "single-season records, e.g.
    Gretzky's 215 points" and "Defaults to every season").
  - `@param params.gameType` line.
  - goalie `@param params.attribute gaa, savePctg or shutouts`.
  - `@example` URLs → `...?cayenneExp=season=20232024 and gameType=2`.

### 2. Types (`packages/sdk/src/types/stats.mts`)

- Delete `GoalieTimeOnIceLeaderRow`, `GoalieGamesPlayedLeaderRow`, and their
  `GoalieLeaderRows` entries.
- `GoalieGaaLeaderRow.gaa`: the `null` comment is about all-time rows, which
  no longer exist. Decide in step 6.2 from the regenerated (unmerged) shape
  snapshot `shapes/stats.goalieLeaders.gaa.json`: if `"[].gaa"` no longer
  includes `null`, make it `number` and drop the comment (field rule: nullable
  only if some response sends `null`). This only works because step 5 deletes
  the old leaders shapes first; re-inferring into the committed snapshot would
  keep `null` forever.
- Check `packages/sdk/src/types/index.mts` / `src/index.mts` export the
  deleted names; remove them if so.

### 3. CLI (`packages/cli/src/commands/`)

- `arg-spec.mts`: remove `allTimeSeason` (only leaders use it). Use
  `required(season)` (or a `leadersSeason` spec with a description saying it
  is required) and add a `leadersGameType` spec: `name: 'gameType'`, `int`,
  default `'2'`, description `2=Regular season, 3=Playoffs` (the existing
  `seasonGameType` says "only used with --season", which is wrong here).
- `commands.mts`: `skater-leaders` / `goalie-leaders` args → attribute,
  required season, gameType. Goalie `choices` → `['gaa', 'savePctg', 'shutouts']`.
  Description: "Top 10 skaters/goalies of a season for a stat (stats API)".
- `packages/cli/test/cli.test.mts`: add or adjust a case that
  `stats goalie-leaders --attribute gaa` without `--season` exits `2`, and a
  URL assertion for `--season 20232024 --game-type 3` (check the flag
  spelling with `kebab`).

### 4. SDK tests (`packages/sdk/test/stats.test.mts`)

Replace the four leaders URL cases (~line 490-516):

- `skaterLeaders({ attribute: 'goals', season: 20232024 })` →
  `en/leaders/skaters/goals?cayenneExp=season%3D20232024+and+gameType%3D2`
  (check how `buildUrl` encodes spaces, `+` vs `%20`, and copy that).
- `goalieLeaders({ attribute: 'savePctg', season: '20232024', gameType: 3 })` →
  `...gameType%3D3`.
- Drop the "without a filter" cases. Add guard tests for both methods: with
  `season` omitted (cast past the type), `null` and `''`,
  `assert.rejects(..., RangeError)` and `calledUrls(fetchSpy)` is `[]`.
- Fix the "unwraps data" table (~lines 537-548): both calls lack a season, so
  add one to `skaterLeaders({ attribute: 'points' })` (~line 540) and to
  `goalieLeaders({ attribute: 'gaa' })` (~line 544). Without it
  `typecheck:test` fails and the new `RangeError` fires at runtime.
- Compile-time checks at the bottom: add a `// @ts-expect-error` for a missing
  `season` and one for `goalieLeaders({ attribute: 'timeOnIce', ... })`.

### 5. api-types-infer (`packages/api-types-infer/`)

- `src/samples.mts` (~line 525-550): tag samples with the existing `variant`
  key (see `:499-503`, `:514-518`, `:808`), not `gameType`. For each
  attribute: `{ attribute, variant: 'regular' }` (call passes
  `season: 20232024`, `gameType: 2`) and `{ attribute, variant: 'playoffs' }`
  (`season: 20232024`, `gameType: 3`). Drop the `season: 'all'` samples and
  goalie `timeOnIce` / `gamesPlayed`. **Decided:** also add
  `{ attribute, variant: 'legacy' }` (`season: 19992000`, `gameType: 2`) for
  every attribute, to cover old-season rows (`currentTeamId: null`, retired
  players, old teams' logos) that the all-time samples used to cover.
- `src/openapi.mts` RESPONSES (must be done before `pnpm openapi:schemas` in
  step 6.5): in the `GoalieLeaders` response (~`:592-611`) remove
  `GoalieTimeOnIceLeaderRow` and `GoalieGamesPlayedLeaderRow`, which are
  deleted in step 2. Otherwise the generated block gets unresolved `$ref`s and
  `test/openapi.test.mts` (`:31-39`, `:17`) fails. Also change the
  `SkaterLeaders` (~`:572-574`) and `GoalieLeaders` (~`:593-594`)
  descriptions from "Top 10 single-season … records" to "Top 10 … of one
  season and game type".
- While here (separate, tiny): drop `BUF` from the edge `playoffs` variant,
  or tag it `no-playoffs` like `clubStats`, so the expected 404s stop
  showing up as failures. Check how `fetch.mts` treats a non-2xx sample first.
- `shapes/`: delete all leaders shape files, `shapes/stats.skaterLeaders.*.json`
  and `shapes/stats.goalieLeaders.*.json` (this includes `timeOnIce` and
  `gamesPlayed`). `api-types:infer` merges into the committed snapshot and only
  drops kinds with `--reset` (which has no `--only` and would reset every
  endpoint), `check --accept` never drops a path or kind, but infer writes a
  fresh, unmerged snapshot when the file doesn't exist. Step 6.2 regenerates
  the files that still apply.
- `docs/recipes/endpoint-specs.md` (~line 42-56): update the
  `add('stats.skaterLeaders', { attribute, season: 'all' }, ...)` example.
- `test/conformance.test.mts` / `test/check.test.mts` reference `gaa` /
  `points` only, so they should be fine. Run them.

### 6. Regenerate from live data (network, local only)

Follow the api-types recipes step by step and report each:

1. Remove the old leaders raw samples, then fetch only those endpoints:
   ```
   rm -rf packages/api-types-infer/.api-types/raw/stats.skaterLeaders packages/api-types-infer/.api-types/raw/stats.goalieLeaders
   pnpm api-types:fetch --only stats.skaterLeaders stats.goalieLeaders
   ```
   Plain `api-types:fetch` skips samples already cached (without `--refresh`),
   and `loadSamples` reads every file in an endpoint folder, so the old
   `season-all` and goalie `timeOnIce`/`gamesPlayed` samples would otherwise
   keep feeding infer, conform and fixtures. This also leaves the cached
   summary endpoints (out of scope) untouched.
2. Confirm the leaders shape files were deleted (step 5), then
   `pnpm api-types:infer` (writes fresh, unmerged snapshots for them) and check
   `shapes/stats.goalieLeaders.gaa.json` for `null` to settle the
   `GoalieGaaLeaderRow.gaa` decision in step 2. Then `pnpm api-types:conform`;
   apply only leaders-related fixes (`--fix`, review, `--fix --write`).
3. `pnpm api-types:check --terse --only stats.skaterLeaders stats.goalieLeaders`
   (no `--replay`: `--replay` reads `.api-types/check/raw`, which holds the old
   samples, while `api-types:fetch` writes `.api-types/raw`. With `--only`, the
   non-replay run clears and refetches just those endpoints into the check
   folder.) Then `pnpm api-types:check --replay --accept` (same `--only`) only
   if the leaders diffs are what we expect.
4. `pnpm api-types:fixtures`: confirm `test/fixtures/stats.mts` no longer has
   `goalieLeaderRowstimeOnIceFixture` / `goalieLeaderRowsgamesPlayedFixture`.
   Don't commit fixture churn for the broken summary endpoints. If the
   fixture writer drops or empties them because the fetch failed, restore
   those parts from git.
5. `pnpm openapi:schemas` (after the `openapi.mts` edit in step 5; it rewrites
   the generated response blocks in `openapi.yaml`, ~`:13994-14014`).

### 7. Docs

- `packages/sdk/openapi.yaml` (~line 15296-15337), both paths (paths section
  only; the generated response blocks come from `openapi:schemas`):
  - summary: "Top 10 skaters (goalies) of one season and game type for a stat."
  - goalie `attribute` enum → `[gaa, savePctg, shutouts]`; description
    "Unknown values return 400 `Unsupported attribute for leaders`."
  - `cayenneExp`: `required: true`, description "Must be
    `season=<YYYYYYYY> and gameType=<id>`; each part alone is a 400, and
    `seasonId`/`gameTypeId` are not accepted. The SDK builds it from
    `season` and `gameType`.", example `season=20232024 and gameType=2`.
  - responses: replace `'500'` with `'400'` (missing season/gameType or
    unsupported attribute).
- `packages/sdk/README.md` lines 128-129:
  `skaterLeaders({ attribute, season, [gameType] })`: top 10 of one season
  (`gameType` 2 by default, 3 for playoffs). Goalie line: `gaa`, `savePctg`
  or `shutouts`; keep the "no minimum games" note, drop "(all-time `gaa` is
  `null`)".
- `packages/sdk/skills/nhl-api-ts/SKILL.md` line 40: "Season top 10 for a stat
  (stats API) | `stats.skaterLeaders` / `goalieLeaders({ attribute, season, gameType? })`".
  Point all-time questions elsewhere or nowhere. Don't promise an all-time mode.
- `packages/sdk/llms.txt` and `docs/`: grep for `skaterLeaders`,
  `goalieLeaders`, `all-time`, `timeOnIce` and update any mention.
- `packages/cli/README.md` / `docs/cli-and-jq.md`: grep `leaders` and update
  examples to pass `--season`.

### 8. Generated files and changeset

- `pnpm build && pnpm api:report` (api-report.md loses the two goalie row
  interfaces; `StatsApiLeadersParams` changes).
- `pnpm docs:llms`.
- Changeset (minor, `@nhl-api-ts/sdk` + `@nhl-api-ts/cli`):
  "The stats leaders endpoints now require a season and game type:
  `skaterLeaders`/`goalieLeaders` take a required `season` and an optional
  `gameType` (default 2), and the CLI's `--season` is required. Goalie
  `timeOnIce` and `gamesPlayed` leaders are removed; the API no longer
  supports them."

### 9. Verify

From the repo root:

```bash
pnpm lint:check && pnpm typecheck && pnpm typecheck:test && pnpm typecheck:examples \
  && pnpm typecheck:types && pnpm typecheck:scripts && pnpm test && pnpm test:oracles
pnpm build && pnpm api:report && pnpm docs:llms   # then check git diff is only the expected changes
```

Live check (manual, not in CI):

```bash
node --conditions=source packages/cli/src/cli.mts stats skater-leaders --attribute points --season 20232024
node --conditions=source packages/cli/src/cli.mts stats goalie-leaders --attribute gaa --season 20232024 --game-type 3
node --conditions=source packages/cli/src/cli.mts stats goalie-leaders --attribute gaa   # exit 2
```

## Decisions

- 2026-12-17: add a `RangeError` guard for a missing `season` (step 1, with a
  `docs/errors.md` row and tests in step 4).
- 2026-12-17: keep a legacy-season (`19992000`) leaders sample per attribute in
  api-types-infer (step 5).
