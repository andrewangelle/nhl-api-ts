/*
This oracle owns the scraper's console contract: the lines a run prints, on
which stream, how often, and what they say, piped or on a TTY, plus the
public `formatDuration`. It drives `scrapeGames` with a capturing logger and
a clock that moves only with requests, and owns `createReporter`,
`formatDuration` and the reporting in `src/run.mts`.

```ts
// piped, 2015-16 with 205 games (game 3 a 404), then 2016-17 with 3:
// stderr → [1/2] 20152016  game 2015020003 failed: …
// stdout → [1/2] 20152016  100/205 (48%)  1.0 games/s  ETA 1m 46s  failures: 1   (also at 200, and 205/205)
// stdout → [1/2] 20152016  done: 205 games (204 fetched, 0 already cached, 1 failed) in 3m 25s
// stdout → finished 2 season(s) in 3m 28s
// stderr → 1 games failed, see <outDir>/pbp-failures.json. Re-run to retry them.
formatDuration(3660) // → '1h 1m'
```

Why does a resumed season show `0.0 games/s` for its first hundreds? Cached
games are skipped with no request, so the rate is measured from the first
fetched game, not from the start of the season; until then there is no rate
and no ETA.

Three parts make the output. The cadence decides when a progress line is
due: piped, at every hundredth game and at a season's last; on a TTY, at
every game, as one status line redrawn in place. The counters carry what
the lines report: processed, fetched, skipped and failed per season, the
first fetched game's start, and the run's failures. The streams split the
lines: progress and summaries on stdout, failures on stderr, and on a TTY a
clear of the status line before every line.

The laws, from packages/scraper/README.md, Output. D1, streams: for every
run, progress, `done:` and `finished` lines go to stdout, and game failures
and the `games failed` line to stderr ("Progress goes to stdout and warnings
to stderr"). D2, piped cadence: when not a TTY, a progress line prints
exactly when a season's processed count is a multiple of 100 or reaches the
season's total, and nothing is written in place ("when piped, a progress
line prints every 100 games and at the end of each season"). D3, content:
the lines carry the README's format: `[i/n] <season>` labels; processed,
total, the floored percentage and the failures so far; the rate, fetched
games per second since the first fetched game, to one decimal, and the ETA,
the remaining games at that rate, `--` before the first fetched game; the
`done:` counts and the season's duration; `finished <n> season(s)` and the
run's duration; and `<n> games failed, see <path>` exactly when the run had
failures. D4, the TTY: on a TTY, every progress state redraws one status
line with `\r\x1b[K`, and every stdout or stderr line is preceded by a clear
("On a TTY one status line is redrawn in place"). D5: for every finite
number of seconds of at least 0, rounded to a whole `n`, `formatDuration`
gives `ns` below 60, `Mm Ss` below 3600, and `Hh Mm` from there
(its JSDoc: "Formats seconds as `59s`, `1m 0s` or `1h 1m`").

The model writes the whole transcript a run owes, line by line, from the
plan: each season's games, their outcomes, the clock's step per request,
and whether the logger is a TTY. The driver caches the games planned as
cached in a silent first run, then scrapes everything once with a logger
that records each write, stdout line and stderr line, and replaces the
temporary `outDir` with `<outDir>`. Each law's check compares its own
projection of the transcript: the streams of the kinds of line (D1), the
progress lines' counts and the absence of writes (D2), the text of every
line and status (D3), and the order of clears, status lines and lines on a
TTY (D4).

Limits: one worker, so lines follow game order. A game failure's message
after `failed: ` is not checked, and no retry happens, so retry warnings
are not generated. The rate and the ETA are checked only in seasons where no
failed request comes before the first fetched game: whether a failed request
starts the rate's clock is not decided. `durationMs` is not checked
(decision by Andrew Angelle, GitHub andrewangelle, 2026-12-05: a limit).
`scrapeSeasons`' listing lines are not driven.
*/
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatDuration, type ScraperLogger } from '@nhl-api-ts/scraper';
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
import { nhlApi, playByPlay } from '../api.mts';

