/*
This oracle owns: 
  The promise that the stats filters become the `cayenneExp` the caller meant: 
  the query `buildQuery(filters)` returns, 
  its validation result, 
  and what `skaterStatsWithQueryContext` sends. 

It owns
`src/api/query/filters.mts`, 
`src/api/query/builder.mts` and
`src/api/stats.mts#skaterStatsWithQueryContext`.

```ts
buildQuery([filter.season(20232024, 20232024), filter.status()]).query
  // → "seasonId >= 20232024 and seasonId <= 20232024": status() adds nothing

buildQuery([filter.nationality("O'Neil")]).query // → nationalityCode='O\'Neil'

buildQuery([filter.draft(2015, 0)]).query // → "draftYear=2015 and draftRound=0"

buildQuery([filter.decision('X')]) // → query '', one error, isValidQuery → false

skaterStatsWithQueryContext({ queryContext, reportType: 'shootout' })
  // → GET en/skater/shootout?…cayenneExp=<query>, default fact filter dropped, start 0, limit 25
```

`filter.status()` with neither option matches every player, so it has no clause. 
Joining every filter's clause with " and " still emits an empty one:
`[season, status()]` ends in " and ", and the stats API answers 400.

Three parts make the query. The clause table gives each filter's meaning,
from the recipe's table. The chain joins the clauses that mean something.
String values are Cayenne literals, quoted with `'` and backslash escapes.

The laws. 

A1, the chain: 
for every list of filters, `query` is the non-empty clauses of the valid filters, in order, joined by " and " 
("Filters are joined with `and`", docs/recipes/filter-skater-stats.md; 
`status()` "matches active and inactive players", filters.mts). 

A2, the clause table:
each filter's clause is the one the recipe's table gives; forwards are one
bracketed OR group of L, R and C; Hall of Fame wins over active; a draft
round that is given is always sent, `0` included. 

A3, literals: 
for every string passed to `nationality`, `homeRoad` or `shootCatch`, 
the clause holds one Cayenne string literal that decodes to that string. 

A4: `buildQuery`
returns for every list, `errors` holds one message per invalid filter, an
invalid filter adds nothing, and `isValidQuery` is true exactly when
`errors` is empty (docs/errors.md, Query builder validation). 

A5, the request: for every query context, report type and options, 
`skaterStatsWithQueryContext` makes one GET to `en/skater/<reportType>` with `cayenneExp` equal to`context.query`; 
`factCayenneExp` as given, except that the default`gamesPlayed>=1` is dropped for `shootout` and `penaltyShots`; 
`sort` the given `sortExpr`, or the report's default sort when none or `[]` is given;
`isAggregate` the given `aggregate` (default `false`); 
`isGame=false`;`start` (default 0) and `limit` (default 25); 
and it returns the response body, `{ data, total }` 

(its JSDoc; docs/recipes/paginate-stats.md; 
decision by Andrew Angelle, GitHub andrewangelle, 
2026-12-05: these defaults are the contract). 

A6, the echo: for every list of filters and fact filter,
`context.filters` is the list passed, in order, and `context.factQuery` is the
fact filter passed, or `gamesPlayed>=1` (the `QueryContext` JSDoc: "the
original filters ... a base fact query (defaults to "gamesPlayed>=1")"). 

A caller who breaks A1 or A3 gets a `BadRequestException`, 
or a query that matches more rows than they asked for.

The model builds each filter's expected clause from the table, as text pieces and literal pieces. 
The check matches each filter's own `toQuery` clause (public, so `status()` owes `''`), 
then walks production's query left to right against the clauses: 
a missing or extra " and " is A1, 
a text piece that differs is A2, 
and a literal that does not decode to its value (by the Cayenne grammar's escapes, not by `cayenneString`) is A3. 

Each law's property reports only its own kind of mismatch. 
The driver calls the public `filter.*` helpers, 
with positions written as `PositionTypes` members or as their codes (`'F'`), `toQuery` and `buildQuery`, 
then `skaterStatsWithQueryContext` with a fetch stub that records the URL and answers a fixed page.

The report's default sort comes from the public `defaultSortForReport`, which the driver calls and records:
A5 owes the same sort, not a copy of the table. It records a thrown error as an observation.

Limits: `Id` values are whole numbers and canonical digit strings; 
a non-digit string, a negative number, `-0` and `NaN` are not generated,
because what a numeric filter should do with them is not decided. 
String values exclude lone surrogates: the URL encoding replaces them, 
and what the filters owe there is not decided. 
A fact filter passed explicitly as `gamesPlayed>=1` is not generated.
*/
import {
  differs,
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
  violation,
} from '@tanstack/oracles';
import fc from 'fast-check';
import {
  buildQuery,
  createNHLClient,
  defaultSortForReport,
  type Filter,
  filter,
  isValidQuery,
  PositionTypes,
  SKATER_REPORT_TYPES,
  type SortExpr,
  toQuery,
} from '#src/index.mjs';

