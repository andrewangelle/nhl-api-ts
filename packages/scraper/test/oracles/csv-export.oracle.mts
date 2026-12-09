/*
This oracle owns the scraper's CSV promise: the file `scrapeGames` writes
with `format: 'csv'` parses back to the rows of the API payload, one column
per field, with nothing dropped. It checks the file on disk, and owns
`src/csv.mts` and the two sources' `toCsv`.

```ts
// shifts data [{ id: 1, extra: { a: 'a,b' }, tags: [], meta: {} }], scraped as csv, parsed back:
// header → id, gameId, …, hexValue, extra.a, meta, tags   (the README's columns, then the rest sorted)
// row    → 1, '', …, '', 'a,b', '{}', '[]'
// a play-by-play file → one row per play, in the payload's order, each starting with the game's columns
```

What does a cell hold when its column comes from another row? The header is
the union of every row's paths, so most rows lack some column, and the cell
is owed empty: a lookup that walks the prototype finds `constructor` or
`toString` in a row that lacks them.

Two parts make the file. The flattening turns each row into dot paths: a
nested field is one column per leaf, an array is its JSON, and an empty
object is `{}`. The table puts the source's README columns first, in order,
then every other path, sorted, and writes each cell as text, quoted the RFC
4180 way, one LF per record.

The laws, from packages/scraper/README.md, Formats. 

C1, it parses back: for
every list of shift rows, parsing the file (RFC 4180 quoting, LF records)
gives the header, the README's shift columns then every other path sorted
(but a top-level `__proto__`, which is not written),
and for each row each path's value as text: a missing, `null` or
`undefined` value is empty and an array is its JSON ("RFC 4180 with a header
row. Nested fields become dot-path columns, arrays become JSON strings. The
columns below are always written, in this order; any field the list doesn't
know is appended, sorted"). 

C2, nothing is dropped: for every row whose keys
contain no `.`, every leaf path but a top-level `__proto__` has a column
holding its value, and an empty object is written as `{}` ("so nothing is
dropped"; decisions by Andrew Angelle, GitHub andrewangelle, 2026-12-05: an
empty object is written as `{}`, and a top-level field named `__proto__` is
not written). 

C3, plays carry their game: for every play-by-play payload, the file
has one row per play, in the order the API sends them, and each row starts with the
game columns `gameId, season, gameType, gameDate, awayTeamId,
awayTeamAbbrev, homeTeamId, homeTeamAbbrev`, taken from the payload.

The model flattens the generated rows itself and builds the expected table.
The driver serves the rows through the repo's fake NHL API, scrapes one game
as csv into a temporary directory, and records the file's text. The check
parses that text with its own RFC 4180 reader. C1 compares the whole table,
leaving out the columns of empty objects, which C2 owns; C2 looks up each
leaf path; C3 compares the game columns and the row order (each play's
`eventId` is its index).

Limits: keys containing `.` can collide with a nested path, and are not
generated (decision by Andrew Angelle, GitHub andrewangelle, 2026-12-05:
documented as a limit). Play keys named like a game column are not
generated. The play-by-play `details.*` column list is not in the README,
so C1 and C2 run on shift rows only. Strings exclude lone surrogates, which
a UTF-8 file cannot hold. Numbers are finite, since JSON has no other kind.
*/
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createScraperWithDeps } from '@nhl-api-ts/scraper/testing';
import { createNHLClient } from '@nhl-api-ts/sdk';
import {
  differs,
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
  violation,
} from '@tanstack/oracles';
import fc from 'fast-check';
import { nhlApi, playByPlay, shifts } from '../api.mts';

/**
 * -------------- HISTORIES: The inputs --------------
 *
 * This section defines what one test case is, and fast-check generates random ones.
 *
 * A History holds:
 *   source: shifts or pbp.
 *   rows: for shifts, 1 to 3 shift rows with up to 4 fields each. For pbp, up to 4 plays with up to 3 fields each. A row is a list of [key, Value] pairs with unique keys.
 *
 * A Value is an atom, an array of atoms, or an object, nested up to three keys deep.
 *
 * The generators choose values that are likely to find bugs:
 *   atomArb: commas, quotes, an LF, a lone CR, a leading space, '', random binary strings, finite doubles, integers, booleans and null.
 *   KEYS: the README's shift columns, Object.prototype names (constructor, toString, __proto__), and keys that need quoting in a header ('a b', 'q"k', 'k,1', 'é'). No key holds a '.'.
 *   Objects: can be empty, so an empty object has to be written as {}.
 */
