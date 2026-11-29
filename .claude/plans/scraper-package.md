# Plan: add `@nhl-api-ts/scraper` and `nhl-api-ts scrape`

Status: not started. Paths are relative to the repository root.

## Problem

There is no supported way to bulk-download play-by-play and shift chart data
with this SDK. An existing standalone scraper script does it well (resumable,
retrying, rate-limit aware, with a live progress line), but it is a one-off
script. Its season range comes from `process.argv`, the storage location is
hard-coded, it writes only gzipped JSON, and it can only scrape whole seasons.
This plan ports that scraper into the workspace as a library with a CLI front
end. Every code snippet in this file is the spec. Nothing outside this repo
needs to be consulted.

## Goal

- `packages/scraper` → `@nhl-api-ts/scraper` (published; `package.json` starts at **0.0.0** and the `minor`
  changeset releases it as **0.1.0**, matching how the CLI was released),
  with this DX:

  ```ts
  import { createNHLScraperClient } from '@nhl-api-ts/scraper';

  const scraper = createNHLScraperClient({
    storagePath: './data',   // defaults to `${process.cwd()}/.nhl-api-scraper`
    format: 'json.gz',       // 'json' | 'json.gz' | 'csv'
  });

  await scraper.pbp.scrapeSeasons({ firstSeason: '20152016', lastSeason: '20172018' });
  await scraper.pbp.scrapeGames({ gameIds: ['2015020001', '2016020001'] });
  await scraper.shiftChartData.scrapeSeasons({ firstSeason: '20152016', lastSeason: '20172018' });
  await scraper.shiftChartData.scrapeGames({ gameIds: ['2015020001', '2016020001'] });
  ```

- `@nhl-api-ts/cli` gets a `scrape` path:

  ```
  nhl-api-ts scrape pbp    --seasons=20152016 20172018 --storage=<dir> --format=<fmt>
  nhl-api-ts scrape pbp    --games=2015020001 2016020001 --storage=<dir> --format=<fmt>
  nhl-api-ts scrape shifts --seasons=20152016 20172018 --storage=<dir> --format=<fmt>
  nhl-api-ts scrape shifts --games=2015020001 2016020001 --storage=<dir> --format=<fmt>
  ```