/**
 * -------------- HISTORIES: The inputs --------------
 *
 * This section defines what one test case is, and fast-check generates random ones.
 *
 * A History holds:
 *   filters: up to 5 FilterArgs. These are plain data versions of each filter.* call, like { kind: 'draft', year, round }.
 *   reportType: one of SKATER_REPORT_TYPES.
 *   factQuery: null, which means use the default, or an explicit fact filter.
 *   request: the options for skaterStatsWithQueryContext (sortExpr, aggregate, start, limit). Here null means the option is left out.
 *
 * The generators choose values that are likely to find bugs:
 *   idArb: numbers and also canonical digit strings, because Id is string | number.
 *   stringValueArb: quotes, backslashes, "O'Neil", '', and random binary strings.
 *   decisions: invalid ones such as 'X', 'w' and ''.
 *   positions: written both as PositionTypes keys and as raw codes like 'F'.
 */

/** A position as a caller writes it: a `PositionTypes` member, or its code. */
type PositionArg = keyof typeof PositionTypes | 'F' | 'C' | 'L' | 'R' | 'D';

/** An `Id` as a caller writes it: a whole number or its digit string. */
type IdArg = number | string;

type FilterArg =
  | { kind: 'season'; start: IdArg; end: IdArg }
  | { kind: 'gameType'; gameType: IdArg }
  | { kind: 'franchise'; franchiseId: IdArg }
  | { kind: 'opponent'; opponentId: IdArg }
  | { kind: 'position'; position: PositionArg }
  | { kind: 'nationality' | 'homeRoad' | 'shootCatch'; value: string }
  | { kind: 'draft'; year: IdArg; round: IdArg | null }
  | { kind: 'experience'; isRookie: boolean }
  | { kind: 'decision'; decision: string }
  | {
      kind: 'status';
      options: {
        isActive: boolean | null;
        isHallOfFame: boolean | null;
      } | null;
    };

interface History {
  filters: FilterArg[];
  reportType: string;
  /** The fact filter passed to `buildQuery`; null leaves its default. */
  factQuery: string | null;
  /** skaterStatsWithQueryContext options; null leaves an option out. */
  request: {
    sortExpr: SortExpr[] | null;
    aggregate: boolean | null;
    start: number | null;
    limit: number | null;
  };
}

const idArb: fc.Arbitrary<IdArg> = fc.oneof(
  fc.constantFrom(0, 1, 2, 20232024),
  fc.nat(),
  fc.nat().map(String, (value) => {
    if (typeof value === 'string' && String(Number(value)) === value) {
      return Number(value);
    }
    throw new Error('not a canonical digit string');
  }),
);

// Codes from the docs, the escape-relevant characters on their own, and any
// string without lone surrogates.
const stringValueArb = fc.oneof(
  fc.constantFrom('SWE', 'CAN', 'H', 'R', 'L', "O'Neil", '\\', "\\'", "'", ''),
  fc.string({ unit: 'binary', maxLength: 8 }),
);

const statusOptionArb = fc.constantFrom(true, false, null);

const filterArb: fc.Arbitrary<FilterArg> = fc.oneof(
  fc.record({ kind: fc.constant('season'), start: idArb, end: idArb }),
  fc.record({ kind: fc.constant('gameType'), gameType: idArb }),
  fc.record({ kind: fc.constant('franchise'), franchiseId: idArb }),
  fc.record({ kind: fc.constant('opponent'), opponentId: idArb }),
  fc.record({
    kind: fc.constant('position'),
    position: fc.constantFrom(
      'ALL_FORWARDS',
      'CENTER',
      'LEFT_WING',
      'RIGHT_WING',
      'DEFENSE',
      'F',
      'C',
      'L',
      'R',
      'D',
    ),
  }),
  fc.record({
    kind: fc.constantFrom('nationality', 'homeRoad', 'shootCatch'),
    value: stringValueArb,
  }),
  fc.record({
    kind: fc.constant('draft'),
    year: idArb,
    round: fc.option(idArb, { nil: null }),
  }),
  fc.record({ kind: fc.constant('experience'), isRookie: fc.boolean() }),
  fc.record({
    kind: fc.constant('decision'),
    decision: fc.constantFrom('W', 'L', 'O', 'X', 'w', ''),
  }),
  fc.record({
    kind: fc.constant('status'),
    options: fc.option(
      fc.record({ isActive: statusOptionArb, isHallOfFame: statusOptionArb }),
      { nil: null },
    ),
  }),
);

const historyArb: fc.Arbitrary<History> = fc.record({
  filters: fc.array(filterArb, { maxLength: 5 }),
  reportType: fc.constantFrom(...SKATER_REPORT_TYPES),
  factQuery: fc.constantFrom(null, 'shootoutGamesPlayed>=1', 'gamesPlayed>=5'),
  request: fc.record({
    sortExpr: fc.option(
      fc.array(
        fc.record({
          property: fc.constantFrom('points', 'goals', 'playerId'),
          direction: fc.constantFrom<'ASC' | 'DESC'>('ASC', 'DESC'),
        }),
        { maxLength: 2 },
      ),
      { nil: null },
    ),
    aggregate: fc.option(fc.boolean(), { nil: null }),
    start: fc.option(fc.nat(500), { nil: null }),
    limit: fc.option(fc.constantFrom(-1, 1, 25, 100), { nil: null }),
  }),
});