// ---------------------------------------------------------------- histories

/** How one game goes in the run: cached before it, fetched, a 404, or not final. */
type Outcome = 'cached' | 'fetched' | 'notFound' | 'notFinal';

interface Season {
  /** The season's start year; game i is year·10⁶ + 20001 + i. */
  year: 2015 | 2016 | 2017;
  games: Outcome[];
}

interface History {
  seasons: Season[];
  isTTY: boolean;
  /** Milliseconds the clock moves with each request. */
  stepMs: number;
}

const outcomeArb = fc.constantFrom<Outcome>(
  'fetched',
  'fetched',
  'fetched',
  'cached',
  'notFound',
  'notFinal',
);

const historyArb: fc.Arbitrary<History> = fc.record({
  seasons: fc.uniqueArray(
    fc.record({
      year: fc.constantFrom<Season['year']>(2015, 2016, 2017),
      games: fc.array(outcomeArb, { minLength: 1, maxLength: 120 }),
    }),
    { maxLength: 3, selector: (season) => season.year },
  ),
  isTTY: fc.boolean(),
  stepMs: fc.integer({ min: 1, max: 5000 }),
});

function gameIdOf(year: number, index: number) {
  return year * 1_000_000 + 20001 + index;
}

/** The seasons in the order the run takes them: by start year. */
function ordered(history: History) {
  return [...history.seasons].sort((first, second) => first.year - second.year);
}

// ------------------------------------------------------------------- model

type Stream = 'out' | 'err' | 'write';
type Kind =
  | 'progress'
  | 'gameFailed'
  | 'done'
  | 'finished'
  | 'failuresWritten'
  | 'clear';

interface Entry {
  stream: Stream;
  kind: Kind;
  text: string;
  /** Progress only: the processed count. */
  processed?: number;
  /** Progress only: false when the rate is not decided (see limits). */
  rateDecided?: boolean;
}

const CLEAR = '\r\x1b[K';
const FAILURES_PATH = '<outDir>/pbp-failures.json';