- The console output of the original scraper is kept **byte for byte** (text,
  stream, TTY vs. piped behavior). See [Console output contract](#console-output-contract).
- Scraper and CLI-scrape tests run offline in CI, against the real (trimmed,
  typed) API fixtures served through `mockFetch`. See [Phase 0](#phase-0-serve-the-test-helpers-from-nhl-api-tssdktest-utils).
- The implementation is still confirmed against the **live API for a single
  game** before each PR merges. This is a script that is never part of
  `pnpm test` or CI. See [Live check](#12-live-check-single-game-never-in-ci).
- All checks in AGENTS.md and CI pass. Three PRs: phase 0 (SDK test-utils exports),
  phase 1 (scraper package) and phase 2 (CLI + docs).

## Behavior of the original scraper (ported as-is)

These are the facts the port must keep:

1. **Season list.** For each season in the range, it reads
   `misc.seasonSpecificRulesAndInfo()` once. It then walks
   `schedule.weeklySchedule({ date })` from the season's `startDate` to its
   `endDate` (first 10 chars), following `nextStartDate`, with 250 ms between
   weeks. It keeps games where `game.season === season`, `gameType` ∈ `[2, 3]`
   and `gameScheduleState === 'OK'`. Ids are deduped and sorted ascending.
   This works league-wide, so defunct teams (ATL, PHX, ARI) are covered.
   `helpers.gameIdsBySeason` is **not** used, because it walks current teams.
2. **Game-id cache.** The list is cached as `game-ids/<season>.json` (a JSON
   number array) and read back on later runs.
3. **Per-game cache.** A game whose output file exists is `skipped` with no
   request. Otherwise it is fetched and written atomically: it goes to
   `<path>.<pid>.tmp` first, then a rename.
4. **Shifts guard.** An empty `shifts.data` array throws
   `no shift data returned`, so nothing is cached and a re-run retries it.
5. **Retry.** `withRetry` makes 6 attempts. `ResourceNotFoundException` and
   `BadRequestException` are fatal. The delay is
   `(rateLimited ? 30_000 : 2000) * 2 ** (attempt - 1)` ms.
6. **Pacing.** 2 concurrent workers. After each *fetched* game (not skipped
   or failed) a worker sleeps 1000 ms. The SDK client is created with
   `timeout: 30`.
7. **Progress.** On a TTY one status line is redrawn in place. When piped, a
   line prints every 100 processed games and at the end. The rate counts from
   the first real fetch, so cached games don't inflate it.
8. **Failures.** Failures are collected across all seasons and written once
   at the end as `[{ gameId, error }]`. A warning names the file.

## Additions over the original (decisions, made)

1. **`scrapeGames({ gameIds })`.** This is new. Ids are deduped and grouped
   by season, derived from the id (`2015020001` → `20152016`). Each group
   runs exactly like one season of `scrapeSeasons`, with the same labels
   (`[1/2] 20152016`) and the same summary lines. No season rules or
   schedule requests are made. Ids must match `/^\d{10}$/`, otherwise a
   `RangeError` is thrown.
2. **`format`.** `'json'` (compact `JSON.stringify`), `'json.gz'` (the
   default, same as the original) or `'csv'` (see [CSV](#csv-format)). It
   only affects per-game files. `game-ids/` and the failure files are always
   JSON. The skip check is per format: a game cached as `.json.gz` is fetched
   again when you ask for `csv`.
3. **`storagePath`.** Defaults to `join(process.cwd(), '.nhl-api-scraper')`.
   A relative path is resolved against `process.cwd()` when the client is
   created. Layout:

   ```
   <storagePath>/
     game-ids/<season>.json
     pbp/<season>/<gameId>.<ext>
     shifts/<season>/<gameId>.<ext>
     pbp-failures.json
     shifts-failures.json
   ```

   The original named the play-by-play failure file `failures.json`. It is
   renamed here to `pbp-failures.json` to match `shifts-failures.json`.
4. **In-progress seasons.** The original cached the game-id list forever,
   so the current season's list went stale, and it would cache play-by-play
   for games not yet played. The port changes three things:
   - The game-id list is cached only when the season is over, i.e.
     `rule.endDate.slice(0, 10) < today`. Otherwise it is re-listed on every
     run.
   - The listing also requires `gameState` ∈ `FINAL | OFF`. Every game of a
     finished season already satisfies this, so finished seasons are
     unaffected.
   - The play-by-play fetch throws `game not final (<gameState>)` unless
     `gameState` ∈ `FINAL | OFF`. This mirrors the shifts guard. It matters
     for `scrapeGames` with a future or live id.
5. **Failure files merge, they don't overwrite.** Because `scrapeGames` can
   now run on a subset, overwriting would drop unrelated failures from an
   earlier season run. At the end of a run, the file's entries for every id
   this run *processed* are dropped, this run's failures are added, and the
   result is sorted by `gameId`. The file is written if it has entries and
   deleted if it is empty. The warning still reports **this run's** count.
6. **Options with the original values as defaults:** `concurrency` (2),
   `requestDelayMs` (1000), `gameTypes` (`[2, 3]`, seasons only), `timeout`
   (30 s, passed to `createNHLClient`), `debug`.
7. **Return values.** `scrapeSeasons` and `scrapeGames` resolve with a
   `ScrapeResult` (per-season counts plus failures). Failed games resolve;
   they never reject. The call rejects only for invalid input (`RangeError`),
   or when listing a season or reading the season rules fails after retries.
8. **Logging is injectable.** `logger` defaults to the console behavior of
   the original. `logger: false` silences it, and a custom `ScraperLogger`
   captures it. This is how the CLI tests and library users get control.
   (The SDK's rule "never `console.log` from `src/`" applies to the SDK. This
   package's *default* logger writes to stdout on purpose, as the original
   did. Nothing else in `src/` calls `console` directly.)
9. **Runtime dependencies:** only `@nhl-api-ts/sdk` (`workspace:^`). gzip
   comes from `node:zlib`, and CSV is hand-written.
10. **Season validation.** Seasons are typed `Id` and must be `YYYYYYYY` with
    the second year = the first year + 1, otherwise `RangeError`. `lastSeason`
    defaults to `firstSeason`, and `firstSeason > lastSeason` is a
    `RangeError`. The original defaulted to `20102011..20252026` when no args
    were given. The library has no default range, so `firstSeason` is
    required.

11. **`retryFailures()`.** This is new. The original had no reader for its
    failures file. It only said `Re-run to retry them.`, and retrying worked
    by re-running the same season range: failed games have no file on disk,
    so they get fetched again. That still works here. `retryFailures()` adds
    a direct path, which matters for failures from `scrapeGames` (a season
    re-run doesn't cover hand-picked ids) and costs no season-rules or
    schedule requests.
    - It reads `<storagePath>/<source>-failures.json` and runs those ids
      through the same path as `scrapeGames`. Output, labels, summary lines
      and the failure warning are the same.
    - The failure-file merge (decision 5) removes ids that now succeed and
      deletes the file once it is empty. Ids that fail again stay, with
      their new error.
    - With no failures file (or an empty one), it logs
      `no failures recorded at <path>` and resolves with
      `{ seasons: [], failures: [], durationMs }`, with no requests and no
      `finished` line.
    - The failures file is always JSON and doesn't depend on `format`. The
      retried games are written in the client's current `format`.

Out of scope (possible follow-ups): `AbortSignal` support; other sources
(boxscore, landing); converting existing files between formats.

## Console output contract

Keep these strings exactly. `label` is `[<index>/<count>] <season>`. The
`IS_TTY` behavior is driven by `logger.isTTY`.

| When | Stream | Text |
| --- | --- | --- |
| status redraw (TTY only) | stdout raw | `\r\x1b[K<line>` |
| before any `log`/`warn` (TTY only) | stdout raw | `\r\x1b[K` |
| listing start (non-TTY only) | stdout | `<label>  listing games...` |
| listing progress (TTY only, status) | stdout | `<label>  listing games... week of <date> (<n> found)` |
| season has no rules row | stderr | `<label>  no season info, skipping` |
| progress | status / stdout | `<label>  <processed>/<total> (<pct>%)  <rate> games/s  ETA <eta>  failures: <failed>` |
| a game failed | stderr | `<label>  game <gameId> failed: <message>` |
| retry | stderr | `<what> failed (attempt <n>/6), retrying in <s>s: <name> <message>` |
| season done | stdout | `<label>  done: <total> games (<fetched> fetched, <skipped> already cached, <failed> failed) in <duration>` |
| run done | stdout | `finished <n> season(s) in <duration>` |
| failures written | stderr | `<n> games failed, see <failuresPath>. Re-run to retry them.` |
| `retryFailures` with nothing recorded (new) | stdout | `no failures recorded at <failuresPath>` |

The retry `<what>` labels are `season rules`, `schedule <date>`,
`pbp <gameId>` and `shifts <gameId>`. Percent is `floor`, rate is
`toFixed(1)`, ETA is `--` before the first fetch. Non-TTY progress prints
when `processed > 0 && (processed % 100 === 0 || processed === total)`.

`renderProgress` is called once before the workers start, so a TTY shows
`0/<total>` right away.

## Phase 0: serve the test helpers from `@nhl-api-ts/sdk/test-utils`

### Facts this phase relies on

- The SDK's fixtures are **typed `.mts` modules, not JSON**:
  `packages/sdk/test/fixtures/<module>.mts`, nine files, about 220 KB. Each
  one is `export const <name>Fixture: <ResponseType> = { ... }`: real API
  data trimmed to one item per array, and one play per `typeDescKey` for
  play-by-play. They import types from `#src/index.mjs`.
- `pnpm api-types:fixtures` writes them to `${SDK_DIR}test/fixtures/`. No
  SDK test imports them at runtime. `pnpm typecheck:test`
  (`packages/sdk/test/tsconfig.json` includes `./**/*.mts`) is what checks
  them against the types.
- `@nhl-api-ts/test-utils` holds only `src/fetch-mock.mts`: `mockFetch`,
  `calledUrls`, `queryOf`, `pathOf`, `Responder`. It has no SDK import.
  It is a devDependency of the SDK and the CLI, and nine SDK test files plus
  `cli.test.mts` import `@nhl-api-ts/test-utils/fetch-mock`.
- The SDK publishes only `dist/` (`"files": ["dist"]`). Its `"."` export
  already has a `source` condition pointing at a file that isn't in the
  tarball.
- `test-utils` was split out only to avoid a dependency cycle
  (sdk → test-utils → sdk). With the helpers inside the SDK there is no
  second package, so there is no cycle.

### Decision: the SDK exports its own test helpers, source-only

The `@nhl-api-ts/test-utils` package is removed. The fetch mock moves back
into the SDK's `test/` folder, and the fixtures **stay where they are**. The
SDK exposes both through `source`-only subpath exports:

```json
"exports": {
  ".": {
    "source": "./src/index.mts",
    "types": "./dist/index.d.mts",
    "default": "./dist/index.mjs"
  },
  "./test-utils/fetch-mock": {
    "source": "./test/fetch-mock.mts"
  },
  "./test-utils/fixtures/*": {
    "source": "./test/fixtures/*.mts"
  },
  "./package.json": "./package.json"
}
```

Imports:

```ts
import { calledUrls, mockFetch } from '@nhl-api-ts/sdk/test-utils/fetch-mock';
import { playByPlayFixture } from '@nhl-api-ts/sdk/test-utils/fixtures/game-center';
```

Why this works:

- **Inside the workspace,** every test runs with `--conditions=source`, and
  `tsconfig.base.json` sets `customConditions: ["source"]`. So Node and tsc
  both resolve the subpaths to the `.mts` files. pnpm links `@nhl-api-ts/sdk`
  by symlink and Node uses the real path (`packages/sdk/test/...`, not
  `node_modules`), so type stripping applies, as it does for `test-utils`
  today.
- **The fixtures' own `#src/index.mjs` imports** resolve against the SDK's
  `imports` map, whichever package imports them. Those imports are
  type-only anyway, so at runtime the files are plain object literals.
- **Published consumers can't reach them.** There is no `default`/`types`
  condition, so without `source` Node throws `ERR_PACKAGE_PATH_NOT_EXPORTED`
  and TypeScript finds nothing. The files aren't in the tarball either, so
  test code (`node:test`'s `mock`) can never load from an install.
- **No moves for the fixtures.** The generator (`api-types-infer`), its
  output path, the SDK's `typecheck:test` coverage, the `conform` follow-up
  command and the fixture docs all stay as they are.
- **No new packages.** The workspace shrinks by one, and the scraper and
  CLI need no extra devDependency, since they already depend on the SDK.

Trade-offs:

- **Two `exports` entries show up in the published `package.json`.** They
  can't be resolved, but they are visible. To strip them, add
  `publishConfig.exports` (pnpm replaces `exports` at publish time, and
  changesets publishes through `pnpm publish` in a pnpm workspace) holding
  only `"."` and `"./package.json"`. That copy has to be kept in sync by
  hand. **Decision: don't add it now.** The current `"."` entry already
  exposes an unresolvable `source` target in the same way. Revisit if anyone
  asks.
- **Test helpers become SDK-owned.** The fetch mock is SDK-agnostic, but
  keeping it in the SDK is fine: everything that uses it depends on the SDK
  anyway.
- **This reverses the recent "dedicated test-utils package" refactor.** The
  reason for that refactor (no cycle) is kept, so the change is safe.

### Steps

1. `git mv packages/test-utils/src/fetch-mock.mts packages/sdk/test/fetch-mock.mts`.
   Its content is unchanged (it imports only `node:test`). Then
   `git rm -r packages/test-utils`.
2. `packages/sdk/package.json`:
   - Add the two `exports` entries above.
   - Remove the `@nhl-api-ts/test-utils` devDependency.
3. `packages/cli/package.json`: remove the `@nhl-api-ts/test-utils`
   devDependency. `@nhl-api-ts/sdk` is already a dependency.
4. Replace `from '@nhl-api-ts/test-utils/fetch-mock'` with
   `from '@nhl-api-ts/sdk/test-utils/fetch-mock'` in every file that a grep
   finds: nine SDK test files plus `packages/cli/test/cli.test.mts`. Inside
   the SDK this is a package self-reference, which Node supports for
   packages with `exports`. It keeps one import string everywhere.
5. Check `packages/sdk/test/tsconfig.json`. It already includes
   `./**/*.mts`, so it now also typechecks `fetch-mock.mts`. Nothing changes
   there.
6. Docs that name `@nhl-api-ts/test-utils` or `packages/test-utils`:
   - `AGENTS.md`: the package list, the layout tree, the "Conventions" bullet
     ("Tests import from `#src/...` or from
     `@nhl-api-ts/sdk/test-utils/fetch-mock`"), and the "Testing rules".
     Add one line: "the SDK's `./test-utils/*` exports are `source`-only test
     helpers (fetch mock and typed fixtures) for workspace tests; never
     import them from `src/`."
   - `CONTRIBUTING.md`, the root `README.md` packages table, and
     `packages/sdk/docs/recipes/testing.md` if it mentions the package.
   - Find them with
     `grep -rn "test-utils" --include=*.md --include=*.json --include=*.mts . | grep -v node_modules`.
7. `pnpm install` (lockfile). Then run all the AGENTS.md checks, plus
   `pnpm build && pnpm api:report`. The api-extractor report covers only the
   `"."` entry, so `api-report.md` must not change.
8. Changeset: `patch` for `@nhl-api-ts/sdk` ("expose source-only test
   helpers to workspace packages"). The published manifest changes, even
   though nothing a consumer can resolve does.
9. `.github/workflows/pr.yml`: add this step **after `Build`** (the pack
   needs `dist/`) and before `Test`. It fails the PR if test code could ever
   reach the published SDK, for example after someone adds a
   `default`/`types` condition to a `./test-utils/*` export or adds `test`
   to `files`. It uses no network.

   ```yaml
         - name: SDK test helpers stay out of the published package
           working-directory: packages/sdk
           run: |
             # ./test-utils/* exports are source-only: they must not resolve without --conditions=source
             for subpath in test-utils/fetch-mock test-utils/fixtures/game-center; do
               if out=$(node --input-type=module -e "await import('@nhl-api-ts/sdk/$subpath')" 2>&1); then
                 echo "::error::@nhl-api-ts/sdk/$subpath resolves without --conditions=source"
                 exit 1
               fi
               echo "$out" | grep -q ERR_PACKAGE_PATH_NOT_EXPORTED || { echo "$out"; exit 1; }
             done
             # the tarball ships dist/ only
             pnpm pack --pack-destination "$RUNNER_TEMP" > /dev/null
             if tar -tzf "$RUNNER_TEMP"/nhl-api-ts-sdk-*.tgz | grep -E '^package/test/'; then
               echo "::error::the SDK tarball contains test/ files"
               exit 1
             fi
   ```

   Verified locally (pnpm 12.10.1, Node 24) against the pre-Phase-0 tree:
   - The import runs as a package self-reference from `packages/sdk`.
   - `pnpm pack` names the tarball `nhl-api-ts-sdk-<version>.tgz`.

   After Phase 0, verify that the step passes. Then break it on purpose to
   check that it fails: add `"default": "./test/fetch-mock.mts"` to the
   export, and separately add `"test"` to `files`. Revert both.
   `AGENTS.md`: add the step to the list of what CI runs.

Done when:

- the checks pass from a clean checkout without `dist/`;
- `node --conditions=source -e "await import('@nhl-api-ts/sdk/test-utils/fixtures/game-center')"`
  run from `packages/cli` resolves;
- the new CI step (step 9) passes, and fails when deliberately broken. It
  checks on every PR that the import fails with
  `ERR_PACKAGE_PATH_NOT_EXPORTED` without `--conditions=source`, and that
  the SDK tarball has no `test/` files.

### How the scraper and CLI tests use the fixtures

The fixtures are a starting point. Tests spread them and override only the
fields they assert on (ids, dates, `gameState`, `data`). That way a
`pnpm api-types:fixtures` regeneration (new real data) never breaks a scraper
test. A shared helper goes in `packages/scraper/test/api.mts`:

```ts
import {
  playByPlayFixture,
  shiftChartFixture,
} from '@nhl-api-ts/sdk/test-utils/fixtures/game-center';
import { seasonRulesFixture } from '@nhl-api-ts/sdk/test-utils/fixtures/misc';
import { weeklyScheduleFixture } from '@nhl-api-ts/sdk/test-utils/fixtures/schedule';
import type { PlayByPlay, ScheduleGame, ShiftChart, WeeklySchedule } from '@nhl-api-ts/sdk';
import type { Responder } from '@nhl-api-ts/sdk/test-utils/fetch-mock';

const [fixtureDay] = weeklyScheduleFixture.gameWeek;
const [fixtureGame] = fixtureDay.games;

export function scheduleGame(id: number, overrides: Partial<ScheduleGame> = {}): ScheduleGame {
  const startYear = Math.floor(id / 1_000_000);
  return {
    ...fixtureGame,
    id,
    season: startYear * 10000 + startYear + 1,
    gameType: Math.floor(id / 10_000) % 100,
    gameState: 'OFF',
    gameScheduleState: 'OK',
    ...overrides,
  };
}

export function week(date: string, nextStartDate: string, games: ScheduleGame[]): WeeklySchedule {
  return {
    ...weeklyScheduleFixture,
    nextStartDate,
    gameWeek: [{ ...fixtureDay, date, numberOfGames: games.length, games }],
  };
}

export function playByPlay(id: number, overrides: Partial<PlayByPlay> = {}): PlayByPlay {
  return { ...playByPlayFixture, id, gameState: 'OFF', ...overrides };
}

export function shifts(gameId: number, overrides: Partial<ShiftChart> = {}): ShiftChart {
  return {
    ...shiftChartFixture,
    data: shiftChartFixture.data.map((shift) => ({ ...shift, gameId })),
    ...overrides,
  };
}

export interface FakeSeason {
  season: number;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  weeks: WeeklySchedule[]; // keyed by their first gameWeek date
}

/** Answers the season-rules, weekly-schedule, play-by-play and shift-chart URLs. */
export function nhlApi({
  seasons = [],
  pbp = (gameId) => playByPlay(gameId),
  shiftChart = (gameId) => shifts(gameId),
}: {
  seasons?: FakeSeason[];
  pbp?: (gameId: number) => PlayByPlay | { status: number };
  shiftChart?: (gameId: number) => ShiftChart | { status: number };
} = {}): Responder {
  return (url) => {
    if (url === 'https://api.nhle.com/stats/rest/en/season') {
      return {
        body: {
          data: seasons.map((fake) => ({
            ...seasonRulesFixture,
            id: fake.season,
            startDate: `${fake.startDate}T00:00:00`,
            endDate: `${fake.endDate}T00:00:00`,
          })),
        },
      };
    }
    const schedule = /\/v1\/schedule\/(\d{4}-\d{2}-\d{2})$/.exec(url);
    if (schedule) {
      const found = seasons
        .flatMap((fake) => fake.weeks)
        .find((fakeWeek) => fakeWeek.gameWeek[0]?.date === schedule[1]);
      return found ? { body: found } : { status: 404 };
    }
    const pbpMatch = /\/gamecenter\/(\d{10})\/play-by-play$/.exec(url);
    if (pbpMatch) {
      const result = pbp(Number(pbpMatch[1]));
      return 'status' in result && !('plays' in result) ? result : { body: result };
    }
    const shiftsMatch = /shiftcharts\?cayenneExp=gameId=(\d{10})/.exec(url);
    if (shiftsMatch) {
      const result = shiftChart(Number(shiftsMatch[1]));
      return 'status' in result && !('data' in result) ? result : { body: result };
    }
    return { status: 404 };
  };
}
```

Before relying on the exact URLs (`.../stats/rest/en/season`, the
`shiftcharts` query encoding), check them against the SDK's own
`test/misc.test.mts` and `test/game-center.test.mts`. Then pin them in one
test that uses `calledUrls`, so a URL change in the SDK fails loudly here
rather than turning into silent 404s. The CLI's scrape tests can't import
this helper by relative path: `packages/cli/test/tsconfig.json` sets
`rootDir: ".."` (`packages/cli`), so a file under `packages/scraper` fails
with `TS6059` (adding it to `include` doesn't help, it only makes it a root
file). Instead, expose it through a `source`-only subpath export in the
scraper's `package.json`, the same pattern as the SDK's test-utils exports:
`"./test-utils/api": { "source": "./test/api.mts" }`. The CLI imports
`@nhl-api-ts/scraper/test-utils/api` through its Phase 2 dependency.

## Phase 1: `packages/scraper`

### 1. Package scaffolding

`packages/scraper/package.json`:

```json
{
  "name": "@nhl-api-ts/scraper",
  "version": "0.0.0",
  "description": "Resumable bulk scraper for NHL play-by-play and shift chart data.",
  "keywords": ["nhl", "api", "hockey", "scraper", "play-by-play", "shifts"],
  "author": "andrewangelle@gmail.com",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/andrewangelle/nhl-api-ts.git",
    "directory": "packages/scraper"
  },
  "type": "module",
  "sideEffects": false,
  "main": "dist/index.mjs",
  "types": "dist/index.d.mts",
  "exports": {
    ".": {
      "source": "./src/index.mts",
      "types": "./dist/index.d.mts",
      "default": "./dist/index.mjs"
    },
    "./testing": {
      "source": "./src/scraper-client.mts"
    },
    "./test-utils/api": {
      "source": "./test/api.mts"
    },
    "./package.json": "./package.json"
  },
  "imports": {
    "#src/*.mjs": {
      "source": "./src/*.mts",
      "types": "./dist/*.d.mts",
      "default": "./dist/*.mjs"
    }
  },
  "engines": { "node": ">=24.0.0" },
  "files": ["dist"],
  "scripts": {
    "build": "pnpm exec tsc",
    "test": "node --conditions=source --test \"test/**/*.test.mts\"",
    "typecheck": "pnpm exec tsc --noEmit",
    "typecheck:test": "pnpm exec tsc -p test",
    "typecheck:scripts": "pnpm exec tsc -p scripts",
    "live-check": "node --conditions=source scripts/live-check.mts"
  },
  "dependencies": {
    "@nhl-api-ts/sdk": "workspace:^"
  },
  "devDependencies": {
    "@types/node": "^26.2.0",
    "typescript": "^7.0.2"
  }
}
```

`packages/scraper/tsconfig.json` and `packages/scraper/test/tsconfig.json`
are copies of the CLI's:

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "./dist", "rootDir": "./src" },
  "include": ["src/**/*.mts"]
}
```

```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "rootDir": "..",
    "noEmit": true,
    "allowImportingTsExtensions": true
  },
  "include": ["./**/*.mts", "../src/**/*.mts"]
}
```

Also add `LICENSE` (copy the CLI's) and `README.md` (step 9). Root scripts
already use `pnpm -r`, so `build`, `test`, `typecheck` and `typecheck:test`
pick the package up with no root changes. Run `pnpm install` to update
`pnpm-lock.yaml`.

### 2. Source layout

```
packages/scraper/src/
  index.mts            public barrel
  scraper-client.mts   createNHLScraperClient, createSource
  config.mts           ScraperOptions, ScraperConfig, resolveConfig
  logger.mts           ScraperLogger, consoleLogger, createReporter, formatDuration
  retry.mts            withRetry
  seasons.mts          parseSeason, seasonsInRange, seasonFromGameId, parseGameId
  storage.mts          exists, writeFileAtomic, encodeGame, paths, failures file merge
  game-ids.mts         fetchSeasonGameIds, getSeasonGameIds
  run.mts              runSeasons, runGames, runBatch (worker pool)
  sources/pbp.mts      play-by-play Source
  sources/shifts.mts   shift chart Source
  csv.mts              flatten, toCsv
```

Follow AGENTS.md conventions: `#src/*.mjs` imports only, `import type`, no
enums (`const` + type), block statements, descriptive names.

### 3. `config.mts`

```ts
import { isAbsolute, join, resolve } from 'node:path';
import type { ScraperLogger } from '#src/logger.mjs';

export const ScraperFormats = ['json', 'json.gz', 'csv'] as const;
export type ScraperFormat = (typeof ScraperFormats)[number];

export interface ScraperOptions {
  /** Root directory for scraped data. Defaults to `<cwd>/.nhl-api-scraper`. */
  storagePath?: string;
  /** Per-game file format. Defaults to 'json.gz'. */
  format?: ScraperFormat;
  /** Games fetched in parallel. Defaults to 2 (the API throttles around 3 req/s). */
  concurrency?: number;
  /** Pause after each fetched game, per worker, in ms. Defaults to 1000. */
  requestDelayMs?: number;
  /** Game types included by `scrapeSeasons`. Defaults to [2, 3]. */
  gameTypes?: number[];
  /** SDK request timeout in seconds. Defaults to 30. */
  timeout?: number;
  /** SDK request logging to stderr. Defaults to false. */
  debug?: boolean;
  /** Progress output. Defaults to the console; `false` silences it. */
  logger?: ScraperLogger | false;
}

export interface ScraperConfig {
  readonly storagePath: string;
  readonly format: ScraperFormat;
  readonly concurrency: number;
  readonly requestDelayMs: number;
  readonly gameTypes: readonly number[];
  readonly timeout: number;
  readonly debug: boolean;
}

export function resolveConfig(options: ScraperOptions = {}): ScraperConfig {
  const {
    storagePath = join(process.cwd(), '.nhl-api-scraper'),
    format = 'json.gz',
    concurrency = 2,
    requestDelayMs = 1000,
    gameTypes = [2, 3],
    timeout = 30,
    debug = false,
  } = options;

  if (!ScraperFormats.includes(format)) {
    throw new RangeError(
      `format must be one of: ${ScraperFormats.join(', ')} (got '${format}')`,
    );
  }
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError(`concurrency must be a positive integer (got ${concurrency})`);
  }
  if (!(requestDelayMs >= 0)) {
    throw new RangeError(`requestDelayMs must be >= 0 (got ${requestDelayMs})`);
  }

  return {
    storagePath: isAbsolute(storagePath) ? storagePath : resolve(storagePath),
    format,
    concurrency,
    requestDelayMs,
    gameTypes,
    timeout,
    debug,
  };
}
```

### 4. `logger.mts` (port of the original's output, made injectable)

```ts
/** Where scraper output goes. Matches `process.stdout` / `console` by default. */
export interface ScraperLogger {
  /** Enables the in-place status line; otherwise progress prints every 100 games. */
  isTTY: boolean;
  /** Raw write with no newline (status line redraws). */
  write: (text: string) => void;
  /** A line on stdout. */
  log: (line: string) => void;
  /** A line on stderr. */
  warn: (line: string) => void;
}

export function consoleLogger(): ScraperLogger {
  return {
    isTTY: Boolean(process.stdout.isTTY),
    write: (text) => process.stdout.write(text),
    log: (line) => console.log(line),
    warn: (line) => console.warn(line),
  };
}

export const silentLogger: ScraperLogger = {
  isTTY: false,
  write: () => {},
  log: () => {},
  warn: () => {},
};

export function formatDuration(seconds: number) {
  const normalizedSeconds = Math.round(seconds);
  if (normalizedSeconds < 60) {
    return `${normalizedSeconds}s`;
  }
  if (normalizedSeconds < 3600) {
    return `${Math.floor(normalizedSeconds / 60)}m ${normalizedSeconds % 60}s`;
  }
  return `${Math.floor(normalizedSeconds / 3600)}h ${Math.floor((normalizedSeconds % 3600) / 60)}m`;
}

export interface ProgressState {
  label: string;
  processed: number;
  total: number;
  fetched: number;
  failed: number;
  startedAt: number | undefined;
}

/** All output helpers, bound to one logger and clock. */
export function createReporter(logger: ScraperLogger, now: () => number = Date.now) {
  function setStatus(line: string) {
    if (logger.isTTY) {
      logger.write(`\r\x1b[K${line}`);
    }
  }

  function clearStatus() {
    if (logger.isTTY) {
      logger.write('\r\x1b[K');
    }
  }

  function log(message: string) {
    clearStatus();
    logger.log(message);
  }

  function warn(message: string) {
    clearStatus();
    logger.warn(message);
  }

  function progress({ label, processed, total, fetched, failed, startedAt }: ProgressState) {
    const elapsed = startedAt ? (now() - startedAt) / 1000 : 0;
    const rate = elapsed > 0 ? fetched / elapsed : 0;
    const eta = rate > 0 ? formatDuration((total - processed) / rate) : '--';
    const percent = total > 0 ? Math.floor((processed / total) * 100) : 100;
    const line = `${label}  ${processed}/${total} (${percent}%)  ${rate.toFixed(1)} games/s  ETA ${eta}  failures: ${failed}`;

    if (logger.isTTY) {
      setStatus(line);
    } else if (processed > 0 && (processed % 100 === 0 || processed === total)) {
      logger.log(line);
    }
  }

  function listingStarted(label: string) {
    if (!logger.isTTY) {
      logger.log(`${label}  listing games...`);
    }
  }

  function listingProgress(label: string, date: string, found: number) {
    setStatus(`${label}  listing games... week of ${date} (${found} found)`);
  }

  function seasonDone(stats: {
    label: string;
    startedAt: number;
    total: number;
    fetched: number;
    skipped: number;
    failed: number;
  }) {
    log(
      `${stats.label}  done: ${stats.total} games (${stats.fetched} fetched, ${stats.skipped} already cached, ${stats.failed} failed) in ${formatDuration((now() - stats.startedAt) / 1000)}`,
    );
  }

  function runDone(total: number, startedAt: number) {
    log(`finished ${total} season(s) in ${formatDuration((now() - startedAt) / 1000)}`);
  }

  function failuresWritten(total: number, path: string) {
    warn(`${total} games failed, see ${path}. Re-run to retry them.`);
  }

  return {
    log, warn, progress, listingStarted, listingProgress,
    seasonDone, runDone, failuresWritten,
  };
}

export type Reporter = ReturnType<typeof createReporter>;
```

Note: in the original, non-TTY progress lines go straight to `console.log`
without `clearStatus`. That has no effect off a TTY, so `logger.log` is
correct.

### 5. `retry.mts`

```ts
import {
  BadRequestException,
  RateLimitExceededException,
  ResourceNotFoundException,
} from '@nhl-api-ts/sdk';
import type { Reporter } from '#src/logger.mjs';

export const MAX_RETRIES = 6;

export interface RetryDeps {
  reporter: Reporter;
  sleep: (ms: number) => Promise<void>;
  maxRetries?: number;
}

export async function withRetry<Result>(
  what: string,
  fn: () => Promise<Result>,
  { reporter, sleep, maxRetries = MAX_RETRIES }: RetryDeps,
): Promise<Result> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (error) {
      const fatal =
        error instanceof ResourceNotFoundException ||
        error instanceof BadRequestException;

      if (fatal || attempt >= maxRetries) {
        throw error;
      }

      const rateLimited = error instanceof RateLimitExceededException;
      const delay = (rateLimited ? 30_000 : 2000) * 2 ** (attempt - 1);
      const err = error as Error;

      reporter.warn(
        `${what} failed (attempt ${attempt}/${maxRetries}), retrying in ${delay / 1000}s: ${err.name} ${err.message}`,
      );

      await sleep(delay);
    }
  }
}
```

### 6. `seasons.mts`

```ts
import type { Id } from '@nhl-api-ts/sdk';

const SEASON_PATTERN = /^(\d{4})(\d{4})$/;
const GAME_ID_PATTERN = /^\d{10}$/;

/** Validates a `YYYYYYYY` season (second year = first + 1) and returns it as a number. */
export function parseSeason(season: Id, name = 'season'): number {
  const match = SEASON_PATTERN.exec(String(season));
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    throw new RangeError(
      `${name} must be in YYYYYYYY format, e.g. 20102011 (got '${season}')`,
    );
  }
  return Number(season);
}

export function parseGameId(gameId: Id): number {
  if (!GAME_ID_PATTERN.test(String(gameId))) {
    throw new RangeError(`gameId must be a 10-digit game id, e.g. 2015020001 (got '${gameId}')`);
  }
  return Number(gameId);
}

/** 2015020001 -> 20152016 */
export function seasonFromGameId(gameId: number): number {
  const startYear = Math.floor(gameId / 1_000_000);
  return startYear * 10000 + startYear + 1;
}

export function seasonsInRange({ first, last }: { first: number; last: number }) {
  if (first > last) {
    throw new RangeError(`firstSeason must not be after lastSeason (${first} > ${last})`);
  }
  const seasons: number[] = [];
  for (let start = Math.floor(first / 10000); start <= Math.floor(last / 10000); start++) {
    seasons.push(start * 10000 + start + 1);
  }
  return seasons;
}
```

### 7. `storage.mts`

```ts
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { ScraperConfig, ScraperFormat } from '#src/config.mjs';

const gzipAsync = promisify(gzip);

export async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

// Writes to a temp file first so an interrupted run never leaves a partial file behind.
// The pid keeps two runs that overlap on the same game from clobbering each other's temp file.
export async function writeFileAtomic(path: string, data: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

export function gameIdsPath(config: ScraperConfig, season: number) {
  return join(config.storagePath, 'game-ids', `${season}.json`);
}

export function gamePath(config: ScraperConfig, dir: string, season: number, gameId: number) {
  return join(config.storagePath, dir, String(season), `${gameId}.${config.format}`);
}

export function failuresPath(config: ScraperConfig, name: string) {
  return join(config.storagePath, `${name}-failures.json`);
}

/** Serializes one game's payload. `toCsv` is only called for the csv format. */
export async function encodeGame(
  format: ScraperFormat,
  payload: unknown,
  toCsv: () => string,
): Promise<string | Buffer> {
  switch (format) {
    case 'json':
      return JSON.stringify(payload);
    case 'json.gz':
      return gzipAsync(JSON.stringify(payload));
    case 'csv':
      return toCsv();
  }
}

export interface ScrapeFailure {
  gameId: number;
  error: string;
}

/** The failures file's entries, or [] when it doesn't exist. */
export async function readFailures(path: string): Promise<ScrapeFailure[]> {
  if (!(await exists(path))) {
    return [];
  }
  return JSON.parse(await readFile(path, 'utf8')) as ScrapeFailure[];
}

/**
 * Merges this run's outcome into the failures file: entries for every
 * processed id are replaced by this run's failures. Deletes the file when
 * nothing is left. Returns the merged entries.
 */
export async function mergeFailures(
  path: string,
  processed: ReadonlySet<number>,
  failures: ScrapeFailure[],
): Promise<ScrapeFailure[]> {
  const previous = await readFailures(path);
  const merged = [
    ...previous.filter((failure) => !processed.has(failure.gameId)),
    ...failures,
  ].sort((first, second) => first.gameId - second.gameId);

  if (merged.length > 0) {
    await writeFileAtomic(path, JSON.stringify(merged, null, 2));
  } else {
    await rm(path, { force: true });
  }
  return merged;
}
```

### 8. `csv.mts`

```ts
export type CsvValue = string | number | boolean | null | undefined;
export type CsvRow = Record<string, CsvValue>;

/** Flattens nested objects to dot-path columns; arrays become JSON strings. */
export function flatten(value: object, prefix = '', row: CsvRow = {}): CsvRow {
  for (const [key, child] of Object.entries(value)) {
    const column = prefix ? `${prefix}.${key}` : key;
    if (Array.isArray(child)) {
      row[column] = JSON.stringify(child);
    } else if (child !== null && typeof child === 'object') {
      flatten(child, column, row);
    } else {
      row[column] = child as CsvValue;
    }
  }
  return row;
}

function escapeCell(value: CsvValue): string {
  if (value === null || value === undefined) {
    return '';
  }
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * RFC 4180 CSV with a header row. `columns` are always emitted, in order, so
 * every file of a source shares a header. Keys the list doesn't know about
 * are appended, sorted, so new API fields are never dropped.
 */
export function toCsv(rows: CsvRow[], columns: readonly string[]): string {
  const known = new Set(columns);
  const extra = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!known.has(key)) {
        extra.add(key);
      }
    }
  }
  const header = [...columns, ...[...extra].sort()];
  const lines = [
    header.map(escapeCell).join(','),
    ...rows.map((row) => header.map((column) => escapeCell(row[column])).join(',')),
  ];
  return `${lines.join('\n')}\n`;
}
```

#### CSV format

- **Shifts.** One row per `ShiftEntry` in `data`, with columns in this order:
  `id, gameId, teamId, teamAbbrev, teamName, playerId, firstName, lastName,
  period, shiftNumber, startTime, endTime, duration, typeCode, detailCode,
  eventNumber, eventDescription, hexValue`. The `total` envelope is dropped.
  `eventDetails` never appears: `shiftChartData` excludes it by default.
- **Play-by-play.** One row per entry in `plays`. The game columns come
  first: `gameId, season, gameType, gameDate, awayTeamId, awayTeamAbbrev,
  homeTeamId, homeTeamAbbrev`. Then the flattened play, in this order:
  `eventId, sortOrder, periodDescriptor.number, periodDescriptor.periodType,
  periodDescriptor.maxRegulationPeriods, periodDescriptor.otPeriods,
  timeInPeriod, timeRemaining, situationCode, homeTeamDefendingSide,
  typeCode, typeDescKey, pptReplayUrl`. Then every `details.*` field the SDK
  types know:

  ```
  details.eventOwnerTeamId details.xCoord details.yCoord details.zoneCode
  details.shotType details.shootingPlayerId details.goalieInNetId
  details.blockingPlayerId details.hittingPlayerId details.hitteePlayerId
  details.winningPlayerId details.losingPlayerId details.playerId
  details.scoringPlayerId details.scoringPlayerTotal
  details.assist1PlayerId details.assist1PlayerTotal
  details.assist2PlayerId details.assist2PlayerTotal
  details.awayScore details.homeScore details.awaySOG details.homeSOG
  details.typeCode details.descKey details.duration
  details.committedByPlayerId details.drawnByPlayerId details.servedByPlayerId
  details.reason details.secondaryReason
  details.goalInGame details.highlightClip details.highlightClipFr
  details.highlightClipSharingUrl details.highlightClipSharingUrlFr
  details.discreteClip details.discreteClipFr
  ```

  Rows keep the API's `sortOrder` order. `rosterSpots`, broadcasts and the
  other game-level fields are **not** in the CSV. Use `json`/`json.gz` when
  you need them. The README says so. A test checks that the list covers
  every key in the SDK's `playByPlay` fixture (step 10), so a type change
  without a column update shows up.

### 9. Game ids, sources, runner, client

`game-ids.mts`. It is ported from the original, but the dependencies come
in as arguments and the in-progress-season rule is added:

```ts
import type { NHLClient } from '@nhl-api-ts/sdk';
import type { ScraperConfig } from '#src/config.mjs';
import type { Reporter } from '#src/logger.mjs';
import { withRetry } from '#src/retry.mjs';
import { exists, gameIdsPath, writeFileAtomic } from '#src/storage.mjs';
import { readFile } from 'node:fs/promises';

export interface ScraperDeps {
  client: NHLClient;
  config: ScraperConfig;
  reporter: Reporter;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

const COMPLETED_STATES: readonly string[] = ['FINAL', 'OFF'];

// Walks the league-wide weekly schedule so defunct/relocated teams (ATL, PHX, ARI) are still covered.
export async function fetchSeasonGameIds(
  deps: ScraperDeps,
  { season, startDate, endDate, label }: { season: number; startDate: string; endDate: string; label: string },
) {
  const ids = new Set<number>();
  let date: string | undefined = startDate;

  deps.reporter.listingStarted(label);

  while (date && date <= endDate) {
    const currentDate: string = date;
    deps.reporter.listingProgress(label, currentDate, ids.size);

    const week = await withRetry(
      `schedule ${currentDate}`,
      () => deps.client.schedule.weeklySchedule({ date: currentDate }),
      deps,
    );

    for (const day of week.gameWeek) {
      for (const game of day.games) {
        // every game type is listed and cached; `gameTypes` is applied by runSeasons
        if (
          game.season === season &&
          game.gameScheduleState === 'OK' &&
          COMPLETED_STATES.includes(game.gameState)
        ) {
          ids.add(game.id);
        }
      }
    }
    date = week.nextStartDate;
    await deps.sleep(250);
  }
  return [...ids].sort((first, second) => first - second);
}

/** Cached per season, but only once the season is over (the list is final). */
export async function getSeasonGameIds(
  deps: ScraperDeps,
  params: { season: number; startDate: string; endDate: string; label: string },
) {
  const cachePath = gameIdsPath(deps.config, params.season);

  if (await exists(cachePath)) {
    return JSON.parse(await readFile(cachePath, 'utf8')) as number[];
  }

  const ids = await fetchSeasonGameIds(deps, params);
  const today = new Date(deps.now()).toISOString().slice(0, 10);

  if (params.endDate < today) {
    await writeFileAtomic(cachePath, JSON.stringify(ids));
  }
  return ids;
}
```

The original filtered game types while listing, so its cache held only types
2 and 3. Here the list and cache hold **every** game type of the season, and
`runSeasons` filters by `config.gameTypes` afterwards. It uses the type
digits in the id (`Math.floor(id / 10_000) % 100`; `2015020001` → 2). This
gives one cache file per season that is correct for any `gameTypes`. Caching
preseason ids costs nothing, since they are only fetched when asked for.

`sources/*.mts`. Each source is a plain object. Its `fetchGame` returns the
payload to store, or throws to record a failure.

```ts
// sources/shifts.mts
import type { ShiftChart } from '@nhl-api-ts/sdk';
import { flatten, toCsv } from '#src/csv.mjs';
import type { Source } from '#src/run.mjs';

export const SHIFT_COLUMNS = [/* the list above */] as const;

export const shiftsSource: Source<ShiftChart> = {
  name: 'shifts',
  dir: 'shifts',
  retryLabel: (gameId) => `shifts ${gameId}`,
  fetch: (client, gameId) => client.gameCenter.shiftChartData({ gameId }),
  validate: (shifts) => {
    // The stats API sometimes returns no shifts for a game it hasn't processed yet.
    // Don't cache that, so a re-run picks it up once the data is there.
    if (shifts.data.length === 0) {
      throw new Error('no shift data returned');
    }
  },
  toCsv: (shifts) => toCsv(shifts.data.map((shift) => flatten(shift)), SHIFT_COLUMNS),
};
```

```ts
// sources/pbp.mts
export const pbpSource: Source<PlayByPlay> = {
  name: 'pbp',
  dir: 'pbp',
  retryLabel: (gameId) => `pbp ${gameId}`,
  fetch: (client, gameId) => client.gameCenter.playByPlay({ gameId }),
  validate: (pbp) => {
    // Live or future games would be cached half-played; skip until they're final.
    if (!['FINAL', 'OFF'].includes(pbp.gameState)) {
      throw new Error(`game not final (${pbp.gameState})`);
    }
  },
  toCsv: (pbp) =>
    toCsv(
      pbp.plays.map((play) => ({
        gameId: pbp.id,
        season: pbp.season,
        gameType: pbp.gameType,
        gameDate: pbp.gameDate,
        awayTeamId: pbp.awayTeam.id,
        awayTeamAbbrev: pbp.awayTeam.abbrev,
        homeTeamId: pbp.homeTeam.id,
        homeTeamAbbrev: pbp.homeTeam.abbrev,
        ...flatten(play),
      })),
      PBP_COLUMNS,
    ),
};
```

`run.mts`. The season loop and worker pool from the original, split so
`scrapeGames` reuses the per-season batch:

```ts
export interface Source<Payload> {
  name: 'pbp' | 'shifts';
  dir: string;
  retryLabel: (gameId: number) => string;
  fetch: (client: NHLClient, gameId: number) => Promise<Payload>;
  validate: (payload: Payload) => void;
  toCsv: (payload: Payload) => string;
}

export interface SeasonResult {
  season: number;
  total: number;
  fetched: number;
  skipped: number;
  failed: number;
  durationMs: number;
}

export interface ScrapeResult {
  seasons: SeasonResult[];
  /** This run's failures. */
  failures: ScrapeFailure[];
  /** Set when the failures file exists after the run (it may hold older entries too). */
  failuresPath?: string;
  durationMs: number;
}

type GameOutcome = 'fetched' | 'skipped' | 'failed';

async function scrapeGame<Payload>(
  deps: ScraperDeps, source: Source<Payload>, season: number, gameId: number,
): Promise<'fetched' | 'skipped'> {
  const path = gamePath(deps.config, source.dir, season, gameId);
  if (await exists(path)) {
    return 'skipped';
  }
  const payload = await withRetry(source.retryLabel(gameId), () => source.fetch(deps.client, gameId), deps);
  source.validate(payload);
  await writeFileAtomic(path, await encodeGame(deps.config.format, payload, () => source.toCsv(payload)));
  return 'fetched';
}

/** One labelled season: progress, worker pool, summary line. */
async function runBatch<Payload>(
  deps: ScraperDeps,
  source: Source<Payload>,
  { label, season, gameIds, failures, processed }: {
    label: string; season: number; gameIds: number[];
    failures: ScrapeFailure[]; processed: Set<number>;
  },
): Promise<SeasonResult> {
  let fetched = 0;
  let skipped = 0;
  let failed = 0;
  let done = 0;
  const startedAt = deps.now();
  // Cached games are skipped instantly, so the rate is measured from the first real fetch.
  let firstFetchAt: number | undefined;
  const queue = [...gameIds];

  const progress = () =>
    deps.reporter.progress({ label, processed: done, total: gameIds.length, fetched, failed, startedAt: firstFetchAt });

  progress();

  const worker = async () => {
    for (let gameId = queue.shift(); gameId; gameId = queue.shift()) {
      const requestStartedAt = deps.now();
      let outcome: GameOutcome;
      try {
        outcome = await scrapeGame(deps, source, season, gameId);
      } catch (error) {
        outcome = 'failed';
        failures.push({ gameId, error: (error as Error).message });
        deps.reporter.warn(`${label}  game ${gameId} failed: ${(error as Error).message}`);
      }
      switch (outcome) {
        case 'fetched':
          firstFetchAt ??= requestStartedAt;
          fetched++;
          break;
        case 'skipped':
          skipped++;
          break;
        case 'failed':
          failed++;
          break;
      }
      processed.add(gameId);
      done++;
      progress();
      if (outcome === 'fetched') {
        await deps.sleep(deps.config.requestDelayMs);
      }
    }
  };

  await Promise.all(Array.from({ length: deps.config.concurrency }, worker));

  deps.reporter.seasonDone({ label, startedAt, total: gameIds.length, fetched, skipped, failed });
  return { season, total: gameIds.length, fetched, skipped, failed, durationMs: deps.now() - startedAt };
}
```

`runSeasons(deps, source, { first, last })` does the following:

1. Validates the range with `seasonsInRange`.
2. Fetches `season rules` once with `withRetry`.
3. Loops over the seasons with the `[i/n] <season>` label. A missing rule
   warns `no season info, skipping` and continues.
4. Calls `getSeasonGameIds` and filters the ids by `config.gameTypes`, then
   runs `runBatch`.
5. Calls `finish(...)` at the end.

`runGames(deps, source, { gameIds })` parses and dedupes the ids, then groups
them by `seasonFromGameId` in ascending season order (ids sorted within each
group). Each group goes through `runBatch` with the same label format, then
`finish(...)` runs.

`finish` does the following:

1. Logs `runDone(seasonCount, runStartedAt)`.
2. Calls `mergeFailures(failuresPath(config, source.name), processed, failures)`.
3. If this run had failures, logs `failuresWritten(failures.length, path)`.
4. Returns the `ScrapeResult`.

`scraper-client.mts`:

```ts
import { createNHLClient, type Id, type NHLClient } from '@nhl-api-ts/sdk';
import { setTimeout as delay } from 'node:timers/promises';
import { resolveConfig, type ScraperOptions } from '#src/config.mjs';
import { consoleLogger, createReporter, silentLogger } from '#src/logger.mjs';
import { runGames, runSeasons, type ScrapeResult, type Source } from '#src/run.mjs';
import { parseSeason } from '#src/seasons.mjs';
import { pbpSource } from '#src/sources/pbp.mjs';
import { shiftsSource } from '#src/sources/shifts.mjs';
import { failuresPath, readFailures } from '#src/storage.mjs';

export interface ScrapeSeasonsParams {
  /** First season, YYYYYYYY, e.g. 20152016. */
  firstSeason: Id;
  /** Last season (inclusive). Defaults to `firstSeason`. */
  lastSeason?: Id;
}

export interface ScrapeGamesParams {
  /** 10-digit game ids, e.g. 2015020001. Any season or game type. */
  gameIds: Id[];
}

export interface ScraperSource {
  scrapeSeasons: (params: ScrapeSeasonsParams) => Promise<ScrapeResult>;
  scrapeGames: (params: ScrapeGamesParams) => Promise<ScrapeResult>;
  /** Re-scrapes the ids recorded in this source's failures file. */
  retryFailures: () => Promise<ScrapeResult>;
}

/** Test seam: everything `createNHLScraperClient` wires from the environment. Not exported from index. */
export interface ScraperInternals {
  client?: NHLClient;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Not exported from index; tests import it from `#src/scraper-client.mjs`. */
export function createScraperWithDeps(options: ScraperOptions = {}, internals: ScraperInternals = {}) {
  const config = resolveConfig(options);
  const now = internals.now ?? Date.now;
  const deps = {
    config,
    client: internals.client ?? createNHLClient({ timeout: config.timeout, debug: config.debug }),
    reporter: createReporter(options.logger === false ? silentLogger : (options.logger ?? consoleLogger()), now),
    sleep: internals.sleep ?? ((ms: number) => delay(ms)),
    now,
  };

  function createSource<Payload>(source: Source<Payload>): ScraperSource {
    return {
      scrapeSeasons: async ({ firstSeason, lastSeason = firstSeason }) =>
        runSeasons(deps, source, {
          first: parseSeason(firstSeason, 'firstSeason'),
          last: parseSeason(lastSeason, 'lastSeason'),
        }),
      scrapeGames: async ({ gameIds }) => runGames(deps, source, { gameIds }),
      retryFailures: async () => {
        const path = failuresPath(deps.config, source.name);
        const recorded = await readFailures(path); // [] when the file is missing
        if (recorded.length === 0) {
          deps.reporter.log(`no failures recorded at ${path}`);
          return { seasons: [], failures: [], durationMs: 0 };
        }
        return runGames(deps, source, { gameIds: recorded.map((failure) => failure.gameId) });
      },
    };
  }

  return {
    config,
    pbp: createSource(pbpSource),
    shiftChartData: createSource(shiftsSource),
  } as const;
}

/**
 * Builds a scraper that saves play-by-play and shift chart data per game,
 * skipping games already on disk.
 *
 * @example
 * const scraper = createNHLScraperClient({ format: 'csv' });
 * await scraper.pbp.scrapeSeasons({ firstSeason: '20152016', lastSeason: '20172018' });
 */
export function createNHLScraperClient(options: ScraperOptions = {}) {
  return createScraperWithDeps(options);
}

export type NHLScraperClient = ReturnType<typeof createNHLScraperClient>;
```

The public signature is only `(options?)`. The CLI's `createScraper` test
seam builds its scraper with `createScraperWithDeps`. The CLI's tests import
it from the scraper's source through a relative path into
`packages/scraper/src`, which is allowed in tests only. The alternative is a
`./testing` export guarded by the `source` condition. **Use the `./testing`
export:** `"./testing": { "source": "./src/scraper-client.mts" }` with no
`default`, so it can't be imported from the published build.

`index.mts` exports: `createNHLScraperClient`, `NHLScraperClient`,
`ScraperOptions`, `ScraperConfig`, `ScraperFormat`, `ScraperFormats`,
`ScraperLogger`, `ScraperSource`, `ScrapeSeasonsParams`,
`ScrapeGamesParams`, `ScrapeResult`, `SeasonResult`, `ScrapeFailure`,
`formatDuration`.

`scrapeGames` with `gameIds: []` resolves at once with `seasons: []` and
logs `finished 0 season(s) in 0s`, the same as an empty season range.

### 10. Tests (`packages/scraper/test/`)

These rules hold for every test. No network: use `mockFetch(nhlApi({...}))`
with the fixture-backed responder from [Phase 0](#how-the-scraper-and-cli-tests-use-the-fixtures)
(`test/api.mts`) and `afterEach(() => mock.restoreAll())`. All of this runs
in CI as part of `pnpm test`.
Each test gets its own temp directory (`mkdtemp(join(tmpdir(), 'scraper-'))`,
removed in `after`). `sleep` is a no-op that records its calls, and `now` is
a fake clock. A capture logger records `{ stream, text }` entries.

- `seasons.test.mts`: `parseSeason` accepts `20152016` / `'20152016'` and
  rejects `20152017`, `2015`, `'abcdabcd'`; `seasonsInRange`;
  `seasonFromGameId(2015020001) === 20152016`; `parseGameId`.
- `csv.test.mts`: escaping (comma, quote, newline, null/undefined),
  flattening (nested → dot path, arrays → JSON), fixed columns always
  emitted, extras sorted at the end.
- `logger.test.mts`: `formatDuration` (`59s`, `1m 0s`, `1h 1m`). Every row
  of the console output contract, in TTY and non-TTY mode, as exact
  strings.
- `retry.test.mts`: fatal 404/400 throw at once; 500 retries with delays
  2000, 4000, …; 429 uses 30000 × 2^n; gives up after 6; warning text.
- `pbp.test.mts` / `shifts.test.mts`, through `createScraperWithDeps`:
  - `scrapeSeasons` URL sequence: `stats/rest/en/season`, then
    `v1/schedule/<startDate>` following `nextStartDate`; filters season,
    game types, `OK`, `FINAL|OFF`.
  - Writes `game-ids/<season>.json` only for a finished season (fake `now`).
  - Skips existing files (no request) and counts them as `already cached`.
  - Each format: `.json` parses back, `.json.gz` gunzips back, `.csv` has
    the fixed header.
  - Shifts with empty `data` → failure `no shift data returned`, no file.
  - Pbp with `gameState: 'LIVE'` → failure `game not final (LIVE)`.
  - `scrapeGames` groups `['2016020001', '2015020001', '2015020001']` into
    `[1/2] 20152016` (1 game) and `[2/2] 20162017`, with no season-rules or
    schedule requests.
  - Failure-file merge: an old entry for another id survives; an old entry
    for a now-successful id is removed; the file is deleted when empty.
  - The returned `ScrapeResult` counts match the summary lines.
  - `retryFailures`: with a failures file of two ids, where one now succeeds
    and one fails again, it requests only those two games, with no
    season-rules or schedule requests. The file afterwards holds just the
    second id, with its new error. When everything succeeds, the file is
    deleted. With no file, it logs `no failures recorded at <path>` and makes
    no requests.
  - Invalid input (`format: 'xml'`, bad season, bad game id) → `RangeError`.
- `csv-columns.test.mts`: flattens every play in `playByPlayFixture`
  (`@nhl-api-ts/sdk/test-utils/fixtures/game-center`, one play per `typeDescKey`) and
  asserts each key is in `PBP_COLUMNS` or the game columns. Does the same
  for `shiftChartFixture.data` against `SHIFT_COLUMNS`. When
  `pnpm api-types:fixtures` brings in a new field, this test names the
  column to add.
- `urls.test.mts`: one `scrapeSeasons` and one `scrapeGames` run per source.
  Asserts the full URL list with `calledUrls`, following the AGENTS.md rule
  that the URL is the contract.

### 11. Docs and release

- `packages/scraper/README.md`: install, the DX snippet, the options table,
  the storage layout, formats (including the CSV columns and what pbp CSV
  leaves out), resumability, failure files, rate-limit guidance (don't raise
  `concurrency` above ~2–3), the output contract summary, and `logger:
  false`.
- Root `README.md`: a row in the packages table, and
  `npm install @nhl-api-ts/scraper`.
- `AGENTS.md`: add `packages/scraper` to the package list and the layout
  tree, and note that its default logger writes to stdout on purpose.
- `CONTRIBUTING.md`: mention the package if it lists packages.
- `.gitignore`: add `.nhl-api-scraper` so running from the repo root never
  commits data.
- Changeset: `minor` for `@nhl-api-ts/scraper` ("initial release"). The package.json
  version stays `0.0.0`; `changeset version` bumps it to 0.1.0.
- Root `package.json`: change `typecheck:scripts` from
  `pnpm --filter @nhl-api-ts/sdk run typecheck:scripts` to
  `pnpm -r --if-present typecheck:scripts`, so CI typechecks the live-check
  script. Add `"scraper:live-check": "pnpm --filter @nhl-api-ts/scraper run live-check"`.
- `AGENTS.md` commands block: add `pnpm scraper:live-check  # live API, one game (network; never in CI)`.
  Also update three lines that go stale: `typecheck:test` ("typecheck the
  SDK and CLI tests" → include the scraper tests), `typecheck:scripts`
  ("typecheck the SDK build scripts" → the SDK build scripts and the scraper
  live-check script), and `build` ("emits packages/sdk/dist/ and
  packages/cli/dist/" → also `packages/scraper/dist/`).

### 12. Live check (single game, never in CI)

The offline tests prove the logic against real-shaped data. The live check
proves the actual API still answers the way the scraper expects: the URLs,
the envelopes, the `gameState` values and non-empty shift data. It is a
script, not a test. It lives in `scripts/`, which the `test/**/*.test.mts`
glob doesn't match, and `pr.yml` never calls it. This follows the rule
"never call the live API from tests or CI" while still requiring a live run.

`packages/scraper/scripts/tsconfig.json`:

```json
{
  "extends": "../tsconfig.json",
  "compilerOptions": { "rootDir": "..", "noEmit": true, "allowImportingTsExtensions": true },
  "include": ["./**/*.mts", "../src/**/*.mts"]
}
```

`packages/scraper/scripts/live-check.mts`:

```ts
/**
 * Scrapes one real game through the public API, in every format, and checks
 * the files. Hits the live NHL API, so it's never run by `pnpm test` or CI.
 *
 *   pnpm scraper:live-check            # game 2023020280
 *   pnpm scraper:live-check 2015020001
 */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createNHLScraperClient, ScraperFormats } from '@nhl-api-ts/scraper';

const gameId = process.argv[2] ?? '2023020280';
const storagePath = await mkdtemp(join(tmpdir(), 'nhl-scraper-live-'));

try {
  for (const format of ScraperFormats) {
    const scraper = createNHLScraperClient({ storagePath, format });

    for (const [name, source] of [['pbp', scraper.pbp], ['shifts', scraper.shiftChartData]] as const) {
      const first = await source.scrapeGames({ gameIds: [gameId] });
      assert.equal(first.failures.length, 0, `${name} ${format}: ${JSON.stringify(first.failures)}`);
      assert.equal(first.seasons[0]?.fetched, 1, `${name} ${format}: expected a fetch`);

      // a second run must be served from disk
      const second = await source.scrapeGames({ gameIds: [gameId] });
      assert.equal(second.seasons[0]?.skipped, 1, `${name} ${format}: expected a cache hit`);

      // nothing failed, so there is nothing to retry
      const retried = await source.retryFailures();
      assert.equal(retried.seasons.length, 0, `${name} ${format}: expected no retries`);

      const seasonDir = join(storagePath, name, String(first.seasons[0].season));
      const [file] = (await readdir(seasonDir)).filter((entry) => entry.endsWith(`.${format}`));
      const raw = await readFile(join(seasonDir, file));

      if (format === 'csv') {
        const [header, firstRow] = raw.toString('utf8').split('\n');
        assert.ok(header.length > 0 && firstRow.length > 0, `${name} csv: header and at least one row`);
      } else {
        const payload = JSON.parse((format === 'json.gz' ? gunzipSync(raw) : raw).toString('utf8'));
        if (name === 'pbp') {
          assert.ok(['FINAL', 'OFF'].includes(payload.gameState));
          assert.ok(payload.plays.length > 0);
        } else {
          assert.ok(payload.data.length > 0);
        }
      }
      console.error(`ok  ${name} ${format}`);
    }
  }
} finally {
  await rm(storagePath, { recursive: true, force: true });
}
```

The script imports by package name (`@nhl-api-ts/scraper`) with
`--conditions=source`, so it exercises the public barrel exactly as a
consumer would. That needs the package to resolve itself by name, which
works for a package's own `exports` in Node. It keeps the default console
logger, so the run also shows the real output contract on a terminal.
Check the visible output by eye against the
[contract](#console-output-contract).

Done when all AGENTS.md checks pass **and** `pnpm scraper:live-check`
passes on your machine. Paste its output into the PR description.

## Phase 2: `nhl-api-ts scrape` in `@nhl-api-ts/cli`

### 1. Dependency

`packages/cli/package.json`: add `"@nhl-api-ts/scraper": "workspace:^"` to
`dependencies`, then run `pnpm install`. The fetch mock and fixtures come
from `@nhl-api-ts/sdk/test-utils/*`, through the existing SDK dependency.

### 2. Routing

`scrape` is **not** a `ModuleSpec` in `MODULES`. The test "exposes every
SDK method as a command" asserts that `MODULES` names equal the SDK modules
exactly. Its flags (multi-value `--seasons`/`--games`) also don't fit
`ArgSpec`. Add `packages/cli/src/scrape.mts` and branch at the top of
`runCli`:

```ts
// run.mts, first lines of runCli
const scrapeIndex = findScrapeIndex(argv);
if (scrapeIndex !== -1) {
  // drop only the `scrape` token, by index, so global flags before it
  // (`--debug`, `--storage d`) still reach runScrape
  const scrapeArgv = argv.filter((_, index) => index !== scrapeIndex);
  return runScrape(scrapeArgv, io);
}
```

Do not use `findTargets` for this check: it only knows `--timeout` takes a
value, so for `--storage d scrape pbp` it returns `['d', 'scrape']` and the
branch would never run. `findScrapeIndex` scans `argv`, skips the value
after any of `--timeout`, `--storage`, `--format`, `--concurrency` and
`--request-delay` (the `--name=value` form is a single token, so nothing is
skipped), treats the first remaining bare token (not starting with `-`) as
the module, and returns its index if it equals `scrape`, else `-1`. Add a
test that `--storage d scrape pbp --games …` runs the scrape.

`CliIO` gains an optional test seam, like `createClient`:

```ts
export interface CliIO {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  createClient?: (options: ClientOptions) => NHLClient;
  createScraper?: (options: ScraperOptions) => NHLScraperClient;
}
```

`scrape.mts` needs `CliIO`, so move `CliIO` to a small `src/io.mts`
(imported as `#src/io.mjs`) to avoid an import cycle between `run.mts` and
`scrape.mts`, and re-export it from `run.mts`.

### 3. Parsing

```
nhl-api-ts scrape <source> (--seasons <first> [last] | --games <id> [id...] | --retry-failures)
                  [--storage <dir>] [--format json|json.gz|csv]
                  [--concurrency <n>] [--request-delay <ms>]
                  [--timeout <seconds>] [--debug] [-h, --help]
```

- `<source>` is `pbp` or `shifts`. It maps to `scraper.pbp` /
  `scraper.shiftChartData`.
- Values for `--seasons` and `--games` can come in any of these forms:
  `--seasons=A B`, `--seasons A B`, `--seasons=A,B`, `--seasons A,B`. Parse
  with `parseArgs({ tokens: true, allowPositionals: true, strict: true })`.
  Walk the tokens in order: positionals right after a `--seasons`/`--games`
  option token belong to it, and the first positional is `<source>`. Split
  every value on commas.
- Exactly one of `--seasons` / `--games` / `--retry-failures` is allowed.
  `--seasons` takes 1 or 2 values (`[first]` → single season). `--games`
  takes ≥ 1. `--retry-failures` is a boolean, maps to
  `scraper.<source>.retryFailures()`, and reads the failures file under
  `--storage`.
- `--storage` maps to `storagePath` and `--format` to `format`. Both are
  optional and the library supplies the defaults.
- `--timeout` / `--debug` reuse the global meaning. The scraper's timeout
  default is 30, not the CLI's 10. `--compact` and `--no-follow-redirects`
  don't apply: reject them with a usage error, or don't declare them, which
  makes `strict` reject them.

```ts
// scrape.mts, the multi-value walk
const { tokens } = parseArgs({
  args: argv,
  allowPositionals: true,
  strict: true,
  tokens: true,
  options: SCRAPE_OPTIONS,
});

let source: string | undefined;
let listOption: 'seasons' | 'games' | undefined;
const lists: { seasons?: string[]; games?: string[] } = {};
const values: Record<string, string | boolean> = {};

for (const token of tokens) {
  if (token.kind === 'option') {
    if (token.name === 'seasons' || token.name === 'games') {
      listOption = token.name;
      lists[token.name] = [...(lists[token.name] ?? []), ...splitList(token.value)];
    } else {
      listOption = undefined;
      values[token.name] = token.value ?? true;
    }
  } else if (token.kind === 'positional') {
    if (listOption) {
      lists[listOption]?.push(...splitList(token.value));
    } else if (source === undefined) {
      source = token.value;
    } else {
      throw new UsageError(`unexpected argument '${token.value}'`);
    }
  }
}
```

Declare `seasons` and `games` as `{ type: 'string' }`. This means
`--seasons` with no value at the end is a parseArgs error, which becomes a
usage error.

### 4. Execution, output, exit codes

- The scraper's default `consoleLogger()` writes straight to
  `process.stdout` / `console`, so the original output is unchanged in a
  real terminal (status line included). In tests, `createScraper` injects a
  capture logger built from `io`: `isTTY: false`, with `log` → `io.stdout`
  and `warn` → `io.stderr`. `write` is unused when not a TTY.
- Nothing extra goes to stdout (no JSON result), so the output stays
  identical to the original.
- Exit codes:
  - `0`: the run completed, **including when some games failed**. This
    matches the original. Failed games are reported on stderr (the per-game
    warning and `<n> games failed, see <path>. Re-run to retry them.`),
    recorded in the failures file, and retried with `--retry-failures` or by
    re-running.
  - `1`: the run itself failed: reading the season rules or listing a
    season's games failed after retries, or there was a filesystem error.
    Print `error: <message>` (HTTP status included for `NHLApiException`), as
    the other commands do.
  - `2`: usage error or `RangeError` from the library (bad season, game id
    or format). Print the error and the scrape help.
- `nhl-api-ts scrape --help` and `nhl-api-ts scrape <source> --help` print
  the help.

Scrape help:

```
Usage: nhl-api-ts scrape <source> (--seasons <first> [last] | --games <id...> | --retry-failures) [options]

Download play-by-play or shift chart data per game to disk. Games already on
disk are skipped, so an interrupted run resumes where it stopped.

Sources:
  pbp     Play-by-play (game-center play-by-play)
  shifts  Shift chart data (game-center shift-chart-data)

Options:
  --seasons <first> [last]  Season range in YYYYYYYY format, e.g. 20152016 20172018
  --games <id...>           Game ids, space or comma separated, e.g. 2015020001 2016020001
  --retry-failures          Re-scrape the games recorded in <storage>/<source>-failures.json
  --storage <dir>           Storage directory (default: ./.nhl-api-scraper)
  --format <format>         json, json.gz or csv (default: json.gz)
  --concurrency <n>         Parallel requests (default: 2)
  --request-delay <ms>      Pause after each fetched game (default: 1000)
  --timeout <seconds>       Request timeout (default: 30)
  --debug                   Log requests to stderr
  -h, --help                Show help

Examples:
  nhl-api-ts scrape pbp --seasons 20152016 20172018 --format csv
  nhl-api-ts scrape shifts --games 2015020001 2016020001 --storage ./data
```

Add a line to the root help in `rootHelp()` after the modules table:

```
Scrapers:
  scrape  Download play-by-play / shift data to disk (see 'nhl-api-ts scrape --help')
```

### 5. CLI tests (`packages/cli/test/scrape.test.mts`)

All tests use a temp `--storage` and `mockFetch(nhlApi({...}))`, the
fixture-backed responder from the scraper's `test/api.mts` (see
[Phase 0](#how-the-scraper-and-cli-tests-use-the-fixtures)). `createScraper`
injects a no-op `sleep` and the capture logger through
`createScraperWithDeps` (`@nhl-api-ts/scraper/testing`). They run in CI as
part of `pnpm test`.

- Every value form of `--seasons` and `--games` parses to the same call.
- `scrape pbp --games 2015020001` → one request to
  `.../gamecenter/2015020001/play-by-play`, file
  `<storage>/pbp/20152016/2015020001.json.gz`, exit 0. Stdout has
  `[1/1] 20152016  done: 1 games (1 fetched, 0 already cached, 0 failed) in 0s`
  and `finished 1 season(s) in 0s`.
- `scrape shifts --seasons 20152016` → requests rules, then schedule, then
  shift charts. `--format csv` writes `.csv`.
- A failed game → exit 0, and stderr has `game <id> failed:` and
  `games failed, see <storage>/shifts-failures.json. Re-run to retry them.`
- Rules or schedule request failing after retries → exit 1 with `error: ...`.
- `scrape shifts --retry-failures` after that failure, with the game now
  answering → one shift-chart request, exit 0, and the failures file is gone.
  With no failures file → stdout `no failures recorded at <path>`, exit 0, no
  requests.
- Usage errors → exit 2: unknown source, none or more than one of
  `--seasons`/`--games`/`--retry-failures`, three seasons, a bad season, a bad game id,
  `--format xml`, a stray positional.
- `scrape --help` → exit 0. The root `--help` mentions `scrape`.
- The existing "exposes every SDK method as a command" test is unchanged and
  still passes.

### 6. Docs and release

- `packages/cli/README.md`: a "Scraping" section with the four example
  commands, the options, the storage layout (link to the scraper README) and
  the exit codes.
- `packages/sdk/llms.txt`: add a link to the scraper README only (the CLI's
  new section is covered by the existing `packages/cli/README.md` link;
  linking it again would copy the file twice into `llms-full.txt`), then run `pnpm docs:llms`. CI diffs `llms-full.txt`.
- Changeset: `minor` for `@nhl-api-ts/cli` ("add `scrape` command").
- Optional: `--version` also prints the scraper version
  (`@nhl-api-ts/cli 0.2.0 (sdk 0.4.0, scraper 0.1.0)`). This changes existing
  output and its test, so it is **not** part of this plan unless asked.

Done when all AGENTS.md checks pass **and** the live single-game check
passes through the CLI. This is network, run by hand, never in CI. Paste the
output into the PR description:

```bash
dir=$(mktemp -d)
node --conditions=source packages/cli/src/cli.mts scrape pbp    --games 2023020280 --storage "$dir"               # exit 0, 1 fetched
node --conditions=source packages/cli/src/cli.mts scrape shifts --games 2023020280 --storage "$dir" --format csv  # exit 0, 1 fetched
node --conditions=source packages/cli/src/cli.mts scrape pbp    --games 2023020280 --storage "$dir"               # exit 0, 1 already cached
ls -R "$dir" && rm -rf "$dir"
```

The printed lines must match the [console output contract](#console-output-contract).

## Resolved questions

1. **Exit code when games fail:** `0`, as in the original. `retryFailures()`
   / `--retry-failures` was added instead (decision 11).
2. **Play-by-play failures file:** `pbp-failures.json` (decision 3).
3. **`rosterSpots` in pbp CSV:** left out and documented in the README. Use
   `json` / `json.gz` for rosters.