/**
 * -------------- MODEL: what should happen --------------
 *
 * model(history) computes the Expected result without calling any SDK code.
 *
 * It is an independent restatement of the spec:
 *   clauseOf: the recipe's filter table written out by hand. Examples: forwards become (positionCode='L' or positionCode='R' or positionCode='C'), Hall of Fame wins over active, status() with no options gives [] (no clause), and a draft round of 0 is still sent.
 *   Pieces: each clause is split into { text } pieces and { literal } pieces. A text piece must match exactly. A literal piece only has to decode to the right string. This keeps the oracle independent of the exact escaping that production uses.
 *   perFilter: what each filter's own toQuery should return.
 *   clauses: the valid, non-empty clauses in order.
 *   errors: one DECISION_ERROR per invalid decision.
 *   request: the expected path and query params, with all the defaults filled in. factCayenneExp is '' for shootout/penaltyShots when the default is used. When sort is null, the report's default sort is expected. cayenneExp is null here because check compares it against the observed context.query.
 */

/** A piece of an expected clause: exact text, or a value owed as a literal. */
type Piece = { text: string } | { literal: string };

interface Expected {
  /** Each filter's own clause, as `toQuery` owes it; null for an invalid filter (A2, A3). */
  perFilter: (Piece[] | null)[];
  /** One entry per filter with a meaning, in order (A1, A2, A3). */
  clauses: Piece[][];
  /** One message per invalid filter (A4). */
  errors: string[];
  /** The request owed (A5); `sort` null means the report's default sort. */
  request: {
    path: string;
    params: Record<string, string | null>;
  };
  /** The page the stub answers, owed back unchanged (A5). */
  returned: unknown;
}

const DEFAULT_FACT = 'gamesPlayed>=1';

/** The fixed page the fetch stub answers. */
const PAGE = { data: [{ playerId: 8478402, points: 1 }], total: 1 };

// The reports whose rows have no gamesPlayed (skaterStatsWithQueryContext JSDoc).
const REPORTS_WITHOUT_GAMES_PLAYED = ['shootout', 'penaltyShots'];

// docs/errors.md, Query builder validation.
const DECISION_ERROR = 'Decision value must be one of [W, L, O]';

// The recipe's table and example output: forwards are one bracketed group
// of L, R and C; every other member is its own position code.
const FORWARDS = "(positionCode='L' or positionCode='R' or positionCode='C')";

const POSITION_CLAUSES: Record<PositionArg, string> = {
  ALL_FORWARDS: FORWARDS,
  CENTER: "positionCode='C'",
  LEFT_WING: "positionCode='L'",
  RIGHT_WING: "positionCode='R'",
  DEFENSE: "positionCode='D'",
  F: FORWARDS,
  C: "positionCode='C'",
  L: "positionCode='L'",
  R: "positionCode='R'",
  D: "positionCode='D'",
};

/** A filter's clause from the recipe's table; [] when it means nothing. */
function clauseOf(arg: FilterArg): Piece[] {
  switch (arg.kind) {
    case 'season':
      return [{ text: `seasonId >= ${arg.start} and seasonId <= ${arg.end}` }];
    case 'gameType':
      return [{ text: `gameTypeId=${arg.gameType}` }];
    case 'franchise':
      return [{ text: `franchiseId=${arg.franchiseId}` }];
    case 'opponent':
      return [{ text: `opponentFranchiseId=${arg.opponentId}` }];
    case 'position':
      return [{ text: POSITION_CLAUSES[arg.position] }];
    case 'nationality':
      return [{ text: 'nationalityCode=' }, { literal: arg.value }];
    case 'homeRoad':
      return [{ text: 'homeRoad=' }, { literal: arg.value }];
    case 'shootCatch':
      return [{ text: 'shootsCatches=' }, { literal: arg.value }];
    case 'draft':
      // Decision by Andrew Angelle (GitHub andrewangelle), 2026-12-05: a
      // given round is always sent.
      return [
        {
          text:
            arg.round === null
              ? `draftYear=${arg.year}`
              : `draftYear=${arg.year} and draftRound=${arg.round}`,
        },
      ];
    case 'experience':
      return [{ text: `isRookie='${arg.isRookie ? '1' : '0'}'` }];
    case 'decision':
      return [{ text: `decision='${arg.decision}'` }];
    case 'status':
      // Hall of Fame wins if both are set; neither matches every player.
      if (arg.options?.isHallOfFame) {
        return [{ text: 'isInHallOfFame=1' }];
      }
      return arg.options?.isActive ? [{ text: 'active=1' }] : [];
  }
}

function isInvalid(arg: FilterArg) {
  return arg.kind === 'decision' && !['W', 'L', 'O'].includes(arg.decision);
}

function model(history: History): Expected {
  const valid = history.filters.filter((arg) => !isInvalid(arg));
  const factGiven = history.factQuery ?? DEFAULT_FACT;
  return {
    perFilter: history.filters.map((arg) =>
      isInvalid(arg) ? null : clauseOf(arg),
    ),
    clauses: valid.map(clauseOf).filter((clause) => clause.length > 0),
    errors: history.filters.filter(isInvalid).map(() => DECISION_ERROR),
    request: {
      path: `/stats/rest/en/skater/${history.reportType}`,
      params: {
        isAggregate: String(history.request.aggregate ?? false),
        isGame: 'false',
        start: String(history.request.start ?? 0),
        limit: String(history.request.limit ?? 25),
        factCayenneExp:
          history.factQuery === null &&
          REPORTS_WITHOUT_GAMES_PLAYED.includes(history.reportType)
            ? ''
            : factGiven,
        sort: history.request.sortExpr?.length
          ? JSON.stringify(history.request.sortExpr)
          : null,
        // cayenneExp is owed equal to the observed context.query (see sentCheck).
        cayenneExp: null,
      },
    },
    returned: PAGE,
  };
}