/** D5's format, by the whole number of seconds. */
function duration(seconds: number) {
  const whole = Math.round(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  if (whole < 60) {
    return `${whole}s`;
  }
  return whole < 3600 ? `${minutes}m ${whole % 60}s` : `${hours}h ${minutes}m`;
}

function model(history: History): Entry[] {
  const entries: Entry[] = [];
  const seasons = ordered(history);
  // The clock, in ms since the run started; it moves only with a request.
  let clock = 0;
  let runFailures = 0;

  function line(stream: 'out' | 'err', kind: Kind, text: string) {
    if (history.isTTY) {
      entries.push({ stream: 'write', kind: 'clear', text: CLEAR });
    }
    entries.push({ stream, kind, text });
  }

  for (const [index, season] of seasons.entries()) {
    const label = `[${index + 1}/${seasons.length}] ${season.year * 10000 + season.year + 1}`;
    const startedAt = clock;
    const total = season.games.length;
    let fetched = 0;
    let skipped = 0;
    let failed = 0;
    let firstFetchAt: number | undefined;
    let failedBeforeFetch = false;

    const progress = (processed: number) => {
      const elapsed =
        firstFetchAt === undefined ? 0 : (clock - firstFetchAt) / 1000;
      const rate = elapsed > 0 ? fetched / elapsed : 0;
      const eta = rate > 0 ? duration((total - processed) / rate) : '--';
      const percent = Math.floor((processed / total) * 100);
      const text = `${label}  ${processed}/${total} (${percent}%)  ${rate.toFixed(1)} games/s  ETA ${eta}  failures: ${failed}`;
      const entry = {
        kind: 'progress' as const,
        text,
        processed,
        rateDecided: !failedBeforeFetch,
      };
      if (history.isTTY) {
        entries.push({ ...entry, stream: 'write', text: `${CLEAR}${text}` });
      } else if (
        processed > 0 &&
        (processed % 100 === 0 || processed === total)
      ) {
        entries.push({ ...entry, stream: 'out' });
      }
    };

    progress(0);
    for (const [gameIndex, outcome] of season.games.entries()) {
      const requestStartedAt = clock;
      if (outcome === 'cached') {
        skipped += 1;
      } else {
        clock += history.stepMs;
        if (outcome === 'fetched') {
          fetched += 1;
          firstFetchAt ??= requestStartedAt;
        } else {
          failed += 1;
          runFailures += 1;
          failedBeforeFetch ||= firstFetchAt === undefined;
          line(
            'err',
            'gameFailed',
            `${label}  game ${gameIdOf(season.year, gameIndex)} failed: `,
          );
        }
      }
      progress(gameIndex + 1);
    }
    line(
      'out',
      'done',
      `${label}  done: ${total} games (${fetched} fetched, ${skipped} already cached, ${failed} failed) in ${duration((clock - startedAt) / 1000)}`,
    );
  }
  line(
    'out',
    'finished',
    `finished ${seasons.length} season(s) in ${duration(clock / 1000)}`,
  );
  if (runFailures > 0) {
    line(
      'err',
      'failuresWritten',
      `${runFailures} games failed, see ${FAILURES_PATH}. Re-run to retry them.`,
    );
  }
  return entries;
}

// ------------------------------------------------------------------ driver

const START = Date.parse('2026-11-29T12:00:00Z');

function fakeFetch(
  outcomeOf: (gameId: number) => Outcome,
  onRequest: () => void,
): typeof fetch {
  const responder = nhlApi({
    pbp: (gameId) => {
      onRequest();
      switch (outcomeOf(gameId)) {
        case 'notFound':
          return { status: 404 };
        case 'notFinal':
          return playByPlay(gameId, { gameState: 'LIVE' });
        default:
          return playByPlay(gameId);
      }
    },
  });
  return (async (url: string) => {
    const { status = 200, body = {} } = responder(String(url));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
}

const silent: ScraperLogger = {
  isTTY: false,
  write: () => {},
  log: () => {},
  warn: () => {},
};

async function driver(
  history: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const outDir = await mkdtemp(join(tmpdir(), 'progress-output-oracle-'));
  try {
    const outcomes = new Map<number, Outcome>();
    for (const season of history.seasons) {
      for (const [index, outcome] of season.games.entries()) {
        outcomes.set(gameIdOf(season.year, index), outcome);
      }
    }
    const ids = [...outcomes.keys()];
    const cached = ids.filter((gameId) => outcomes.get(gameId) === 'cached');
    if (cached.length > 0) {
      await createScraperWithDeps(
        { outDir, format: 'json', requestDelayMs: 0, logger: silent },
        {
          client: createNHLClient({
            fetch: fakeFetch(
              () => 'fetched',
              () => {},
            ),
          }),
          sleep: async () => {},
          now: () => START,
        },
      ).pbp.scrapeGames({ gameIds: cached });
    }

    let clock = START;
    const transcript: { stream: Stream; text: string }[] = [];
    const normalize = (text: string) => text.replaceAll(outDir, '<outDir>');
    const logger: ScraperLogger = {
      isTTY: history.isTTY,
      write: (text) =>
        transcript.push({ stream: 'write', text: normalize(text) }),
      log: (text) => transcript.push({ stream: 'out', text: normalize(text) }),
      warn: (text) => transcript.push({ stream: 'err', text: normalize(text) }),
    };
    const scraper = createScraperWithDeps(
      {
        outDir,
        format: 'json',
        concurrency: 1,
        requestDelayMs: 0,
        logger,
      },
      {
        client: createNHLClient({
          fetch: fakeFetch(
            (gameId) => outcomes.get(gameId) ?? 'fetched',
            () => {
              clock += history.stepMs;
            },
          ),
        }),
        sleep: async () => {},
        now: () => clock,
      },
    );
    await scraper.pbp.scrapeGames({ gameIds: ids });
    observe('transcript', transcript);
  } catch (error) {
    observe('transcript', {
      error: { name: (error as Error).name, message: String(error) },
    });
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

// ------------------------------------------------------------------- check

const LAW = {
  streams: 'D1 progress on stdout, failures on stderr',
  cadence: 'D2 piped progress every hundred games and at season end',
  content: 'D3 the lines say what the run did',
  tty: 'D4 one status line, cleared before every line',
  duration: 'D5 formatDuration',
} as const;

type Seen = { stream: Stream; text: string }[];

function transcriptOf(trace: ReadonlyArray<Observation>) {
  return trace.find((observation) => observation.checkpoint === 'transcript')
    ?.value as Seen | { error: unknown } | undefined;
}

/** The kind of a printed line, read from its text. */
function kindOf(text: string): Kind | undefined {
  if (text === CLEAR) {
    return 'clear';
  }
  if (/^\[\d+\/\d+\] \d{8} {2}game \d+ failed: /.test(text)) {
    return 'gameFailed';
  }
  if (/^\[\d+\/\d+\] \d{8} {2}done: /.test(text)) {
    return 'done';
  }
  if (/^finished \d+ season\(s\) in /.test(text)) {
    return 'finished';
  }
  if (/^\d+ games failed, see /.test(text)) {
    return 'failuresWritten';
  }
  if (/\d+\/\d+ \(\d+%\) {2}/.test(text)) {
    return 'progress';
  }
  return undefined;
}

// A game failure's message, and an undecided rate and ETA, are not compared.
const RATE = /\d+\.\d games\/s {2}ETA (?:--|\d+[smh](?: \d+[sm])?)/;
function comparable(
  entry: { kind?: Kind; text: string },
  rateDecided: boolean,
) {
  if (entry.kind === 'gameFailed') {
    return entry.text.replace(/failed: .*$/s, 'failed: ');
  }
  return rateDecided ? entry.text : entry.text.replace(RATE, '<rate>');
}

/** Runs a check on the transcript, or fails it when the driver threw. */
function withTranscript(
  law: string,
  judge: (seen: Seen, expected: Entry[], history: History) => Verdict,
) {
  return (
    history: History,
    trace: ReadonlyArray<Observation>,
    expected: Entry[],
  ): Verdict => {
    const seen = transcriptOf(trace);
    if (!Array.isArray(seen)) {
      return differs('transcript', law, seen, 'a transcript') ?? pass;
    }
    return judge(seen, expected, history);
  };
}

const streamsCheck = withTranscript(LAW.streams, (seen, expected) => {
  const streamOf = new Map<Kind, Stream>(
    expected
      .filter((entry) => entry.stream !== 'write')
      .map((entry) => [entry.kind, entry.stream]),
  );
  const wrong = seen
    .filter((entry) => entry.stream !== 'write')
    .map((entry) => ({ ...entry, kind: kindOf(entry.text) }))
    .filter(
      (entry) =>
        entry.kind !== undefined &&
        streamOf.has(entry.kind) &&
        streamOf.get(entry.kind) !== entry.stream,
    );
  return differs('transcript', LAW.streams, wrong, []) ?? pass;
});

const cadenceCheck = withTranscript(LAW.cadence, (seen, expected, history) => {
  if (history.isTTY) {
    return pass;
  }
  return (
    differs(
      'transcript',
      LAW.cadence,
      {
        writes: seen.filter((entry) => entry.stream === 'write').length,
        progress: seen
          .filter(
            (entry) =>
              entry.stream === 'out' && kindOf(entry.text) === 'progress',
          )
          .map((entry) => /(\d+)\/\d+ \(/.exec(entry.text)?.[1]),
      },
      {
        writes: 0,
        progress: expected
          .filter((entry) => entry.kind === 'progress')
          .map((entry) => String(entry.processed)),
      },
    ) ?? pass
  );
});

const contentCheck = withTranscript(LAW.content, (seen, expected) => {
  const owed = expected.filter((entry) => entry.kind !== 'clear');
  const printed = seen.filter((entry) => kindOf(entry.text) !== 'clear');
  return (
    differs(
      'transcript',
      LAW.content,
      printed.map((entry, index) =>
        comparable(
          { kind: kindOf(entry.text), text: entry.text },
          owed[index]?.rateDecided ?? true,
        ),
      ),
      owed.map((entry) => comparable(entry, entry.rateDecided ?? true)),
    ) ?? pass
  );
});

const ttyCheck = withTranscript(LAW.tty, (seen, expected, history) => {
  if (!history.isTTY) {
    return pass;
  }
  const shape = (entry: { stream: Stream; text: string }) =>
    entry.stream !== 'write'
      ? entry.stream
      : entry.text === CLEAR
        ? 'clear'
        : entry.text.startsWith(CLEAR)
          ? 'status'
          : 'other write';
  return (
    differs('transcript', LAW.tty, seen.map(shape), expected.map(shape)) ?? pass
  );
});

// ------------------------------------------------------------------- reach

const STATE = {
  hundred: 'a piped progress line at a hundred',
  seasonEnd: 'a piped season that ends between hundreds',
  tty: 'a TTY run with a failure',
  resume: 'cached games before the first fetch',
  failuresWritten: 'a run with failures',
  noSeasons: 'a run with no games',
  seasons: 'several seasons',
} as const;

const MEASURED = {
  undecidedRate: 'a failed request before the first fetched game',
} as const;

function reached(history: History, _trace: unknown, expected: Entry[]) {
  const states = new Set<string>();
  const piped = expected.filter(
    (entry) => entry.kind === 'progress' && entry.stream === 'out',
  );
  if (piped.some((entry) => (entry.processed ?? 0) % 100 === 0)) {
    states.add(STATE.hundred);
  }
  if (piped.some((entry) => (entry.processed ?? 0) % 100 !== 0)) {
    states.add(STATE.seasonEnd);
  }
  const failures = expected.some((entry) => entry.kind === 'failuresWritten');
  if (history.isTTY && failures) {
    states.add(STATE.tty);
  }
  if (failures) {
    states.add(STATE.failuresWritten);
  }
  if (
    history.seasons.some((season) => {
      const first = season.games.findIndex((outcome) => outcome !== 'cached');
      return first > 0 && season.games[first] === 'fetched';
    })
  ) {
    states.add(STATE.resume);
  }
  if (history.seasons.length === 0) {
    states.add(STATE.noSeasons);
  }
  if (history.seasons.length > 1) {
    states.add(STATE.seasons);
  }
  if (expected.some((entry) => entry.rateDecided === false)) {
    states.add(MEASURED.undecidedRate);
  }
  return [...states];
}

function games(count: number, overrides: Record<number, Outcome> = {}) {
  return Array.from(
    { length: count },
    (_, index): Outcome => overrides[index] ?? 'fetched',
  );
}

const constructed = [
  {
    name: 'piped, 105 games, then a short season',
    enters: [
      STATE.hundred,
      STATE.seasonEnd,
      STATE.failuresWritten,
      STATE.seasons,
    ],
    build: (history: History): History => ({
      isTTY: false,
      stepMs: history.stepMs,
      seasons: [
        { year: 2015, games: games(105, { 2: 'notFound' }) },
        { year: 2016, games: games(3) },
      ],
    }),
  },
  {
    name: 'TTY, one game not final',
    enters: [STATE.tty, STATE.failuresWritten],
    build: (history: History): History => ({
      isTTY: true,
      stepMs: history.stepMs,
      seasons: [{ year: 2015, games: games(3, { 1: 'notFinal' }) }],
    }),
  },
  {
    name: 'a resume over cached games',
    enters: [STATE.resume],
    build: (history: History): History => ({
      isTTY: history.isTTY,
      stepMs: history.stepMs,
      seasons: [
        {
          year: 2017,
          games: ['cached', 'cached', 'cached', 'fetched', 'fetched'],
        },
      ],
    }),
  },
  {
    name: 'no games',
    enters: [STATE.noSeasons],
    build: (history: History): History => ({ ...history, seasons: [] }),
  },
];

const histories = {
  arbitrary: historyArb,
  runs: 25,
  fixedSeeds: [20261205],
  states: Object.values(STATE),
  measured: Object.values(MEASURED),
  constructed,
  bases: 1,
};

/** Edits the transcript of a trace. */
function editTranscript(
  trace: ReadonlyArray<Observation>,
  edit: (seen: Seen) => Seen,
): Observation[] {
  return trace.map((observation) =>
    observation.checkpoint === 'transcript' && Array.isArray(observation.value)
      ? { ...observation, value: edit(observation.value as Seen) }
      : observation,
  );
}

const PIPED = { constructed: 'piped, 105 games, then a short season' };
const TTY = { constructed: 'TTY, one game not final' };

// -------------------------------------------------------------- properties

oracleProperty({
  id: 'progress-output-streams',
  law: {
    statement:
      'For every run, progress, done: and finished lines go to stdout, and game failures and the games failed line to stderr.',
    authority:
      'packages/scraper/README.md, Output: "Progress goes to stdout and warnings to stderr".',
    limits: 'Retry warnings are not generated; one worker.',
  },
  owns: [
    'src/logger.mts#createReporter',
    'src/logger.mts#formatDuration',
    'src/run.mts#runGames',
  ],
  histories,
  model,
  reached,
  driver,
  check: streamsCheck,
  calibrations: [
    {
      name: 'the summary on stderr',
      law: LAW.streams,
      history: PIPED,
      corrupt: (trace) =>
        editTranscript(trace, (seen) =>
          seen.map((entry) =>
            kindOf(entry.text) === 'failuresWritten'
              ? { ...entry, stream: 'out' }
              : entry,
          ),
        ),
    },
  ],
});

oracleProperty({
  id: 'progress-output-cadence',
  law: {
    statement:
      "When not a TTY, a progress line prints exactly when a season's processed count is a multiple of 100 or reaches the season's total, and nothing is written in place.",
    authority:
      'packages/scraper/README.md, Output: "when piped, a progress line prints every 100 games and at the end of each season"; test/logger.test.mts, "never raw writes".',
    limits: 'One worker.',
  },
  owns: [
    'src/logger.mts#createReporter',
    'src/logger.mts#formatDuration',
    'src/run.mts#runGames',
  ],
  histories,
  model,
  reached,
  driver,
  check: cadenceCheck,
  calibrations: [
    {
      name: 'the season-end line missing',
      law: LAW.cadence,
      history: PIPED,
      corrupt: (trace) =>
        editTranscript(trace, (seen) =>
          seen.filter((entry) => !entry.text.includes('105/105')),
        ),
    },
  ],
});

oracleProperty({
  id: 'progress-output-content',
  law: {
    statement:
      "For every run, the lines carry the README's format: [i/n] <season> labels; processed/total, floored percent and failures; the rate since the first fetched game and its ETA; done: counts and the season's duration; finished <n> season(s) and the run's duration; and <n> games failed, see <path> exactly when the run had failures.",
    authority:
      'packages/scraper/README.md, Output (the example lines); src/run.mts: "the rate is measured from the first real fetch".',
    limits:
      'A game failure message is not compared. The rate and ETA are not compared in a season where a failed request comes before the first fetched game. durationMs is not checked (decision by Andrew Angelle, GitHub andrewangelle, 2026-12-05).',
  },
  owns: [
    'src/logger.mts#createReporter',
    'src/logger.mts#formatDuration',
    'src/run.mts#runGames',
  ],
  histories,
  model,
  reached,
  driver,
  check: contentCheck,
  calibrations: [
    {
      name: 'a cached game counted as fetched',
      law: LAW.content,
      history: PIPED,
      corrupt: (trace) =>
        editTranscript(trace, (seen) =>
          seen.map((entry) => ({
            ...entry,
            text: entry.text.replace(' 0 already cached', ' 1 already cached'),
          })),
        ),
    },
  ],
});

oracleProperty({
  id: 'progress-output-tty',
  law: {
    statement:
      'On a TTY, every progress state redraws one status line with \\r\\x1b[K, and every stdout or stderr line is preceded by a clear.',
    authority:
      'packages/scraper/README.md, Output: "On a TTY one status line is redrawn in place"; ScraperLogger.isTTY JSDoc.',
    limits:
      'One worker; the listing status line of scrapeSeasons is not driven.',
  },
  owns: [
    'src/logger.mts#createReporter',
    'src/logger.mts#formatDuration',
    'src/run.mts#runGames',
  ],
  histories,
  model,
  reached,
  driver,
  check: ttyCheck,
  calibrations: [
    {
      name: 'a line printed over the status line',
      law: LAW.tty,
      history: TTY,
      corrupt: (trace) =>
        editTranscript(trace, (seen) =>
          seen.filter(
            (entry, index) =>
              !(entry.text === CLEAR && index === seen.length - 2),
          ),
        ),
    },
  ],
});

// --------------------------------------------------------- formatDuration

const DURATION_STATE = {
  roundsUp: 'rounds up to the next unit',
  hours: 'an hour or more',
} as const;

oracleProperty({
  id: 'progress-output-format-duration',
  law: {
    statement:
      'For every finite number of seconds of at least 0, rounded to a whole n, formatDuration gives ns below 60, Mm Ss below 3600, and Hh Mm from 3600.',
    authority:
      'packages/scraper/src/logger.mts, formatDuration JSDoc: "Formats seconds as `59s`, `1m 0s` or `1h 1m`", and its example formatDuration(3660) // \'1h 1m\'; decision by Andrew Angelle (GitHub andrewangelle), 2026-12-05: the seconds are rounded.',
    limits: 'Negative and non-finite seconds are not generated.',
  },
  owns: ['src/logger.mts#formatDuration'],
  histories: {
    arbitrary: fc.oneof(
      fc.constantFrom(0, 0.5, 59.4, 59.5, 60, 3599.5, 3600, 3660),
      fc.double({ min: 0, max: 400_000, noNaN: true }),
      fc.integer({ min: 0, max: 400_000 }),
    ),
    runs: 200,
    fixedSeeds: [20261205],
    states: Object.values(DURATION_STATE),
    constructed: [
      {
        name: 'just under a minute',
        enters: [DURATION_STATE.roundsUp],
        build: () => 59.5,
      },
      {
        name: 'an hour and a minute',
        enters: [DURATION_STATE.hours],
        build: () => 3660,
      },
    ],
  },
  model: duration,
  reached: (seconds: number) => [
    ...(Math.round(seconds) % 60 === 0 && seconds % 60 !== 0
      ? [DURATION_STATE.roundsUp]
      : []),
    ...(Math.round(seconds) >= 3600 ? [DURATION_STATE.hours] : []),
  ],
  driver: (seconds: number, observe) => {
    observe('formatted', formatDuration(seconds));
  },
  check: (_seconds, trace, expected) =>
    differs(
      'formatted',
      LAW.duration,
      trace.find((observation) => observation.checkpoint === 'formatted')
        ?.value,
      expected,
    ) ?? pass,
  calibrations: [
    {
      name: 'seconds kept beside hours',
      law: LAW.duration,
      history: { constructed: 'an hour and a minute' },
      corrupt: (trace) =>
        trace.map((observation) => ({ ...observation, value: '1h 1m 0s' })),
    },
  ],
});
