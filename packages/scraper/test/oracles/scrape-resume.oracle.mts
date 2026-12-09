/*
This oracle owns the scraper's resume promise over a sequence of runs: 
  which games a run requests, 
  which per-game files exist after it, 
  the failures file, and the result it returns. 
  
It drives `scrapeGames` and `retryFailures` on both sources, and owns `src/run.mts#runGames`, 
the failure merge in `src/storage.mts`, and the two sources (their names pick the failures file).

```ts
await scraper.pbp.scrapeGames({ gameIds: [a, b] }) // → b fails: pbp-failures.json lists b, only a on disk
await scraper.pbp.scrapeGames({ gameIds: [a] }) // → a skipped with no request; b's entry kept
await scraper.pbp.retryFailures() // → b fetched: the file is deleted, failuresPath unset
await scraper.pbp.retryFailures() // → no request when no failures are recorded
await scraper.pbp.scrapeGames({ gameIds: [a] }) // → a fetched again when the format is csv
```

Why does the second run keep b's failure though it fetched nothing for b?
The failures file is shared by every run of a source, and a run only answers
for the games it processed: a game outside the run keeps its entry, and a
game the run skips because it is cached loses it.

Two parts carry the state. The cache is the set of (game, format) files on
disk: a run skips a cached game and adds every game it fetched and
validated. The record is each game's latest outcome: a run replaces the
outcome of every game it processed, and the failures file lists the games
whose latest outcome is a failure.

The laws, from packages/scraper/README.md. 

B1, skip: for every run, a listed
game whose file exists in the run's format gets no request, and every other
listed game is requested ("A game whose file exists is skipped with no
request ... The skip check is per format"). 

B2, the cache: after every run,
the per-game files are exactly the games fetched and validated in that
format at least once; a game that keeps failing, with a 404, a 400, a 5xx on
all six tries, or data that is not final, is never written ("there are never
partial files"; the pbp source does not cache a game that is not final, and
the shifts source does not cache an empty shift list). 

B3, the record: after
every run, `<source>-failures.json` lists each game whose latest outcome
failed, once, sorted by id, each entry with a non-empty `error` message
(the README's `[{ gameId, error }]`); it is deleted when empty, and
`failuresPath` is set exactly when it exists. 

B4, the result: `result.failures` is this run's
failures, and each season's `total` is that season's distinct ids, split
into `fetched`, `skipped` and `failed`. 

B5, retry: `retryFailures()`
processes exactly the recorded games, in the client's current format, and
makes no request when none are recorded. 

B6, the throttle: in every run,
each fetched game is followed by one `requestDelayMs` pause, and a skipped
or failed game by none (`ScraperOptions.requestDelayMs`: "Pause after each
fetched game, per worker").

The model steps the cache and the record once per run, from the plan alone:
each call's ids, format, and how the fake API answers each game in that run
(ok, ok on the second try, not final, 404, 400, or 5xx every time). The
driver runs each call in a fresh scraper over one temporary `outDir`, with a
fetch stub over the repo's fake NHL API, a sleep that records its delays,
a `requestDelayMs` of 1234 (no retry backoff is 1234 ms), and no logger. After
each run it records the games requested, the files under the source's
directory, the failures file as written, and the result. The check compares
each run's observations with the model's, one law's fields per property.

Limits: `scrapeSeasons` (the schedule listing) is not driven. A process
killed mid-write, and two processes sharing an `outDir`, are not modelled.
The order of `result.failures` and of the requests follows the worker pool,
so both compare as sets. The retry backoff delays, `durationMs` and the
progress output are not checked; the exact `error` wording is not checked.
*/
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ScraperFormat } from '@nhl-api-ts/scraper';
import { createScraperWithDeps } from '@nhl-api-ts/scraper/testing';
import { createNHLClient } from '@nhl-api-ts/sdk';
import {
  differs,
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';
import fc from 'fast-check';
import { nhlApi, playByPlay, shifts } from '../api.mts';

/**
 * -------------- HISTORIES: The inputs --------------
 *
 * This section defines what one test case is, and fast-check generates random ones.
 *
 * A History holds:
 *   source: pbp or shiftChartData, the source every run drives.
 *   runs: 1 to 5 Runs over one outDir. Each Run has
 *     call: scrapeGames or retryFailures. retryFailures ignores gameIds.
 *     gameIds: up to 6 ids from POOL, duplicates allowed.
 *     format: json, json.gz or csv.
 *     concurrency: 1 to 3 workers.
 *     outcomes: how the fake API answers each POOL game in this run.
 *
 * The generators choose values that are likely to find bugs:
 *   POOL: five games over two seasons, one of them a playoff game, so runs list the same ids again and a run spans seasons.
 *   outcomeArb: ok (weighted double), okOnRetry, notFinal, notFound, badRequest and serverError.
 *   format: drawn per run, so a game cached in one format is listed again in another.
 */

/** Two regular-season games and a playoff game in 2015-16, two in 2016-17. */
const POOL = [
  2015020001, 2015020002, 2015030111, 2016020001, 2016020002,
] as const;
type GameId = (typeof POOL)[number];

/** How the fake API answers a game during one run. */
type Outcome =
  | 'ok'
  | 'okOnRetry'
  | 'notFinal'
  | 'notFound'
  | 'badRequest'
  | 'serverError';

interface Run {
  call: 'scrapeGames' | 'retryFailures';
  /** The ids given to scrapeGames, duplicates allowed; unused by retryFailures. */
  gameIds: GameId[];
  format: ScraperFormat;
  concurrency: number;
  /** The outcome of each POOL game, by position. */
  outcomes: Outcome[];
}

interface History {
  source: 'pbp' | 'shiftChartData';
  runs: Run[];
}

const outcomeArb = fc.constantFrom<Outcome>(
  'ok',
  'ok',
  'okOnRetry',
  'notFinal',
  'notFound',
  'badRequest',
  'serverError',
);

const runArb: fc.Arbitrary<Run> = fc.record({
  call: fc.constantFrom('scrapeGames', 'scrapeGames', 'retryFailures'),
  gameIds: fc.array(fc.constantFrom(...POOL), { maxLength: 6 }),
  format: fc.constantFrom<ScraperFormat>('json', 'json.gz', 'csv'),
  concurrency: fc.integer({ min: 1, max: 3 }),
  outcomes: fc.array(outcomeArb, {
    minLength: POOL.length,
    maxLength: POOL.length,
  }),
});

const historyArb: fc.Arbitrary<History> = fc.record({
  source: fc.constantFrom('pbp', 'shiftChartData'),
  runs: fc.array(runArb, { minLength: 1, maxLength: 5 }),
});

/**
 * -------------- MODEL: what should happen --------------
 *
 * model(history) steps the cache and the record once per run and returns one RunExpected per run, without running the scraper.
 *
 * It is an independent restatement of the README:
 *   cache: the season/game.ext files on disk. A listed game whose file is cached is skipped; a game that answers (ok or okOnRetry) is added.
 *   record: the games whose latest outcome failed. A failed game is added, a fetched or skipped game is removed, and a game the run doesn't list keeps its entry.
 *   retried: for retryFailures, the recorded games before the run. They are the run's listed games.
 *   requested, failures: sorted, because the worker pool's order isn't owed.
 *   files, failuresFile, errorsGiven, failuresPath: the cache and record after the run. No failures file when the record is empty.
 *   pauses: one per fetched game (B6).
 *   seasons: total, fetched, skipped and failed per season, over the distinct listed ids.
 *   seasonOf, fileOf, EXTENSION: the README's storage layout written out by hand.
 */
interface SeasonCounts {
  season: number;
  total: number;
  fetched: number;
  skipped: number;
  failed: number;
}

/** What one run owes, at the checkpoint after it returns. */
interface RunExpected {
  requested: number[];
  files: string[];
  failuresFile: number[] | null;
  /** Every failures-file entry has a non-empty error; null with no file (B3). */
  errorsGiven: boolean | null;
  failuresPath: boolean;
  /** requestDelayMs pauses in the run (B6). */
  pauses: number;
  failures: number[];
  seasons: SeasonCounts[];
  /** The ids a retryFailures run processes (B5); null for scrapeGames. */
  retried: number[] | null;
}

/** 2015020001 → 20152016 (README: files are stored per season). */
function seasonOf(gameId: number) {
  const startYear = Math.floor(gameId / 1_000_000);
  return startYear * 10000 + startYear + 1;
}

// The sources' file extensions (README, Storage).
const EXTENSION: Record<ScraperFormat, string> = {
  json: 'json',
  'json.gz': 'json.gz',
  csv: 'csv',
};

function fileOf(gameId: number, format: ScraperFormat) {
  return `${seasonOf(gameId)}/${gameId}.${EXTENSION[format]}`;
}

/** A game is fetched and validated when it answers, now or on a retry. */
function succeeds(outcome: Outcome) {
  return outcome === 'ok' || outcome === 'okOnRetry';
}

function byNumber(first: number, second: number) {
  return first - second;
}

function model(history: History): RunExpected[] {
  // The cache: files on disk. The record: games whose latest outcome failed.
  const cache = new Set<string>();
  const record = new Set<number>();

  return history.runs.map((run) => {
    const retried =
      run.call === 'retryFailures' ? [...record].sort(byNumber) : null;

    const listed = retried ?? [...new Set<number>(run.gameIds)];

    function outcomeOf(gameId: number) {
      return run.outcomes[POOL.indexOf(gameId as GameId)];
    }

    const requested: number[] = [];
    const failures: number[] = [];
    const counts = new Map<number, SeasonCounts>();

    for (const gameId of listed) {
      const season = seasonOf(gameId);
      const seasonCounts = counts.get(season) ?? {
        season,
        total: 0,
        fetched: 0,
        skipped: 0,
        failed: 0,
      };

      counts.set(season, seasonCounts);
      seasonCounts.total += 1;

      const file = fileOf(gameId, run.format);

      if (cache.has(file)) {
        seasonCounts.skipped += 1;
        record.delete(gameId);
        continue;
      }

      requested.push(gameId);

      if (succeeds(outcomeOf(gameId))) {
        cache.add(file);
        seasonCounts.fetched += 1;
        record.delete(gameId);
      } else {
        failures.push(gameId);
        seasonCounts.failed += 1;
        record.add(gameId);
      }
    }

    const failuresFile = record.size > 0 ? [...record].sort(byNumber) : null;

    return {
      requested: requested.sort(byNumber),
      files: [...cache].sort(),
      failuresFile,
      errorsGiven: failuresFile === null ? null : true,
      failuresPath: failuresFile !== null,
      pauses: [...counts.values()].reduce(
        (sum, season) => sum + season.fetched,
        0,
      ),
      failures: failures.sort(byNumber),
      seasons: [...counts.values()].sort(
        (first, second) => first.season - second.season,
      ),
      retried,
    };
  });
}

/**
 * -------------- DRIVER: what actually happens --------------
 *
 * driver runs every Run in a fresh scraper (createScraperWithDeps) over one temporary outDir, deleted at the end. Each scraper gets:
 *   fakeFetch: the repo's fake NHL API, answering each game by its outcome in this run: a 503 then the game for okOnRetry, a LIVE game or an empty shift list for notFinal, and a 404, 400 or 500 for the rest. It records each game requested.
 *   sleep: records its delays instead of waiting. REQUEST_DELAY (1234 ms) equals no retry backoff, so pauses count only the throttle.
 *   now: always 0, and no logger.
 *
 * After each run it calls observe(`run ${index}`, value) with:
 * 1. requested: the games the fetch stub saw.
 * 2. files: the files under the source's directory (pbp/ or shifts/).
 * 3. failuresFile, errorsGiven: read from pbp-failures.json or shifts-failures.json, null when it's missing.
 * 4. pauses: the sleeps equal to REQUEST_DELAY.
 * 5. failuresPath, failures, seasons: from the returned result.
 *
 * If a run throws, the error is recorded as that run's observation and later runs are not driven.
 */
const SOURCE_DIR = { pbp: 'pbp', shiftChartData: 'shifts' } as const;
const FAILURES_FILE = {
  pbp: 'pbp-failures.json',
  shiftChartData: 'shifts-failures.json',
} as const;

/** The files under `dir`, relative to it; none before the first write. */
async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, {
    recursive: true,
    withFileTypes: true,
  }).catch(() => []);
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1))
    .sort();
}