/**
 * -------------- DRIVER: what actually happens --------------
 *
 * driver runs the real public API and calls observe(checkpoint, value) at each step:
 *
 * 1. clauses: toQuery for each filter built with toFilter, which calls the real filter.* helpers.
 * 2. passed: the filter objects that were passed to buildQuery.
 * 3. context: the query, errors, isValidQuery, filters and factQuery from buildQuery.
 * 4. defaultSort: the result of defaultSortForReport(reportType). Check uses this as the expected sort, so the oracle doesn't keep its own copy of the sort table.
 * 5. sent: the request count, path and search params. They come from a stub fetch that records the URL and always returns the fixed PAGE.
 * 6. returned: what skaterStatsWithQueryContext returned.
 *
 * If anything throws, the error is recorded as an error observation instead of crashing the test.
 */

function toFilter(arg: FilterArg): Filter {
  switch (arg.kind) {
    case 'season':
      return filter.season(arg.start, arg.end);
    case 'gameType':
      return filter.gameType(arg.gameType);
    case 'franchise':
      return filter.franchise(arg.franchiseId);
    case 'opponent':
      return filter.opponent(arg.opponentId);
    case 'position':
      return filter.position(
        arg.position in PositionTypes
          ? PositionTypes[arg.position as keyof typeof PositionTypes]
          : (arg.position as PositionTypes),
      );
    case 'nationality':
      return filter.nationality(arg.value);
    case 'homeRoad':
      return filter.homeRoad(arg.value);
    case 'shootCatch':
      return filter.shootCatch(arg.value);
    case 'draft':
      return arg.round === null
        ? filter.draft(arg.year)
        : filter.draft(arg.year, arg.round);
    case 'experience':
      return filter.experience(arg.isRookie);
    case 'decision':
      return filter.decision(arg.decision as 'W');
    case 'status': {
      if (arg.options === null) {
        return filter.status();
      }
      const { isActive, isHallOfFame } = arg.options;
      return filter.status({
        ...(isActive === null ? {} : { isActive }),
        ...(isHallOfFame === null ? {} : { isHallOfFame }),
      });
    }
  }
}

async function driver(
  history: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  try {
    const filters = history.filters.map(toFilter);

    observe(
      'clauses',
      filters.map((one) => toQuery(one)),
    );

    const context =
      history.factQuery === null
        ? buildQuery(filters)
        : buildQuery(filters, history.factQuery);

    observe('passed', filters);

    observe('context', {
      query: context.query,
      errors: [...context.errors],
      valid: isValidQuery(context),
      filters: [...context.filters],
      factQuery: context.factQuery,
    });

    const urls: string[] = [];

    const client = createNHLClient({
      fetch: (async (url: string) => {
        urls.push(String(url));
        return new Response(JSON.stringify(PAGE));
      }) as typeof fetch,
    });

    const { sortExpr, aggregate, start, limit } = history.request;

    const returned = await client.stats.skaterStatsWithQueryContext({
      queryContext: context,
      reportType: history.reportType as 'summary',
      ...(sortExpr === null ? {} : { sortExpr }),
      ...(aggregate === null ? {} : { aggregate }),
      ...(start === null ? {} : { start }),
      ...(limit === null ? {} : { limit }),
    });

    observe(
      'defaultSort',
      JSON.stringify(defaultSortForReport(history.reportType as 'summary')),
    );

    const url = new URL(urls[0]);

    observe('sent', {
      requests: urls.length,
      path: url.pathname,
      params: Object.fromEntries(url.searchParams),
    });

    observe('returned', returned);
  } catch (error) {
    observe('error', { name: (error as Error).name, message: String(error) });
  }
}

/**
 * -------------- CHECK: comparing the two --------------
 *
 * This section holds the comparison functions. Each one reports only mismatches for its own law:
 *   readLiteral: decodes one single-quoted Cayenne literal using the Cayenne 4 grammar, including octal escapes and \n, \' and similar. It deliberately does not reuse the SDK's cayenneString, so a bug in that function can't hide itself.
 *   firstMismatch: walks the query from left to right against the expected pieces and labels the first problem with a law:
 *     - a missing or extra " and ", or leftover text at the end → A1 chain
 *     - a text piece that doesn't match → A2 table
 *     - a literal that doesn't decode to its value → A3 literal
 *   queryCheck(law): first checks each filter's own toQuery clause, then the joined context.query, and fails only on mismatches with the law it was given. A1, A2 and A3 all use this one function.
 *   validationCheck (A4): the errors must match the expected list, and valid must be true exactly when there are no errors.
 *   sentCheck (A5): exactly one request, the right path, the right params, and the response body returned unchanged.
 *   The A6 (echo) check is written inline in its property.
 *
 */
const LAW = {
  chain: 'A1 filters are joined with and',
  table: 'A2 each filter means what the table says',
  literal: 'A3 string values stay one literal',
  validation: 'A4 invalid filters are reported, never silent',
  sent: 'A5 the request is what the parameters say',
  echo: 'A6 the context holds what it was built from',
} as const;