type Atom = string | number | boolean | null;
type Value =
  | { kind: 'atom'; value: Atom }
  | { kind: 'array'; items: Atom[] }
  | { kind: 'object'; entries: [string, Value][] };

interface History {
  source: 'shifts' | 'pbp';
  /** Shift rows, or plays (each play's eventId is added from its index). */
  rows: [string, Value][][];
}

const atomArb: fc.Arbitrary<Atom> = fc.oneof(
  fc.constantFrom(
    'x',
    'a,b',
    'say "hi"',
    'line\nbreak',
    'cr\ronly',
    ' lead',
    '',
  ),
  fc.string({ unit: 'binary', maxLength: 6 }),
  fc.double({ noNaN: true, noDefaultInfinity: true }),
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
);

// The README's shift columns, keys that shadow Object.prototype members, and
// keys that need quoting in a header. No key holds a '.'.
const KEYS = [
  'id',
  'period',
  'teamAbbrev',
  'eventDescription',
  'extra',
  'meta',
  'tags',
  'constructor',
  'toString',
  '__proto__',
  'a b',
  'q"k',
  'k,1',
  'é',
];

function entriesArb(value: fc.Arbitrary<Value>, maxLength: number) {
  return fc.uniqueArray(fc.tuple(fc.constantFrom(...KEYS), value), {
    maxLength,
    selector: ([key]) => key,
  });
}

const leafArb: fc.Arbitrary<Value> = fc.oneof(
  fc.record({ kind: fc.constant('atom'), value: atomArb }),
  fc.record({
    kind: fc.constant('array'),
    items: fc.array(atomArb, { maxLength: 2 }),
  }),
);
const innerArb: fc.Arbitrary<Value> = fc.oneof(
  leafArb,
  fc.record({ kind: fc.constant('object'), entries: entriesArb(leafArb, 2) }),
);
const valueArb: fc.Arbitrary<Value> = fc.oneof(
  { weight: 3, arbitrary: leafArb },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('object'),
      entries: entriesArb(innerArb, 3),
    }),
  },
);

const historyArb: fc.Arbitrary<History> = fc.oneof(
  fc.record({
    source: fc.constant('shifts'),
    rows: fc.array(entriesArb(valueArb, 4), { minLength: 1, maxLength: 3 }),
  }),
  fc.record({
    source: fc.constant('pbp'),
    rows: fc.array(entriesArb(valueArb, 3), { maxLength: 4 }),
  }),
);

/**
 * -------------- MODEL: what should happen --------------
 *
 * model(history) flattens the rows itself and builds the Expected table, without calling src/csv.mts.
 *
 * It is an independent restatement of the README's Formats section:
 *   SHIFT_COLUMNS, GAME_COLUMNS: the README's column lists written out by hand.
 *   leaves: every leaf of a row as its dot path, its text, and whether it is an empty object.
 *   textOf: null is '', an array is its JSON, an empty object is {}, and anything else is String(value).
 *   written: the leaves without a top-level __proto__, which is not written.
 *   header: for shifts, SHIFT_COLUMNS then every other path, sorted. For pbp, the sorted paths; C3 checks the game columns on its own.
 *   rows: each row's path → text.
 *   emptyObjectColumns, emptyCells: the columns and cells that come from empty objects. C2 owns them and C1 leaves them out.
 */

// packages/scraper/README.md, Shifts CSV.
const SHIFT_COLUMNS = [
  'id',
  'gameId',
  'teamId',
  'teamAbbrev',
  'teamName',
  'playerId',
  'firstName',
  'lastName',
  'period',
  'shiftNumber',
  'startTime',
  'endTime',
  'duration',
  'typeCode',
  'detailCode',
  'eventNumber',
  'eventDescription',
  'hexValue',
];

// packages/scraper/README.md, Play-by-play CSV: the game columns come first.
const GAME_COLUMNS = [
  'gameId',
  'season',
  'gameType',
  'gameDate',
  'awayTeamId',
  'awayTeamAbbrev',
  'homeTeamId',
  'homeTeamAbbrev',
];