async function readFailuresFile(path: string) {
  try {
    const entries = JSON.parse(await readFile(path, 'utf8')) as {
      gameId: number;
      error?: unknown;
    }[];
    return {
      failuresFile: entries.map((entry) => entry.gameId),
      errorsGiven: entries.every(
        (entry) => typeof entry.error === 'string' && entry.error.length > 0,
      ),
    };
  } catch {
    return { failuresFile: null, errorsGiven: null };
  }
}

/** The scraper's requestDelayMs in every run; no retry backoff equals it. */
const REQUEST_DELAY = 1234;

/** A fetch over the fake NHL API that answers each game by its outcome. */
function fakeFetch(run: Run, requested: Set<number>): typeof fetch {
  const attempts = new Map<number, number>();

  function answer<Payload>(
    gameId: number,
    payload: Payload,
    notFinal: Payload,
  ) {
    requested.add(gameId);

    const attempt = (attempts.get(gameId) ?? 0) + 1;
    attempts.set(gameId, attempt);

    switch (run.outcomes[POOL.indexOf(gameId as GameId)]) {
      case 'ok':
        return payload;
      case 'okOnRetry':
        return attempt === 1 ? { status: 503 } : payload;
      case 'notFinal':
        return notFinal;
      case 'notFound':
        return { status: 404 };
      case 'badRequest':
        return { status: 400 };
      case 'serverError':
        return { status: 500 };
    }
  }

  const responder = nhlApi({
    pbp: (gameId) =>
      answer(
        gameId,
        playByPlay(gameId),
        playByPlay(gameId, { gameState: 'LIVE' }),
      ),
    shiftChart: (gameId) =>
      answer(gameId, shifts(gameId), shifts(gameId, { data: [] })),
  });

  return (async (url: string) => {
    const { status = 200, body = {} } = responder(String(url));
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;
}

async function driver(
  history: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const outDir = await mkdtemp(join(tmpdir(), 'scrape-resume-oracle-'));
  try {
    for (const [index, run] of history.runs.entries()) {
      const requested = new Set<number>();
      const sleeps: number[] = [];
      const scraper = createScraperWithDeps(
        {
          outDir,
          format: run.format,
          concurrency: run.concurrency,
          requestDelayMs: REQUEST_DELAY,
          logger: false,
        },
        {
          client: createNHLClient({ fetch: fakeFetch(run, requested) }),
          sleep: async (ms) => {
            sleeps.push(ms);
          },
          now: () => 0,
        },
      );
      const source = scraper[history.source];

      try {
        const result =
          run.call === 'retryFailures'
            ? await source.retryFailures()
            : await source.scrapeGames({ gameIds: run.gameIds });

        observe(`run ${index}`, {
          requested: [...requested].sort(byNumber),
          files: await listFiles(join(outDir, SOURCE_DIR[history.source])),
          ...(await readFailuresFile(
            join(outDir, FAILURES_FILE[history.source]),
          )),
          pauses: sleeps.filter((ms) => ms === REQUEST_DELAY).length,
          failuresPath: result.failuresPath !== undefined,
          failures: result.failures
            .map((failure) => failure.gameId)
            .sort(byNumber),
          seasons: result.seasons.map(
            ({ season, total, fetched, skipped, failed }) => ({
              season,
              total,
              fetched,
              skipped,
              failed,
            }),
          ),
        });
      } catch (error) {
        observe(`run ${index}`, {
          error: { name: (error as Error).name, message: String(error) },
        });
        return;
      }
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

/**
 * -------------- CHECK: comparing the two --------------
 *
 * This section holds the comparison. Each law compares only its own fields:
 *   LAW: the six law names, B1 to B6.
 *   checkFields(law, fields, applies): compares fields(observed) with fields(expected) run by run and fails on the first run that differs. A run that threw fails with its error. applies skips the runs a law says nothing about.
 *
 * Each property passes checkFields its own fields:
 *   - requested → B1 skip
 *   - files → B2 cache
 *   - failuresFile, errorsGiven and failuresPath → B3 record
 *   - failures and seasons → B4 result
 *   - requested and the season totals, on retryFailures runs only → B5 retry
 *   - pauses → B6 throttle
 *
 */
const LAW = {
  skip: 'B1 cached games are not requested',
  cache: 'B2 only finished games reach disk',
  record: 'B3 the failures file tracks the latest outcome',
  result: 'B4 the result reports this run',
  retry: 'B5 retryFailures retries what is recorded',
  throttle: 'B6 each fetched game is followed by one pause',
} as const;

type RunObservation = Partial<RunExpected> & { error?: unknown };

/** The check of one law: compares the fields it owns, run by run. */
function checkFields(
  law: string,
  fields: (run: RunExpected | RunObservation) => unknown,
  applies: (expected: RunExpected) => boolean = () => true,
) {
  return (
    _history: History,
    trace: ReadonlyArray<Observation>,
    expected: RunExpected[],
  ): Verdict => {
    for (const [index, owed] of expected.entries()) {
      const checkpoint = `run ${index}`;
      const seen = trace.find(
        (observation) => observation.checkpoint === checkpoint,
      )?.value as RunObservation | undefined;
      if (!applies(owed)) {
        continue;
      }
      const verdict = differs(
        checkpoint,
        law,
        seen?.error ?? (seen && fields(seen)),
        fields(owed),
      );
      if (verdict) {
        return verdict;
      }
    }
    return pass;
  };
}

/**
 * -------------- REACH: makes sure the hard cases get tested  --------------
 *
 * Random generation can miss rare cases, so this section tracks them and forces them when needed:
 *   STATE: nine cases the run must hit, such as
 *      a cached game listed again,
 *      a recorded failure kept by a run that doesn't list it,
 *      a later success clearing a failure,
 *      the failures file deleted,
 *      retryFailures with nothing recorded,
 *      a game answering on its second try,
 *      a game cached in another format fetched again,
 *      the same id twice in one call,
 *      and several workers in a run with a failure.
 *   reached(history): walks the runs with the model's expectations and lists the states a history hits.
 *   constructed: one hand-built five-run history (fail, skip, retry, retry again, change format) that hits every state. It keeps only the base's source.
 *   histories: the config passed to each property: the generator, 25 runs, the fixed seed 20261205, the required states, the constructed case and 2 bases.
 *   outcomes, GAME_A, GAME_B, GAME_C: helpers for building the constructed history.
 *   corruptRun, CYCLE: helpers the calibrations use to edit one run of the constructed history.
 */

const STATE = {
  skipped: 'a cached game is listed again',
  kept: 'a recorded failure outlives a run that does not list it',
  cleared: 'a later success clears a recorded failure',
  deleted: 'the failures file is deleted',
  nothingRecorded: 'retryFailures with nothing recorded',
  okOnRetry: 'a game answers on its second try',
  otherFormat: 'a game cached in another format is fetched again',
  duplicate: 'the same id twice in one call',
  workers: 'several workers in a run with a failure',
} as const;

function reached(history: History, _trace: unknown, expected: RunExpected[]) {
  const states = new Set<string>();
  const fetchedIn = new Map<number, Set<ScraperFormat>>();
  let before: RunExpected | undefined;

  for (const [index, run] of history.runs.entries()) {
    const owed = expected[index];
    const recordBefore = before?.failuresFile ?? [];
    const listed = owed.retried ?? run.gameIds;

    if (owed.seasons.some((season) => season.skipped > 0)) {
      states.add(STATE.skipped);
    }

    if (recordBefore.some((gameId) => !listed.includes(gameId as GameId))) {
      states.add(STATE.kept);
    }

    if (
      recordBefore.some(
        (gameId) =>
          owed.requested.includes(gameId) && !owed.failures.includes(gameId),
      )
    ) {
      states.add(STATE.cleared);
    }

    if (recordBefore.length > 0 && owed.failuresFile === null) {
      states.add(STATE.deleted);
    }

    if (run.call === 'retryFailures' && recordBefore.length === 0) {
      states.add(STATE.nothingRecorded);
    }

    if (
      owed.requested.some(
        (gameId) =>
          run.outcomes[POOL.indexOf(gameId as GameId)] === 'okOnRetry',
      )
    ) {
      states.add(STATE.okOnRetry);
    }

    for (const gameId of owed.requested) {
      const formats = fetchedIn.get(gameId) ?? new Set();

      if (
        [...formats].some((format) => format !== run.format) &&
        !owed.failures.includes(gameId)
      ) {
        states.add(STATE.otherFormat);
      }

      if (!owed.failures.includes(gameId)) {
        formats.add(run.format);
        fetchedIn.set(gameId, formats);
      }
    }

    if (
      run.call === 'scrapeGames' &&
      new Set(run.gameIds).size < run.gameIds.length
    ) {
      states.add(STATE.duplicate);
    }

    if (run.concurrency > 1 && owed.failures.length > 0) {
      states.add(STATE.workers);
    }

    before = owed;
  }

  return [...states];
}

const [GAME_A, GAME_B, , GAME_C] = POOL;

/** Every POOL game answers `ok`, except the ones given. */
function outcomes(overrides: Partial<Record<GameId, Outcome>>): Outcome[] {
  return POOL.map((gameId) => overrides[gameId] ?? 'ok');
}

const constructed = [
  {
    name: 'fail, skip, retry, retry again, change format',
    enters: Object.values(STATE),
    build: (history: History): History => ({
      source: history.source,
      runs: [
        {
          call: 'scrapeGames',
          gameIds: [GAME_A, GAME_B, GAME_B, GAME_C],
          format: 'json',
          concurrency: 2,
          outcomes: outcomes({ [GAME_B]: 'serverError', [GAME_C]: 'notFinal' }),
        },
        {
          call: 'scrapeGames',
          gameIds: [GAME_A],
          format: 'json',
          concurrency: 1,
          outcomes: outcomes({}),
        },
        {
          call: 'retryFailures',
          gameIds: [],
          format: 'json',
          concurrency: 2,
          outcomes: outcomes({ [GAME_B]: 'okOnRetry' }),
        },
        {
          call: 'retryFailures',
          gameIds: [],
          format: 'json',
          concurrency: 1,
          outcomes: outcomes({}),
        },
        {
          call: 'scrapeGames',
          gameIds: [GAME_A],
          format: 'csv',
          concurrency: 1,
          outcomes: outcomes({}),
        },
      ],
    }),
  },
];

const histories = {
  arbitrary: historyArb,
  runs: 25,
  fixedSeeds: [20261205],
  states: Object.values(STATE),
  measured: [],
  constructed,
  bases: 2,
};

/** Replaces one field of one run's observation. */
function corruptRun(
  trace: ReadonlyArray<Observation>,
  index: number,
  edit: (run: RunExpected) => Partial<RunExpected>,
): Observation[] {
  return trace.map((observation) =>
    observation.checkpoint === `run ${index}`
      ? {
          ...observation,
          value: {
            ...(observation.value as RunExpected),
            ...edit(observation.value as RunExpected),
          },
        }
      : observation,
  );
}

const CYCLE = { constructed: 'fail, skip, retry, retry again, change format' };

/**
 * -------------- PROPERTIES: One oracle property per law --------------
 *
 * All six properties share the same histories, model, driver and reach. Each one has:
 *  its own law statement
 *  an authority: the README section, JSDoc or dated decision the law comes from
 *  limits: what the property deliberately doesn't cover
 *  owns: the source files it covers, which pnpm oracle-gaps mutates
 *  its own check
 *  a calibration
 *
 * A calibration takes the constructed history, deliberately corrupts one run's observation, and confirms that the check fails with the right law.
 *
 * Examples are
 *   a cached game requested again,
 *   a failed game written to disk,
 *   the failures file kept after the last failure cleared,
 *   a failed game counted as fetched,
 *   a request when nothing is recorded,
 *   and a pause after a failed game.
 *
 * This shows each check can actually detect the bug it is meant to catch.
 *
  ┌────────────────────────┬─────┬──────────────────────────────────────┐
  │        Property        │ Law │     Calibration (deliberate bug)     │
  ├────────────────────────┼─────┼──────────────────────────────────────┤
  │ scrape-resume-skip     │ B1  │ cached game requested again          │
  ├────────────────────────┼─────┼──────────────────────────────────────┤
  │ scrape-resume-cache    │ B2  │ failed game written to disk          │
  ├────────────────────────┼─────┼──────────────────────────────────────┤
  │ scrape-resume-record   │ B3  │ file kept after last failure cleared │
  ├────────────────────────┼─────┼──────────────────────────────────────┤
  │ scrape-resume-result   │ B4  │ failed game counted as fetched       │
  ├────────────────────────┼─────┼──────────────────────────────────────┤
  │ scrape-resume-retry    │ B5  │ request with nothing recorded        │
  ├────────────────────────┼─────┼──────────────────────────────────────┤
  │ scrape-resume-throttle │ B6  │ pause after a failed game            │
  └────────────────────────┴─────┴──────────────────────────────────────┘
 */
oracleProperty({
  id: 'scrape-resume-skip',
  law: {
    statement:
      "For every run, a listed game whose file exists in the run's format gets no request, and every other listed game is requested.",
    authority:
      'packages/scraper/README.md, Storage: "A game whose file exists is skipped with no request ... The skip check is per format".',
    limits: 'scrapeSeasons is not driven; requests compare as a set.',
  },
  owns: [
    'src/run.mts#runGames',
    'src/storage.mts#mergeFailures',
    'src/storage.mts#readFailures',
    'src/sources/pbp.mts#pbpSource',
    'src/sources/shifts.mts#shiftsSource',
  ],
  histories,
  model,
  reached,
  driver,
  check: checkFields(LAW.skip, (run) => run.requested),
  calibrations: [
    {
      name: 'a cached game requested again',
      law: LAW.skip,
      history: CYCLE,
      corrupt: (trace) =>
        corruptRun(trace, 1, (run) => ({
          requested: [...(run.requested ?? []), GAME_A],
        })),
    },
  ],
});

oracleProperty({
  id: 'scrape-resume-cache',
  law: {
    statement:
      'After every run, the per-game files are exactly the games fetched and validated in that format at least once; a game that keeps failing is never written.',
    authority:
      'packages/scraper/README.md, Storage: "there are never partial files"; src/sources/pbp.mts and shifts.mts validate: a game that is not final, or an empty shift list, is not cached.',
    limits:
      'A process killed mid-write, and two processes sharing an outDir, are not modelled.',
  },
  owns: [
    'src/run.mts#runGames',
    'src/storage.mts#mergeFailures',
    'src/storage.mts#readFailures',
    'src/sources/pbp.mts#pbpSource',
    'src/sources/shifts.mts#shiftsSource',
  ],
  histories,
  model,
  reached,
  driver,
  check: checkFields(LAW.cache, (run) => run.files),
  calibrations: [
    {
      name: 'a failed game written to disk',
      law: LAW.cache,
      history: CYCLE,
      corrupt: (trace) =>
        corruptRun(trace, 0, (run) => ({
          files: [...(run.files ?? []), `20152016/${GAME_B}.json`].sort(),
        })),
    },
  ],
});

oracleProperty({
  id: 'scrape-resume-record',
  law: {
    statement:
      'After every run, the failures file lists each game whose latest outcome failed, once, sorted by id, each entry with a non-empty error; it is deleted when empty, and failuresPath is set exactly when it exists.',
    authority:
      'packages/scraper/README.md, Storage: failure files list [{ gameId, error }], sorted by id; entries for other games are kept; the file is deleted when it is empty. ScrapeResult.failuresPath JSDoc.',
    limits:
      'The exact error wording is not checked (decision by Andrew Angelle, GitHub andrewangelle, 2026-12-05: an entry owes a non-empty error).',
  },
  owns: [
    'src/run.mts#runGames',
    'src/storage.mts#mergeFailures',
    'src/storage.mts#readFailures',
    'src/sources/pbp.mts#pbpSource',
    'src/sources/shifts.mts#shiftsSource',
  ],
  histories,
  model,
  reached,
  driver,
  check: checkFields(LAW.record, (run) => ({
    failuresFile: run.failuresFile,
    errorsGiven: run.errorsGiven,
    failuresPath: run.failuresPath,
  })),
  calibrations: [
    {
      name: 'the failures file kept after the last failure cleared',
      law: LAW.record,
      history: CYCLE,
      corrupt: (trace) =>
        corruptRun(trace, 2, () => ({
          failuresFile: [GAME_B],
          failuresPath: true,
        })),
    },
  ],
});

oracleProperty({
  id: 'scrape-resume-result',
  law: {
    statement:
      "For every run, result.failures is this run's failures, and each season's total is its distinct ids, split into fetched, skipped and failed.",
    authority:
      "packages/scraper/README.md, Methods and Result: ids are deduped and grouped by season; failures are this run's failures.",
    limits:
      'result.failures compares as a set; durationMs and the error messages are not checked.',
  },
  owns: [
    'src/run.mts#runGames',
    'src/storage.mts#mergeFailures',
    'src/storage.mts#readFailures',
    'src/sources/pbp.mts#pbpSource',
    'src/sources/shifts.mts#shiftsSource',
  ],
  histories,
  model,
  reached,
  driver,
  check: checkFields(LAW.result, (run) => ({
    failures: run.failures,
    seasons: run.seasons,
  })),
  calibrations: [
    {
      name: 'a failed game counted as fetched',
      law: LAW.result,
      history: CYCLE,
      corrupt: (trace) =>
        corruptRun(trace, 0, (run) => ({
          seasons: (run.seasons ?? []).map((season) =>
            season.failed > 0
              ? {
                  ...season,
                  fetched: season.fetched + 1,
                  failed: season.failed - 1,
                }
              : season,
          ),
        })),
    },
  ],
});

oracleProperty({
  id: 'scrape-resume-retry',
  law: {
    statement:
      "For every failures file, retryFailures() processes exactly its games, in the client's current format, and makes no request when none are recorded.",
    authority:
      'packages/scraper/README.md, Methods: retryFailures() scrapes "The ids recorded in this source\'s failures file, written in the client\'s current format".',
    limits: 'A failures file edited by hand is not generated.',
  },
  owns: [
    'src/run.mts#runGames',
    'src/storage.mts#mergeFailures',
    'src/storage.mts#readFailures',
    'src/sources/pbp.mts#pbpSource',
    'src/sources/shifts.mts#shiftsSource',
  ],
  histories,
  model,
  reached,
  driver,
  check: checkFields(
    LAW.retry,
    (run) => ({
      requested: run.requested,
      totals: (run.seasons ?? []).reduce(
        (sum, season) => sum + season.total,
        0,
      ),
    }),
    (owed) => owed.retried !== null,
  ),
  calibrations: [
    {
      name: 'a request with nothing recorded',
      law: LAW.retry,
      history: CYCLE,
      corrupt: (trace) => corruptRun(trace, 3, () => ({ requested: [GAME_A] })),
    },
  ],
});

oracleProperty({
  id: 'scrape-resume-throttle',
  law: {
    statement:
      'In every run, each fetched game is followed by one requestDelayMs pause, and a skipped or failed game by none.',
    authority:
      'packages/scraper/src/config.mts, ScraperOptions.requestDelayMs: "Pause after each fetched game, per worker"; decision by Andrew Angelle (GitHub andrewangelle), 2026-12-05: the throttle is held by an oracle.',
    limits:
      'Pauses are counted per run, not placed in time; the retry backoff delays are not checked.',
  },
  owns: [
    'src/run.mts#runGames',
    'src/storage.mts#mergeFailures',
    'src/storage.mts#readFailures',
    'src/sources/pbp.mts#pbpSource',
    'src/sources/shifts.mts#shiftsSource',
  ],
  histories,
  model,
  reached,
  driver,
  check: checkFields(LAW.throttle, (run) => run.pauses),
  calibrations: [
    {
      name: 'a pause after a failed game',
      law: LAW.throttle,
      history: CYCLE,
      corrupt: (trace) =>
        corruptRun(trace, 0, (run) => ({ pauses: (run.pauses ?? 0) + 1 })),
    },
  ],
});