type Mismatch = { law: string; at: number; difference: string };

const ESCAPES: Record<string, string> = {
  n: '\n',
  r: '\r',
  t: '\t',
  b: '\b',
  f: '\f',
  '\\': '\\',
  "'": "'",
  '`': '`',
  '"': '"',
};

/**
 * Reads one single-quoted literal at `start` by the Cayenne 4 grammar
 * (expressions BNF: any character but `'` and `\`, or an escape).
 */
function readLiteral(
  query: string,
  start: number,
): { value: string; end: number } | undefined {
  if (query[start] !== "'") {
    return undefined;
  }
  let value = '';
  let index = start + 1;

  while (index < query.length) {
    const char = query[index];
    if (char === "'") {
      return { value, end: index + 1 };
    }

    if (char !== '\\') {
      value += char;
      index += 1;
      continue;
    }
    const octal = /^[0-3]?[0-7][0-7]?/.exec(query.slice(index + 1));

    if (octal) {
      value += String.fromCharCode(Number.parseInt(octal[0], 8));
      index += 1 + octal[0].length;
    } else if (query[index + 1] in ESCAPES) {
      value += ESCAPES[query[index + 1]];
      index += 2;
    } else {
      return undefined;
    }
  }
  return undefined;
}

/** Walks the query against the expected clauses; the first mismatch, if any. */
function firstMismatch(
  query: string,
  clauses: Piece[][],
): Mismatch | undefined {
  let at = 0;
  for (const [index, clause] of clauses.entries()) {
    if (index > 0) {
      if (!query.startsWith(' and ', at)) {
        return { law: LAW.chain, at, difference: 'no " and " between clauses' };
      }
      at += ' and '.length;
    }

    if (query.startsWith(' and ', at) || query.startsWith('and ', at)) {
      return { law: LAW.chain, at, difference: 'an empty clause in the chain' };
    }

    for (const piece of clause) {
      if ('text' in piece) {
        if (!query.startsWith(piece.text, at)) {
          return {
            law: LAW.table,
            at,
            difference: `expected ${JSON.stringify(piece.text)}`,
          };
        }
        at += piece.text.length;
        continue;
      }

      const literal = readLiteral(query, at);

      if (!literal || literal.value !== piece.literal) {
        return {
          law: LAW.literal,
          at,
          difference: `expected one literal decoding to ${JSON.stringify(piece.literal)}, read ${JSON.stringify(literal?.value ?? null)}`,
        };
      }
      at = literal.end;
    }
  }
  return at === query.length
    ? undefined
    : {
        law: LAW.chain,
        at,
        difference: `unexpected text after the last clause: ${JSON.stringify(query.slice(at))}`,
      };
}

function observed(trace: ReadonlyArray<Observation>, checkpoint: string) {
  return trace.find((observation) => observation.checkpoint === checkpoint)
    ?.value;
}

interface ContextObservation {
  query: string;
  errors: string[];
  valid: boolean;
  filters: Filter[];
  factQuery: string;
}

/** The check of one query law (A1, A2 or A3): its own mismatches only. */
function queryCheck(law: string) {
  return (
    _history: History,
    trace: ReadonlyArray<Observation>,
    expected: Expected,
  ): Verdict => {
    const context = observed(trace, 'context') as
      | ContextObservation
      | undefined;

    if (!context) {
      return violation('context', 'buildQuery threw', law, {
        actual: observed(trace, 'error'),
        expected: 'a query context',
      });
    }

    const clauses = observed(trace, 'clauses') as unknown[];

    for (const [index, owed] of expected.perFilter.entries()) {
      const clause = clauses[index];
      // One filter's clause alone: text after it is a wrong clause, not a chain.
      const own =
        owed === null
          ? undefined
          : typeof clause !== 'string'
            ? {
                law: LAW.table,
                at: 0,
                difference: 'toQuery returned no string',
              }
            : firstMismatch(clause, owed.length > 0 ? [owed] : []);

      const ownLaw = own?.law === LAW.chain ? LAW.table : own?.law;

      if (own && ownLaw === law) {
        return violation(
          'clauses',
          `filter ${index}: ${own.difference} at ${own.at}`,
          law,
          { actual: clause, expected: owed },
        );
      }
    }

    const mismatch = firstMismatch(context.query, expected.clauses);

    return mismatch?.law === law
      ? violation('context', `${mismatch.difference} at ${mismatch.at}`, law, {
          actual: context.query,
          expected: expected.clauses,
        })
      : pass;
  };
}

function validationCheck(
  _history: History,
  trace: ReadonlyArray<Observation>,
  expected: Expected,
): Verdict {
  const context = observed(trace, 'context') as ContextObservation | undefined;
  return (
    differs(
      'context',
      LAW.validation,
      context && { errors: context.errors, valid: context.valid },
      { errors: expected.errors, valid: expected.errors.length === 0 },
    ) ?? pass
  );
}

function sentCheck(
  _history: History,
  trace: ReadonlyArray<Observation>,
  expected: Expected,
): Verdict {
  const context = observed(trace, 'context') as ContextObservation | undefined;
  return (
    differs('sent', LAW.sent, observed(trace, 'sent'), {
      requests: 1,
      path: expected.request.path,
      params: {
        ...expected.request.params,
        sort: expected.request.params.sort ?? observed(trace, 'defaultSort'),
        cayenneExp: context?.query,
      },
    }) ??
    differs(
      'returned',
      LAW.sent,
      observed(trace, 'returned'),
      expected.returned,
    ) ??
    pass
  );
}