const GAME_ID = 2015020001;

/** A leaf's cell: text as given, an array as its JSON, an empty object as {}. */
function textOf(value: Value): string {
  switch (value.kind) {
    case 'atom':
      return value.value === null ? '' : String(value.value);
    case 'array':
      return JSON.stringify(value.items);
    case 'object':
      return '{}';
  }
}

/**
 * The leaves the file owes: all but a top-level `__proto__` (decision by
 * Andrew Angelle, GitHub andrewangelle, 2026-12-05: not written).
 */
function written(entries: [string, Value][]) {
  return leaves(entries).filter(([path]) => path !== '__proto__');
}

/** Every leaf of a row as [path, text, isEmptyObject]. */
function leaves(
  entries: [string, Value][],
  prefix = '',
): [string, string, boolean][] {
  return entries.flatMap(([key, value]): [string, string, boolean][] => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value.kind === 'object' && value.entries.length > 0) {
      return leaves(value.entries, path);
    }
    return [[path, textOf(value), value.kind === 'object']];
  });
}

interface Expected {
  header: string[];
  rows: Record<string, string>[];
  /** Columns that exist only for empty objects (C2's, left out of C1). */
  emptyObjectColumns: string[];
  /** Per row, the paths whose value is an empty object (C2's cells). */
  emptyCells: string[][];
}

function model(history: History): Expected {
  const rows = history.rows.map((row) => written(row));
  const fixed = history.source === 'shifts' ? SHIFT_COLUMNS : [];
  const extra = [...new Set(rows.flat().map(([path]) => path))].filter(
    (path) => !fixed.includes(path),
  );
  const emptyObjectColumns = extra.filter((path) =>
    rows.flat().every(([leafPath, , empty]) => leafPath !== path || empty),
  );
  return {
    header: [...fixed, ...extra.sort()],
    rows: rows.map((row) =>
      Object.fromEntries(row.map(([path, text]) => [path, text])),
    ),
    emptyObjectColumns,
    emptyCells: rows.map((row) =>
      row.filter(([, , empty]) => empty).map(([path]) => path),
    ),
  };
}

/**
 * -------------- DRIVER: what actually happens --------------
 *
 * driver serves the rows through the repo's fake NHL API and scrapes one game (GAME_ID) as csv into a temporary outDir, deleted at the end:
 *
 * 1. toObject and toData turn each row back into plain data. Object.fromEntries keeps a __proto__ key as an own field, as JSON.parse does.
 * 2. For shifts, the rows are the shift chart's data. For pbp, they are the plays of the fixture game (PLAY_GAME), each with eventId set to its index.
 * 3. The scraper runs with no logger, requestDelayMs 0 and a sleep that returns at once.
 * 4. csv: observe('csv', value) with the run's failure messages and the text of the one .csv file under pbp/ or shifts/ (null when there is none).
 *
 * If anything throws, the error is recorded as an error observation instead of crashing the test.
 */

function toData(value: Value): unknown {
  switch (value.kind) {
    case 'atom':
      return value.value;
    case 'array':
      return value.items;
    case 'object':
      return toObject(value.entries);
  }
}

/** Object.fromEntries keeps a `__proto__` key as an own field, as JSON.parse does. */
function toObject(entries: [string, Value][]): Record<string, unknown> {
  return Object.fromEntries(
    entries.map(([key, value]) => [key, toData(value)]),
  );
}

const PLAY_GAME = playByPlay(GAME_ID);