/**
 * -------------- REACH: makes sure the hard cases get tested  --------------
 *
 * Random generation can miss rare cases, so this section tracks them and forces them when needed:
 *   STATE: nine edge cases the run must hit, such as
 *      an empty status() next to a real clause,
 *      the forwards group next to another filter,
 *      an escaped literal, draft round 0,
 *      an invalid decision,
 *      the dropped default fact,
 *      an empty sortExpr,
 *      and a fully custom request.
 *   reached(history): lists the states a given history hits, so the framework can report coverage.
 *   constructed: hand-built histories that are guaranteed to hit each state. Several of them reuse the first two random filters (keep) so the forced case still has some random context around it.
 *   histories: the config passed to each property: the generator, 100 runs, the fixed seed 20261205, the required states and the constructed cases.
 *   withQuery: a helper the calibrations use to edit the observed query.
 */
const STATE = {
  emptyStatus: 'status() beside a filter with a clause',
  forwards: 'forwards group beside another filter',
  escapedLiteral: "a string value with ' or \\",
  plainLiteral: 'a plain string value',
  roundZero: 'draft round 0',
  invalid: 'an invalid decision',
  droppedFact: 'default fact on a report without gamesPlayed',
  emptySort: 'an empty sortExpr',
  customRequest: 'a custom sort, aggregate, start and limit',
} as const;

function reached(history: History): string[] {
  const states: string[] = [];
  const clauses = history.filters.map(clauseOf);
  const withClause = clauses.filter((clause) => clause.length > 0).length;
  if (
    history.filters.some(
      (arg, index) => arg.kind === 'status' && clauses[index].length === 0,
    ) &&
    withClause > 0
  ) {
    states.push(STATE.emptyStatus);
  }

  if (
    history.filters.some(
      (arg) =>
        arg.kind === 'position' && POSITION_CLAUSES[arg.position] === FORWARDS,
    ) &&
    withClause > 1
  ) {
    states.push(STATE.forwards);
  }

  const literals = history.filters.flatMap((arg) =>
    'value' in arg ? [arg.value] : [],
  );

  if (literals.some((value) => /['\\]/.test(value))) {
    states.push(STATE.escapedLiteral);
  }

  if (literals.some((value) => /^[A-Z]+$/.test(value))) {
    states.push(STATE.plainLiteral);
  }

  if (
    history.filters.some(
      (arg) =>
        arg.kind === 'draft' && arg.round !== null && Number(arg.round) === 0,
    )
  ) {
    states.push(STATE.roundZero);
  }

  if (history.filters.some(isInvalid)) {
    states.push(STATE.invalid);
  }

  if (
    history.factQuery === null &&
    REPORTS_WITHOUT_GAMES_PLAYED.includes(history.reportType)
  ) {
    states.push(STATE.droppedFact);
  }

  const { sortExpr, aggregate, start, limit } = history.request;

  if (sortExpr?.length === 0) {
    states.push(STATE.emptySort);
  }

  if (
    sortExpr?.length &&
    aggregate !== null &&
    start !== null &&
    limit !== null
  ) {
    states.push(STATE.customRequest);
  }

  return states;
}

/** Keeps up to two of the generated filters, so a construction stays within five. */
function keep(history: History) {
  return history.filters.slice(0, 2);
}

const constructed = [
  {
    name: 'season then empty status',
    enters: [STATE.emptyStatus],
    build: (history: History): History => ({
      ...history,
      filters: [
        ...keep(history),
        { kind: 'season', start: 20232024, end: 20232024 },
        { kind: 'status', options: null },
      ],
    }),
  },
  {
    name: 'forwards and home games',
    enters: [STATE.forwards, STATE.plainLiteral],
    build: (history: History): History => ({
      ...history,
      filters: [
        { kind: 'position', position: 'ALL_FORWARDS' },
        { kind: 'homeRoad', value: 'H' },
      ],
    }),
  },
  {
    name: 'nationality with a quote',
    enters: [STATE.escapedLiteral],
    build: (history: History): History => ({
      ...history,
      filters: [...keep(history), { kind: 'nationality', value: "O'Neil" }],
    }),
  },
  {
    name: 'nationality ending in a backslash',
    enters: [STATE.escapedLiteral],
    build: (history: History): History => ({
      ...history,
      filters: [...keep(history), { kind: 'shootCatch', value: '\\' }],
    }),
  },
  {
    name: 'draft round 0',
    enters: [STATE.roundZero],
    build: (history: History): History => ({
      ...history,
      filters: [...keep(history), { kind: 'draft', year: 2015, round: 0 }],
    }),
  },
  {
    name: 'invalid decision',
    enters: [STATE.invalid],
    build: (history: History): History => ({
      ...history,
      filters: [
        { kind: 'gameType', gameType: 2 },
        { kind: 'decision', decision: 'X' },
      ],
    }),
  },
  {
    name: 'an empty sort',
    enters: [STATE.emptySort],
    build: (history: History): History => ({
      ...history,
      request: { ...history.request, sortExpr: [] },
    }),
  },
  {
    name: 'a custom request',
    enters: [STATE.customRequest],
    build: (history: History): History => ({
      ...history,
      request: {
        sortExpr: [{ property: 'goals', direction: 'ASC' }],
        aggregate: true,
        start: 50,
        limit: 100,
      },
    }),
  },
  {
    name: 'shootout with the default fact',
    enters: [STATE.droppedFact],
    build: (history: History): History => ({
      ...history,
      reportType: 'shootout',
      factQuery: null,
    }),
  },
];

const histories = {
  arbitrary: historyArb,
  runs: 100,
  fixedSeeds: [20261205],
  states: Object.values(STATE),
  measured: [],
  constructed,
};

/** Replaces the observed query in a trace. */
function withQuery(
  trace: ReadonlyArray<Observation>,
  edit: (query: string) => string,
): Observation[] {
  return trace.map((observation) =>
    observation.checkpoint === 'context'
      ? {
          ...observation,
          value: {
            ...(observation.value as ContextObservation),
            query: edit((observation.value as ContextObservation).query),
          },
        }
      : observation,
  );
}

//

/**
 * -------------- PROPERTIES: One oracle property per law --------------
 *
 * All six properties share the same histories, model, driver and reach. Each one has:
 *  its own law statement
 *  an authority: the doc, JSDoc or dated decision the law comes from
 *  limits: what the property deliberately doesn't cover
 *  owns: the source files it covers, which pnpm oracle-gaps mutates
 *  its own check
 *  a calibration
 *
 * A calibration takes a constructed history, deliberately corrupts its trace, and confirms that the check fails with the right law.
 *
 * Examples are
 *   a trailing " and ",
 *   removing the L from the forwards group,
 *   a literal with no closing quote,
 *   an invalid query reported as valid,
 *   sending the default fact for shootout,
 *   and dropping the filters from the context.
 *
 * This shows each check can actually detect the bug it is meant to catch.
 * 
  ┌──────────────────────────┬─────┬────────────────────────────────┐
  │         Property         │ Law │  Calibration (deliberate bug)  │
  ├──────────────────────────┼─────┼────────────────────────────────┤
  │ stats-filters-chain      │ A1  │ trailing " and "               │
  ├──────────────────────────┼─────┼────────────────────────────────┤
  │ stats-filters-table      │ A2  │ forwards without L             │
  ├──────────────────────────┼─────┼────────────────────────────────┤
  │ stats-filters-literal    │ A3  │ unclosed quote                 │
  ├──────────────────────────┼─────┼────────────────────────────────┤
  │ stats-filters-validation │ A4  │ invalid query reported valid   │
  ├──────────────────────────┼─────┼────────────────────────────────┤
  │ stats-filters-sent       │ A5  │ default fact sent for shootout │
  ├──────────────────────────┼─────┼────────────────────────────────┤
  │ stats-filters-echo       │ A6  │ context.filters emptied        │
  └──────────────────────────┴─────┴────────────────────────────────┘
 */
oracleProperty({
  id: 'stats-filters-chain',
  law: {
    statement:
      'For every list of filters, buildQuery(filters).query is the non-empty clauses of the valid filters, in order, joined by " and ", with no empty clause.',
    authority:
      'docs/recipes/filter-skater-stats.md, Filters: "Filters are joined with `and`"; filters.mts filter.status JSDoc: neither option "matches active and inactive players"; decision by Andrew Angelle (GitHub andrewangelle), 2026-12-05: a dangling and is a bug.',
    limits:
      'Id values are whole numbers and canonical digit strings only; string values exclude lone surrogates.',
  },
  owns: [
    'src/api/query/filters.mts',
    'src/api/query/builder.mts',
    'src/api/stats.mts#skaterStatsWithQueryContext',
  ],
  histories,
  model,
  reached,
  driver,
  check: queryCheck(LAW.chain),
  calibrations: [
    {
      name: 'a trailing and',
      law: LAW.chain,
      history: { constructed: 'forwards and home games' },
      corrupt: (trace) => withQuery(trace, (query) => `${query} and `),
    },
  ],
});

oracleProperty({
  id: 'stats-filters-table',
  law: {
    statement:
      "For every filter, its clause is the recipe table's: forwards are one bracketed OR group of L, R and C, Hall of Fame wins over active, and a given draft round is always sent.",
    authority:
      'docs/recipes/filter-skater-stats.md, Filters table and example output; decision by Andrew Angelle (GitHub andrewangelle), 2026-12-05: a given draft round is always sent.',
    limits:
      'Id values are whole numbers and canonical digit strings only; what a numeric filter does with other strings, negatives, -0 or NaN is not decided.',
  },
  owns: [
    'src/api/query/filters.mts',
    'src/api/query/builder.mts',
    'src/api/stats.mts#skaterStatsWithQueryContext',
  ],
  histories,
  model,
  reached,
  driver,
  check: queryCheck(LAW.table),
  calibrations: [
    {
      name: 'forwards without left wings',
      law: LAW.table,
      history: { constructed: 'forwards and home games' },
      corrupt: (trace) =>
        withQuery(trace, (query) => query.replace("positionCode='L' or ", '')),
    },
  ],
});

oracleProperty({
  id: 'stats-filters-literal',
  law: {
    statement:
      'For every string passed to filter.nationality, filter.homeRoad or filter.shootCatch, its clause holds one Cayenne string literal that decodes to that string.',
    authority:
      'Decision by Andrew Angelle (GitHub andrewangelle), 2026-12-05: escape filter values with cayenneString; Apache Cayenne 4.0 expressions BNF, single-quoted string escapes.',
    limits:
      'String values exclude lone surrogates, which the URL encoding replaces.',
  },
  owns: [
    'src/api/query/filters.mts',
    'src/api/query/builder.mts',
    'src/api/stats.mts#skaterStatsWithQueryContext',
  ],
  histories,
  model,
  reached,
  driver,
  check: queryCheck(LAW.literal),
  calibrations: [
    {
      name: 'a literal with no closing quote',
      law: LAW.literal,
      history: { constructed: 'forwards and home games' },
      corrupt: (trace) =>
        withQuery(trace, (query) =>
          query.replace("homeRoad='H'", "homeRoad='H"),
        ),
    },
  ],
});

oracleProperty({
  id: 'stats-filters-validation',
  law: {
    statement:
      'For every list of filters, buildQuery returns, errors holds one message per invalid filter, an invalid filter adds no clause, and isValidQuery is true exactly when errors is empty.',
    authority: 'docs/errors.md, Query builder validation.',
    limits: 'Only filter.decision validates its value.',
  },
  owns: [
    'src/api/query/filters.mts',
    'src/api/query/builder.mts',
    'src/api/stats.mts#skaterStatsWithQueryContext',
  ],
  histories,
  model,
  reached,
  driver,
  check: validationCheck,
  calibrations: [
    {
      name: 'an invalid query reported valid',
      law: LAW.validation,
      history: { constructed: 'invalid decision' },
      corrupt: (trace) =>
        trace.map((observation) =>
          observation.checkpoint === 'context'
            ? {
                ...observation,
                value: {
                  ...(observation.value as ContextObservation),
                  valid: true,
                },
              }
            : observation,
        ),
    },
  ],
});

oracleProperty({
  id: 'stats-filters-sent',
  law: {
    statement:
      'For every query context, report type and options, skaterStatsWithQueryContext makes one GET to en/skater/<reportType> with cayenneExp = context.query, factCayenneExp as given (the default gamesPlayed>=1 dropped for shootout and penaltyShots), sort = sortExpr or the report default when none or [] is given, isAggregate = aggregate (default false), isGame = false, start (default 0), limit (default 25), and returns the response body.',
    authority:
      'src/api/stats.mts, skaterStatsWithQueryContext JSDoc; docs/recipes/paginate-stats.md; docs/concepts.md, Filtering and sorting; decision by Andrew Angelle (GitHub andrewangelle), 2026-12-05: the whole request is the contract, and these defaults are part of it.',
    limits:
      'The default sort is taken from the public defaultSortForReport, not checked against a table. A fact filter passed explicitly as gamesPlayed>=1 is not generated.',
  },
  owns: [
    'src/api/query/filters.mts',
    'src/api/query/builder.mts',
    'src/api/stats.mts#skaterStatsWithQueryContext',
  ],
  histories,
  model,
  reached,
  driver,
  check: sentCheck,
  calibrations: [
    {
      name: 'the default fact sent for shootout',
      law: LAW.sent,
      history: { constructed: 'shootout with the default fact' },
      corrupt: (trace) =>
        trace.map((observation) =>
          observation.checkpoint === 'sent'
            ? {
                ...observation,
                value: {
                  ...(observation.value as { params: object }),
                  params: {
                    ...(observation.value as { params: object }).params,
                    factCayenneExp: DEFAULT_FACT,
                  },
                },
              }
            : observation,
        ),
    },
  ],
});

oracleProperty({
  id: 'stats-filters-echo',
  law: {
    statement:
      'For every list of filters and fact filter, context.filters is the list passed, in order, and context.factQuery is the fact filter passed, or gamesPlayed>=1.',
    authority:
      'src/api/query/builder.mts, QueryContext JSDoc: "the original filters ... a base fact query (defaults to "gamesPlayed>=1")"; decision by Andrew Angelle (GitHub andrewangelle), 2026-12-05: adopted.',
    limits: 'The filters compare as data, not by identity.',
  },
  owns: [
    'src/api/query/filters.mts',
    'src/api/query/builder.mts',
    'src/api/stats.mts#skaterStatsWithQueryContext',
  ],
  histories,
  model,
  reached,
  driver,
  check: (history, trace) => {
    const context = observed(trace, 'context') as
      | ContextObservation
      | undefined;
    return (
      differs(
        'context',
        LAW.echo,
        context && { filters: context.filters, factQuery: context.factQuery },
        {
          filters: observed(trace, 'passed'),
          factQuery: history.factQuery ?? DEFAULT_FACT,
        },
      ) ?? pass
    );
  },
  calibrations: [
    {
      name: 'the filters left out of the context',
      law: LAW.echo,
      history: { constructed: 'forwards and home games' },
      corrupt: (trace) =>
        trace.map((observation) =>
          observation.checkpoint === 'context'
            ? {
                ...observation,
                value: {
                  ...(observation.value as ContextObservation),
                  filters: [],
                },
              }
            : observation,
        ),
    },
  ],
});