async function driver(
  history: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  const outDir = await mkdtemp(join(tmpdir(), 'csv-export-oracle-'));
  try {
    const rows = history.rows.map(toObject);
    const responder = nhlApi({
      pbp: (gameId) =>
        playByPlay(gameId, {
          plays: rows.map((play, index) => ({
            ...play,
            eventId: index,
          })) as unknown as typeof PLAY_GAME.plays,
        }),
      shiftChart: (gameId) =>
        shifts(gameId, {
          data: rows as unknown as ReturnType<typeof shifts>['data'],
        }),
    });
    const client = createNHLClient({
      fetch: (async (url: string) => {
        const { status = 200, body = {} } = responder(String(url));
        return new Response(JSON.stringify(body), { status });
      }) as typeof fetch,
    });
    const scraper = createScraperWithDeps(
      { outDir, format: 'csv', requestDelayMs: 0, logger: false },
      { client, sleep: async () => {}, now: () => 0 },
    );
    const source =
      history.source === 'shifts' ? scraper.shiftChartData : scraper.pbp;
    const result = await source.scrapeGames({ gameIds: [GAME_ID] });
    const dir = join(outDir, history.source === 'shifts' ? 'shifts' : 'pbp');
    const files = await readdir(dir, { recursive: true }).catch(() => []);
    const file = files.find((name) => String(name).endsWith('.csv'));
    observe('csv', {
      failures: result.failures.map((failure) => failure.error),
      text: file ? await readFile(join(dir, String(file)), 'utf8') : null,
    });
  } catch (error) {
    observe('csv', {
      error: { name: (error as Error).name, message: String(error) },
    });
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

/**
 * -------------- CHECK: comparing the two --------------
 *
 * This section holds the comparison functions. Each one reports only mismatches for its own law:
 *   parseCsv: its own RFC 4180 reader with LF records. It rejects a bare quote, a CR outside quotes and a missing final LF. It deliberately does not reuse src/csv.mts, so a bug there can't hide itself.
 *   table, asRows: parse the observed text into a header and row objects, with each record's width.
 *   own: a row's own field only, so a missing constructor or toString column reads as missing, not inherited.
 *   parseCheck (C1): the header, every record's width and every cell match the model, with empty-object columns and cells left out on both sides.
 *   droppedCheck (C2): every written leaf of every row has a cell holding its text, an empty object as {}.
 *   gameCheck (C3): the first columns are GAME_COLUMNS, every row's game cells are the fixture game's, and the eventIds run 0, 1, 2, … so the plays keep their order.
 *   Each check fails first if the file doesn't parse.
 *
 */

const LAW = {
  parse: 'C1 it parses back',
  dropped: 'C2 nothing is dropped',
  game: 'C3 plays carry their game',
} as const;

/** RFC 4180 records, LF-separated (README decision: LF line endings). */
function parseCsv(text: string): string[][] | undefined {
  const records: string[][] = [];
  let record: string[] = [];
  let field = '';
  let quoted = false;
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    if (quoted) {
      if (char === '"' && text[index + 1] === '"') {
        field += '"';
        index += 2;
      } else if (char === '"') {
        quoted = false;
        index += 1;
        if (![',', '\n', undefined].includes(text[index])) {
          return undefined;
        }
      } else {
        field += char;
        index += 1;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
      index += 1;
    } else if (char === ',') {
      record.push(field);
      field = '';
      index += 1;
    } else if (char === '\n') {
      record.push(field);
      records.push(record);
      record = [];
      field = '';
      index += 1;
    } else if (char === '"' || char === '\r') {
      // A bare quote, or a CR outside quotes, is not RFC 4180 field data.
      return undefined;
    } else {
      field += char;
      index += 1;
    }
  }
  // Every record, the last included, ends in LF.
  return quoted || field !== '' || record.length > 0 ? undefined : records;
}

interface CsvObservation {
  text?: string | null;
  failures?: string[];
  error?: unknown;
}

function table(trace: ReadonlyArray<Observation>) {
  const seen = trace.find((observation) => observation.checkpoint === 'csv')
    ?.value as CsvObservation | undefined;
  const records =
    typeof seen?.text === 'string' ? parseCsv(seen.text) : undefined;
  return { seen, records };
}

/** The table as header plus row objects; undefined when it didn't parse. */
/** A row's own field: never one inherited from Object.prototype. */
function own(row: Record<string, string> | undefined, key: string) {
  return row && Object.hasOwn(row, key) ? row[key] : undefined;
}

function asRows(records: string[][]) {
  const [header = [], ...body] = records;
  return {
    header,
    rows: body.map((cells) =>
      Object.fromEntries(header.map((column, index) => [column, cells[index]])),
    ),
    widths: body.map((cells) => cells.length),
  };
}

function parseCheck(
  _history: History,
  trace: ReadonlyArray<Observation>,
  expected: Expected,
): Verdict {
  const { seen, records } = table(trace);
  if (!records) {
    return violation(
      'csv',
      'the file is not RFC 4180 with LF records',
      LAW.parse,
      {
        actual: seen,
        expected: 'a parseable CSV file',
      },
    );
  }

  const parsed = asRows(records);

  function keep(column: string) {
    return !expected.emptyObjectColumns.includes(column);
  }

  const header = expected.header.filter(keep);

  // An empty object's cell is C2's; C1 leaves it out on both sides.
  function cell(index: number, column: string, text: string | undefined) {
    return expected.emptyCells[index]?.includes(column) ? null : text;
  }

  return (
    differs(
      'csv',
      LAW.parse,
      {
        header: parsed.header.filter(keep),
        widths: parsed.widths,
        rows: parsed.rows.map((row, index) =>
          header.map((column) => cell(index, column, own(row, column))),
        ),
      },
      {
        header,
        // Every record has one field per header column (RFC 4180, 2.4).
        widths: parsed.widths.map(() => parsed.header.length),
        rows: expected.rows.map((row, index) =>
          header.map((column) => cell(index, column, own(row, column) ?? '')),
        ),
      },
    ) ?? pass
  );
}

function droppedCheck(
  history: History,
  trace: ReadonlyArray<Observation>,
): Verdict {
  const { seen, records } = table(trace);
  if (!records) {
    return violation('csv', 'the file did not parse', LAW.dropped, {
      actual: seen,
      expected: 'a parseable CSV file',
    });
  }
  const parsed = asRows(records);

  for (const [index, row] of history.rows.entries()) {
    for (const [path, text] of written(row)) {
      const verdict = differs(
        'csv',
        LAW.dropped,
        { row: index, path, cell: own(parsed.rows[index], path) ?? null },
        { row: index, path, cell: text },
      );
      if (verdict) {
        return verdict;
      }
    }
  }

  return pass;
}

function gameCheck(
  history: History,
  trace: ReadonlyArray<Observation>,
): Verdict {
  const { seen, records } = table(trace);
  if (!records) {
    return violation('csv', 'the file did not parse', LAW.game, {
      actual: seen,
      expected: 'a parseable CSV file',
    });
  }
  const parsed = asRows(records);
  const game = [
    PLAY_GAME.id,
    PLAY_GAME.season,
    PLAY_GAME.gameType,
    PLAY_GAME.gameDate,
    PLAY_GAME.awayTeam.id,
    PLAY_GAME.awayTeam.abbrev,
    PLAY_GAME.homeTeam.id,
    PLAY_GAME.homeTeam.abbrev,
  ].map(String);
  return (
    differs(
      'csv',
      LAW.game,
      {
        firstColumns: parsed.header.slice(0, GAME_COLUMNS.length),
        rows: parsed.rows.map((row) => ({
          game: GAME_COLUMNS.map((column) => own(row, column)),
          eventId: own(row, 'eventId'),
        })),
      },
      {
        firstColumns: GAME_COLUMNS,
        rows: history.rows.map((_play, index) => ({
          game,
          eventId: String(index),
        })),
      },
    ) ?? pass
  );
}

/**
 * -------------- REACH: makes sure the hard cases get tested  --------------
 *
 * Random generation can miss rare cases, so this section tracks them and forces them when needed:
 *   STATE: seven cases the run must hit, such as
 *      a value that needs quoting,
 *      an empty object,
 *      an empty array,
 *      a column named like an Object.prototype member, missing from a row,
 *      a __proto__ key,
 *      a column the README does not list,
 *      and several plays.
 *   reached(history): lists the states a given history hits, so the framework can report coverage.
 *   constructed: five hand-built histories: quoted values and an unknown column, an empty object and an empty array, toString in one row only, a __proto__ field, and two plays. They ignore the base.
 *   histories: the config passed to each property: the generator, 50 runs, the fixed seed 20261205, the required states, the constructed cases and 1 base.
 *   atom: a helper for building the constructed histories.
 *   editText: a helper the calibrations use to edit the observed file text.
 */

const STATE = {
  quoted: 'a value that needs quoting',
  emptyObject: 'an empty object',
  emptyArray: 'an empty array',
  inheritedName:
    'a column named like an Object.prototype member, missing from a row',
  protoKey: 'a __proto__ key',
  extra: 'a column the README does not list',
  plays: 'several plays',
} as const;

function reached(history: History, _trace: unknown, expected: Expected) {
  const states = new Set<string>();
  const rows = history.rows.map((row) => leaves(row));
  if (rows.flat().some(([, text]) => /[",\r\n]/.test(text))) {
    states.add(STATE.quoted);
  }
  if (rows.flat().some(([, , empty]) => empty)) {
    states.add(STATE.emptyObject);
  }
  if (rows.flat().some(([, text]) => text === '[]')) {
    states.add(STATE.emptyArray);
  }
  if (
    ['constructor', 'toString'].some(
      (name) =>
        expected.header.includes(name) &&
        rows.some((row) => !row.some(([path]) => path === name)),
    )
  ) {
    states.add(STATE.inheritedName);
  }
  if (rows.flat().some(([path]) => path === '__proto__')) {
    states.add(STATE.protoKey);
  }
  if (
    history.source === 'shifts' &&
    expected.header.some((column) => !SHIFT_COLUMNS.includes(column))
  ) {
    states.add(STATE.extra);
  }
  if (history.source === 'pbp' && history.rows.length > 1) {
    states.add(STATE.plays);
  }
  return [...states];
}

function atom(value: Atom): Value {
  return { kind: 'atom', value };
}

const constructed = [
  {
    name: 'quoted values and an unknown column',
    enters: [STATE.quoted, STATE.extra],
    build: (): History => ({
      source: 'shifts',
      rows: [
        [
          ['id', atom(1)],
          ['eventDescription', atom('say "hi"')],
          ['period', atom('line\nbreak')],
          ['extra', { kind: 'object', entries: [['a b', atom('a,b')]] }],
        ],
      ],
    }),
  },
  {
    name: 'empty object and empty array',
    enters: [STATE.emptyObject, STATE.emptyArray],
    build: (): History => ({
      source: 'shifts',
      rows: [
        [
          ['id', atom(1)],
          ['meta', { kind: 'object', entries: [] }],
          ['tags', { kind: 'array', items: [] }],
        ],
      ],
    }),
  },
  {
    name: 'toString in one row only',
    enters: [STATE.inheritedName],
    build: (): History => ({
      source: 'shifts',
      rows: [[['toString', atom('t')]], [['id', atom(2)]]],
    }),
  },
  {
    name: 'a __proto__ field',
    enters: [STATE.protoKey],
    build: (): History => ({
      source: 'shifts',
      rows: [
        [
          ['__proto__', atom('p')],
          ['id', atom(3)],
        ],
      ],
    }),
  },
  {
    name: 'two plays',
    enters: [STATE.plays],
    build: (): History => ({
      source: 'pbp',
      rows: [[['meta', atom('first')]], [['meta', atom('second')]]],
    }),
  },
];

const histories = {
  arbitrary: historyArb,
  runs: 50,
  fixedSeeds: [20261205],
  states: Object.values(STATE),
  measured: [],
  constructed,
  bases: 1,
};

/** Replaces the file's text in the trace. */
function editText(
  trace: ReadonlyArray<Observation>,
  edit: (text: string) => string,
): Observation[] {
  return trace.map((observation) => {
    const value = observation.value as CsvObservation;
    return observation.checkpoint === 'csv' && typeof value.text === 'string'
      ? { ...observation, value: { ...value, text: edit(value.text) } }
      : observation;
  });
}

/**
 * -------------- PROPERTIES: One oracle property per law --------------
 *
 * All three properties share the same histories, model, driver and reach. Each one has:
 *  its own law statement
 *  an authority: the README section, test or dated decision the law comes from
 *  limits: what the property deliberately doesn't cover
 *  owns: the source files it covers, which pnpm oracle-gaps mutates
 *  its own check
 *  a calibration
 *
 * Each property judges one source and passes the other. C1 and C2 judge shift histories, because the README lists only the shift columns. C3 judges play-by-play histories.
 *
 * A calibration takes a constructed history, deliberately corrupts the file text, and confirms that the check fails with the right law.
 *
 * Examples are
 *   a quoted "a,b" written bare,
 *   an unknown column and its cell dropped,
 *   and the plays written in reverse.
 *
 * This shows each check can actually detect the bug it is meant to catch.
 *
  ┌────────────────────┬─────┬──────────────────────────────┐
  │      Property      │ Law │ Calibration (deliberate bug) │
  ├────────────────────┼─────┼──────────────────────────────┤
  │ csv-export-parse   │ C1  │ quoted value written bare    │
  ├────────────────────┼─────┼──────────────────────────────┤
  │ csv-export-dropped │ C2  │ unknown column dropped       │
  ├────────────────────┼─────┼──────────────────────────────┤
  │ csv-export-game    │ C3  │ plays written in reverse     │
  └────────────────────┴─────┴──────────────────────────────┘
 */

oracleProperty({
  id: 'csv-export-parse',
  law: {
    statement:
      "For every list of shift rows, the csv file parses (RFC 4180 quoting, LF records) to the README's shift columns then every other path sorted (a top-level __proto__ is not written), and each row's value for each path as text: missing, null and undefined empty, arrays as JSON.",
    authority:
      'packages/scraper/README.md, Formats (csv) and Shifts CSV; packages/scraper/test/csv.test.mts; decision by Andrew Angelle (GitHub andrewangelle), 2026-12-05: LF line endings, README to say so.',
    limits:
      'Shift rows only; keys contain no "."; strings exclude lone surrogates.',
  },
  owns: [
    'src/csv.mts',
    'src/sources/shifts.mts#shiftsSource',
    'src/sources/pbp.mts#pbpSource',
  ],
  histories,
  model,
  reached,
  driver,
  // C1 and C2 judge shift rows: the README lists the shift columns only.
  check: (history, trace, expected) =>
    history.source === 'shifts' ? parseCheck(history, trace, expected) : pass,
  calibrations: [
    {
      name: 'a quoted value written bare',
      law: LAW.parse,
      history: { constructed: 'quoted values and an unknown column' },
      corrupt: (trace) =>
        editText(trace, (text) => text.replace('"a,b"', 'a,b')),
    },
  ],
});

oracleProperty({
  id: 'csv-export-dropped',
  law: {
    statement:
      'For every shift row whose keys contain no ".", every leaf path but a top-level __proto__ has a column holding its value, and an empty object is written as {}.',
    authority:
      'packages/scraper/README.md, Formats: "so nothing is dropped"; decisions by Andrew Angelle (GitHub andrewangelle), 2026-12-05: an empty object is written as {}, and a top-level field named __proto__ is not written.',
    limits:
      'Keys containing "." can collide with a nested path (decision by Andrew Angelle, GitHub andrewangelle, 2026-12-05: a documented limit).',
  },
  owns: [
    'src/csv.mts',
    'src/sources/shifts.mts#shiftsSource',
    'src/sources/pbp.mts#pbpSource',
  ],
  histories,
  model,
  reached,
  driver,
  check: (history, trace) =>
    history.source === 'shifts' ? droppedCheck(history, trace) : pass,
  calibrations: [
    {
      name: 'an unknown column dropped',
      law: LAW.dropped,
      history: { constructed: 'quoted values and an unknown column' },
      corrupt: (trace) =>
        editText(trace, (text) =>
          text.replace(',extra.a b', '').replace(',"a,b"', ''),
        ),
    },
  ],
});

oracleProperty({
  id: 'csv-export-game',
  law: {
    statement:
      'For every play-by-play payload, the csv file has one row per play, in the order the API sends them, each starting with the game columns gameId, season, gameType, gameDate, awayTeamId, awayTeamAbbrev, homeTeamId, homeTeamAbbrev from the payload.',
    authority: 'packages/scraper/README.md, Play-by-play CSV.',
    limits:
      'Play keys named like a game column are not generated; the game fields come from one fixture game.',
  },
  owns: [
    'src/csv.mts',
    'src/sources/shifts.mts#shiftsSource',
    'src/sources/pbp.mts#pbpSource',
  ],
  histories,
  model,
  reached,
  driver,
  check: (history, trace) =>
    history.source === 'pbp' ? gameCheck(history, trace) : pass,
  calibrations: [
    {
      name: 'plays written in reverse',
      law: LAW.game,
      history: { constructed: 'two plays' },
      corrupt: (trace) =>
        editText(trace, (text) => {
          const [header, ...lines] = text.trimEnd().split('\n');
          return `${[header, ...lines.reverse()].join('\n')}\n`;
        }),
    },
  ],
});
