/*
This oracle owns:
  The promise that the three stats API summary methods send the request their
  parameters describe: `teamSummary`, `skaterStatsSummary` and
  `goalieStatsSummary` in `src/api/stats.mts`.

```ts
skaterStatsSummary({ startSeason: 20232024, endSeason: 20232024, franchiseId: 19 })
  // → GET en/skater/summary?…cayenneExp=franchiseId=19 and gameTypeId=2 and seasonId<=20232024 and seasonId>=20232024

goalieStatsSummary({ startSeason: 20222023, franchiseId: 6, defaultCayenneExp: 'gameTypeId=3' })
  // → cayenneExp=gameTypeId=3: a custom expression replaces everything, the franchise too

teamSummary({ startSeason: 20222023, endSeason: 20232024, isAggregate: true })
  // → sort points DESC, wins DESC, franchiseId ASC: aggregated rows have no teamId
```

The three methods share one shape. Seasons, game type and (for skaters and
goalies) a franchise become a generated `cayenneExp`, unless the caller
passes `defaultCayenneExp`, which is sent as given. The rest is paging, a
fact filter, a sort and an aggregate flag, each with a documented default.

The laws.

S1, the filter: for every call, `cayenneExp` is `defaultCayenneExp` exactly
as given (`''` included); otherwise
`[franchiseId=<id> and ]gameTypeId=<g> and seasonId<=<end> and seasonId>=<start>`,
where the franchise clause appears only when `franchiseId` is given, `g`
defaults to 2, and a goalie call's `end` defaults to `startSeason`
(docs/concepts.md, Filtering and sorting: "You can replace it entirely with
`defaultCayenneExp`, which also drops the `franchiseId` clause"; the params'
JSDoc; decision by Andrew Angelle, GitHub andrewangelle, 2026-12-13: the
skater behavior, a custom expression drops the franchise, is the contract).

S2, the request: for every call, one GET to `en/team/summary`,
`en/skater/summary` or `en/goalie/<statsType>` (default `summary`), with
`isAggregate` the given flag (default false), `isGame` the given flag for
teams and false otherwise, `start` (default 0), `limit` (default 50 for
teams, 25 otherwise), `factCayenneExp` as given or its default
(`gamesPlayed>1` teams, `gamesPlayed>=1` skaters, empty for goalies), and
`sort` the given `sortExpr`, or the default when none or `[]` is given; and
it returns the response's `data`, or `[]` when the response has none (the
params' JSDoc; docs/concepts.md, Calling convention: "A stats API
method that unwraps `data` returns `[]` when the response has none").

A caller who breaks S1 gets rows from the wrong seasons or franchise, or a
400 from a dangling ` and `; S2, the wrong page or order.

The model builds the owed path and params from the parameters alone. The
team and skater default sorts are written out from their JSDoc. The goalie
default sort comes from the public `goalieStatsSorts`, which the driver
calls and records, as the filters oracle does with `defaultSortForReport`.
The driver calls the real methods through `createNHLClient` with a fetch
stub that records the URL and answers a fixed page, with or without `data`.

Limits: `Id` values are whole numbers and canonical digit strings, and a
franchise id is positive, because what `franchiseId: 0` should mean is not
decided.
*/
import {
  differs,
  type Observation,
  oracleProperty,
  pass,
  type Verdict,
} from '@tanstack/oracles';
import fc from 'fast-check';
import {
  createNHLClient,
  type GoalieReportType,
  goalieStatsSorts,
  type SortExpr,
} from '#src/index.mjs';

/**
 * -------------- HISTORIES: The inputs --------------
 *
 * One history is one call. `method` picks the summary method, and each
 * method has its own record, so a history never holds a parameter its
 * method doesn't take: teams have no franchiseId or statsType, only teams
 * have isGame, and only goalies may leave endSeason out. Null leaves a
 * parameter out. `withData` picks the stub's answer: the page, or an
 * envelope without `data`.
 *
 * The generators favor what the laws turn on: a franchise with and without
 * a custom cayenneExp, the empty custom cayenneExp, an omitted goalie
 * endSeason, an empty sortExpr, and every goalie report type.
 */

/** An `Id` as a caller writes it: a whole number or its digit string. */
type IdArg = number | string;

interface History {
  method: 'teamSummary' | 'skaterStatsSummary' | 'goalieStatsSummary';
  startSeason: IdArg;
  endSeason: IdArg | null;
  gameTypeId: number | null;
  franchiseId: IdArg | null;
  statsType: GoalieReportType | null;
  aggregate: boolean | null;
  isGame: boolean | null;
  sortExpr: SortExpr[] | null;
  start: number | null;
  limit: number | null;
  factCayenneExp: string | null;
  defaultCayenneExp: string | null;
  withData: boolean;
}

const SEASONS = [20202021, 20222023, 20232024];

const seasonArb: fc.Arbitrary<IdArg> = fc.oneof(
  fc.constantFrom(...SEASONS),
  fc.constantFrom(...SEASONS.map(String)),
);

const franchiseArb: fc.Arbitrary<IdArg | null> = fc.option(
  fc.oneof(fc.integer({ min: 1, max: 60 }), fc.constantFrom('6', '19', '38')),
  { nil: null },
);

// The report types listed in the GoalieStatsSummaryParams JSDoc.
const GOALIE_REPORTS: GoalieReportType[] = [
  'summary',
  'advanced',
  'bios',
  'daysrest',
  'penaltyShots',
  'savesByStrength',
  'shootout',
  'startedVsRelieved',
];

const common = {
  withData: fc.boolean(),
  startSeason: seasonArb,
  gameTypeId: fc.option(fc.constantFrom(1, 2, 3), { nil: null }),
  aggregate: fc.option(fc.boolean(), { nil: null }),
  sortExpr: fc.option(
    fc.array(
      fc.record({
        property: fc.constantFrom('points', 'wins', 'savePct'),
        direction: fc.constantFrom<'ASC' | 'DESC'>('ASC', 'DESC'),
      }),
      { maxLength: 2 },
    ),
    { nil: null },
  ),
  start: fc.option(fc.nat(500), { nil: null }),
  limit: fc.option(fc.constantFrom(-1, 1, 25, 50, 100), { nil: null }),
  factCayenneExp: fc.option(
    fc.constantFrom('gamesPlayed>=5', 'gamesPlayed>1', ''),
    { nil: null },
  ),
  defaultCayenneExp: fc.option(
    fc.constantFrom('gameTypeId=3', 'seasonId=20232024 and teamId=10', ''),
    { nil: null },
  ),
};

const historyArb: fc.Arbitrary<History> = fc.oneof(
  fc.record({
    ...common,
    method: fc.constant('teamSummary' as const),
    endSeason: seasonArb,
    franchiseId: fc.constant(null),
    statsType: fc.constant(null),
    isGame: fc.option(fc.boolean(), { nil: null }),
  }),
  fc.record({
    ...common,
    method: fc.constant('skaterStatsSummary' as const),
    endSeason: seasonArb,
    franchiseId: franchiseArb,
    statsType: fc.constant(null),
    isGame: fc.constant(null),
  }),
  fc.record({
    ...common,
    method: fc.constant('goalieStatsSummary' as const),
    endSeason: fc.option(seasonArb, { nil: null }),
    franchiseId: franchiseArb,
    statsType: fc.option(fc.constantFrom(...GOALIE_REPORTS), { nil: null }),
    isGame: fc.constant(null),
  }),
);

/**
 * -------------- MODEL: what should happen --------------
 *
 * model(history) restates the params' JSDoc and docs/concepts.md for one
 * call, without SDK code:
 *   cayenneExp (S1): the custom expression if one is given, else the
 *     generated one, with the franchise clause first when a franchise is
 *     given.
 *   the rest (S2): the path and every other param with its default filled
 *     in. `sort` null means the goalie report's default, which check reads
 *     from the recorded goalieStatsSorts.
 */

interface Expected {
  path: string;
  params: Record<string, string | null>;
  returned: unknown;
}

/** The fixed page the fetch stub answers, and its envelope without data. */
const PAGE = { data: [{ playerId: 8478402, wins: 1 }], total: 1 };
const NO_DATA = { total: 0 };

const SORT = {
  team: (aggregate: boolean): SortExpr[] => [
    { property: 'points', direction: 'DESC' },
    { property: 'wins', direction: 'DESC' },
    { property: aggregate ? 'franchiseId' : 'teamId', direction: 'ASC' },
  ],
  skater: [
    { property: 'points', direction: 'DESC' },
    { property: 'gamesPlayed', direction: 'ASC' },
    { property: 'playerId', direction: 'ASC' },
  ] as SortExpr[],
};

function model(history: History): Expected {
  const isTeam = history.method === 'teamSummary';
  const isGoalie = history.method === 'goalieStatsSummary';
  const aggregate = history.aggregate ?? false;

  const end = history.endSeason ?? history.startSeason;
  const seasons = `gameTypeId=${history.gameTypeId ?? 2} and seasonId<=${end} and seasonId>=${history.startSeason}`;
  const generated =
    history.franchiseId === null
      ? seasons
      : `franchiseId=${history.franchiseId} and ${seasons}`;

  const defaultSort = isTeam
    ? SORT.team(aggregate)
    : isGoalie
      ? null
      : SORT.skater;
  const sort = history.sortExpr?.length ? history.sortExpr : defaultSort;

  return {
    path: isTeam
      ? '/stats/rest/en/team/summary'
      : isGoalie
        ? `/stats/rest/en/goalie/${history.statsType ?? 'summary'}`
        : '/stats/rest/en/skater/summary',
    params: {
      isAggregate: String(aggregate),
      isGame: String(isTeam ? (history.isGame ?? false) : false),
      start: String(history.start ?? 0),
      limit: String(history.limit ?? (isTeam ? 50 : 25)),
      factCayenneExp:
        history.factCayenneExp ??
        (isTeam ? 'gamesPlayed>1' : isGoalie ? '' : 'gamesPlayed>=1'),
      sort: sort === null ? null : JSON.stringify(sort),
      cayenneExp: history.defaultCayenneExp ?? generated,
    },
    returned: history.withData ? PAGE.data : [],
  };
}

/**
 * -------------- DRIVER: what actually happens --------------
 *
 * driver makes the call through createNHLClient with a stub fetch that
 * records each URL and answers PAGE (or NO_DATA), then observes:
 *   goalieDefaultSort: goalieStatsSorts(report), for goalie calls only.
 *   sent: the request count, path and search params.
 *   returned: what the method returned.
 * A thrown error is recorded as an observation.
 */

/** Spreads the given parameters, leaving the null ones out. */
function given<Params extends Record<string, unknown>>(params: Params) {
  return Object.fromEntries(
    Object.entries(params).filter(([, value]) => value !== null),
  );
}

async function driver(
  history: History,
  observe: (checkpoint: string, value: unknown) => void,
): Promise<void> {
  try {
    const urls: string[] = [];
    const client = createNHLClient({
      fetch: (async (url: string) => {
        urls.push(String(url));
        return new Response(JSON.stringify(history.withData ? PAGE : NO_DATA));
      }) as typeof fetch,
    });

    const shared = given({
      startSeason: history.startSeason,
      endSeason: history.endSeason,
      gameTypeId: history.gameTypeId,
      sortExpr: history.sortExpr,
      start: history.start,
      limit: history.limit,
      factCayenneExp: history.factCayenneExp,
      defaultCayenneExp: history.defaultCayenneExp,
    }) as { startSeason: IdArg; endSeason: IdArg };

    let returned: unknown;
    if (history.method === 'teamSummary') {
      returned = await client.stats.teamSummary({
        ...shared,
        ...given({ isAggregate: history.aggregate, isGame: history.isGame }),
      });
    } else if (history.method === 'skaterStatsSummary') {
      returned = await client.stats.skaterStatsSummary({
        ...shared,
        ...given({
          aggregate: history.aggregate,
          franchiseId: history.franchiseId,
        }),
      });
    } else {
      returned = await client.stats.goalieStatsSummary({
        ...shared,
        ...given({
          aggregate: history.aggregate,
          franchiseId: history.franchiseId,
          statsType: history.statsType,
        }),
      });
      observe(
        'goalieDefaultSort',
        JSON.stringify(goalieStatsSorts(history.statsType ?? 'summary')),
      );
    }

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
 *   filterCheck (S1): the sent cayenneExp only.
 *   requestCheck (S2): one request, the path, every other param, and the
 *     returned rows.
 */
const LAW = {
  filter: 'S1 the cayenneExp is the custom one, or the generated one',
  request: 'S2 the request is what the parameters say',
};

interface SentObservation {
  requests: number;
  path: string;
  params: Record<string, string>;
}

function observed(trace: ReadonlyArray<Observation>, checkpoint: string) {
  return trace.find((observation) => observation.checkpoint === checkpoint)
    ?.value;
}

function filterCheck(
  _history: History,
  trace: ReadonlyArray<Observation>,
  expected: Expected,
): Verdict {
  const sent = observed(trace, 'sent') as SentObservation | undefined;
  return (
    differs(
      'sent',
      LAW.filter,
      sent ? sent.params.cayenneExp : observed(trace, 'error'),
      expected.params.cayenneExp,
    ) ?? pass
  );
}

function requestCheck(
  _history: History,
  trace: ReadonlyArray<Observation>,
  expected: Expected,
): Verdict {
  const sent = observed(trace, 'sent') as SentObservation | undefined;
  const { cayenneExp: _sentFilter, ...params } = sent?.params ?? {};
  const { cayenneExp: _owedFilter, ...owed } = expected.params;
  return (
    differs(
      'sent',
      LAW.request,
      sent
        ? { requests: sent.requests, path: sent.path, params }
        : observed(trace, 'error'),
      {
        requests: 1,
        path: expected.path,
        params: {
          ...owed,
          sort: owed.sort ?? observed(trace, 'goalieDefaultSort'),
        },
      },
    ) ??
    differs(
      'returned',
      LAW.request,
      observed(trace, 'returned'),
      expected.returned,
    ) ??
    pass
  );
}

/**
 * -------------- REACH: makes sure the hard cases get tested --------------
 *
 *   STATE: the cases the run must hit: a franchise with and without a custom
 *     cayenneExp, the empty custom cayenneExp, an omitted goalie endSeason
 *     behind a generated filter,
 *     an aggregated team default sort, an empty sortExpr, and a fully custom
 *     request.
 *   constructed: one hand-built history per state.
 */
const STATE = {
  franchise: 'a franchise and no custom cayenneExp',
  franchiseDropped: 'a franchise beside a custom cayenneExp',
  emptyCustom: "a custom cayenneExp of ''",
  goalieEnd: 'a generated goalie filter without endSeason',
  teamAggregate: 'an aggregated team call with the default sort',
  emptySort: 'an empty sortExpr',
  customRequest: 'a custom sort, aggregate, start, limit and fact filter',
  noData: 'a response without data',
} as const;

function reached(history: History): string[] {
  const states: string[] = [];
  if (history.franchiseId !== null && history.defaultCayenneExp === null) {
    states.push(STATE.franchise);
  }
  if (history.franchiseId !== null && history.defaultCayenneExp !== null) {
    states.push(STATE.franchiseDropped);
  }
  if (history.defaultCayenneExp === '') {
    states.push(STATE.emptyCustom);
  }
  if (
    history.method === 'goalieStatsSummary' &&
    history.endSeason === null &&
    history.defaultCayenneExp === null
  ) {
    states.push(STATE.goalieEnd);
  }
  if (
    history.method === 'teamSummary' &&
    history.aggregate === true &&
    !history.sortExpr?.length
  ) {
    states.push(STATE.teamAggregate);
  }
  if (history.sortExpr?.length === 0) {
    states.push(STATE.emptySort);
  }
  if (
    history.sortExpr?.length &&
    history.aggregate !== null &&
    history.start !== null &&
    history.limit !== null &&
    history.factCayenneExp !== null
  ) {
    states.push(STATE.customRequest);
  }
  if (!history.withData) {
    states.push(STATE.noData);
  }
  return states;
}

const SKATER: History = {
  method: 'skaterStatsSummary',
  startSeason: 20232024,
  endSeason: 20232024,
  gameTypeId: null,
  franchiseId: null,
  statsType: null,
  aggregate: null,
  isGame: null,
  sortExpr: null,
  start: null,
  limit: null,
  factCayenneExp: null,
  defaultCayenneExp: null,
  withData: true,
};

const constructed = [
  {
    name: 'a response without data',
    enters: [STATE.noData],
    build: (history: History): History => ({ ...history, withData: false }),
  },
  {
    name: 'skaters of one franchise',
    enters: [STATE.franchise],
    build: (): History => ({ ...SKATER, franchiseId: 19 }),
  },
  {
    name: 'goalies of a franchise with a custom cayenneExp',
    enters: [STATE.franchiseDropped],
    build: (): History => ({
      ...SKATER,
      method: 'goalieStatsSummary',
      endSeason: null,
      franchiseId: 6,
      defaultCayenneExp: 'gameTypeId=3',
    }),
  },
  {
    name: 'an empty custom cayenneExp with a franchise',
    enters: [STATE.emptyCustom, STATE.franchiseDropped],
    build: (history: History): History => ({
      ...history,
      method:
        history.method === 'teamSummary'
          ? 'skaterStatsSummary'
          : history.method,
      endSeason: history.endSeason ?? history.startSeason,
      isGame: null,
      franchiseId: 38,
      defaultCayenneExp: '',
    }),
  },
  {
    name: 'goalies of one season',
    enters: [STATE.goalieEnd],
    build: (): History => ({
      ...SKATER,
      method: 'goalieStatsSummary',
      startSeason: 20222023,
      endSeason: null,
    }),
  },
  {
    name: 'aggregated teams',
    enters: [STATE.teamAggregate],
    build: (): History => ({
      ...SKATER,
      method: 'teamSummary',
      endSeason: 20232024,
      startSeason: 20222023,
      aggregate: true,
    }),
  },
  {
    name: 'an empty sort',
    enters: [STATE.emptySort],
    build: (history: History): History => ({ ...history, sortExpr: [] }),
  },
  {
    name: 'a custom request',
    enters: [STATE.customRequest],
    build: (history: History): History => ({
      ...history,
      sortExpr: [{ property: 'wins', direction: 'ASC' }],
      aggregate: true,
      start: 50,
      limit: 100,
      factCayenneExp: 'gamesPlayed>=5',
    }),
  },
];

const histories = {
  arbitrary: historyArb,
  runs: 100,
  fixedSeeds: [20261213],
  states: Object.values(STATE),
  measured: [],
  constructed,
};

/** Replaces one sent param in a trace. */
function withParam(
  trace: ReadonlyArray<Observation>,
  name: string,
  edit: (value: string) => string,
): Observation[] {
  return trace.map((observation) => {
    if (observation.checkpoint !== 'sent') {
      return observation;
    }
    const sent = observation.value as SentObservation;
    return {
      ...observation,
      value: {
        ...sent,
        params: { ...sent.params, [name]: edit(sent.params[name]) },
      },
    };
  });
}

/**
 * -------------- PROPERTIES: One oracle property per law --------------
 *
 *   ┌───────────────────────┬─────┬──────────────────────────────────────┐
 *   │       Property        │ Law │     Calibration (deliberate bug)     │
 *   ├───────────────────────┼─────┼──────────────────────────────────────┤
 *   │ stats-summary-filter  │ S1  │ franchise kept with a custom filter  │
 *   ├───────────────────────┼─────┼──────────────────────────────────────┤
 *   │ stats-summary-request │ S2  │ aggregated teams sorted by teamId    │
 *   └───────────────────────┴─────┴──────────────────────────────────────┘
 */
oracleProperty({
  id: 'stats-summary-filter',
  law: {
    statement:
      'For every teamSummary, skaterStatsSummary and goalieStatsSummary call, cayenneExp is defaultCayenneExp exactly as given, empty included; otherwise "[franchiseId=<id> and ]gameTypeId=<g> and seasonId<=<end> and seasonId>=<start>", with the franchise clause only when franchiseId is given, g defaulting to 2, and a goalie end season defaulting to startSeason.',
    authority:
      'docs/concepts.md, Filtering and sorting; the TeamSummaryParams, SkaterStatsSummaryParams and GoalieStatsSummaryParams JSDoc; decision by Andrew Angelle (GitHub andrewangelle), 2026-12-13: a custom cayenneExp drops the franchise, as skaterStatsSummary does.',
    limits:
      'Id values are whole numbers and canonical digit strings; franchise ids are positive, since franchiseId 0 is not decided.',
  },
  owns: [
    'src/api/stats.mts#teamSummary',
    'src/api/stats.mts#skaterStatsSummary',
    'src/api/stats.mts#goalieStatsSummary',
  ],
  histories,
  model,
  reached,
  driver,
  check: filterCheck,
  calibrations: [
    {
      name: 'the franchise kept beside a custom cayenneExp',
      law: LAW.filter,
      history: {
        constructed: 'goalies of a franchise with a custom cayenneExp',
      },
      corrupt: (trace) =>
        withParam(trace, 'cayenneExp', (value) => `franchiseId=6 and ${value}`),
    },
  ],
});

oracleProperty({
  id: 'stats-summary-request',
  law: {
    statement:
      'For every summary call, one GET to en/team/summary, en/skater/summary or en/goalie/<statsType or summary>, with isAggregate (default false), isGame (teams only, default false), start (default 0), limit (default 50 teams, 25 otherwise), factCayenneExp as given or gamesPlayed>1 / gamesPlayed>=1 / empty, and sort = sortExpr, or the default when none or [] is given; it returns the response data, or [] when the response has none.',
    authority:
      'The TeamSummaryParams, SkaterStatsSummaryParams and GoalieStatsSummaryParams JSDoc; docs/concepts.md, Filtering and sorting and Calling convention; decision by Andrew Angelle (GitHub andrewangelle), 2026-12-13: the summaries return [] without data, like every stats API envelope.',
    limits:
      'The goalie default sort is taken from the public goalieStatsSorts, not checked against a table.',
  },
  owns: [
    'src/api/stats.mts#teamSummary',
    'src/api/stats.mts#skaterStatsSummary',
    'src/api/stats.mts#goalieStatsSummary',
  ],
  histories,
  model,
  reached,
  driver,
  check: requestCheck,
  calibrations: [
    {
      name: 'aggregated teams sorted by teamId',
      law: LAW.request,
      history: { constructed: 'aggregated teams' },
      corrupt: (trace) =>
        withParam(trace, 'sort', (value) =>
          value.replace('franchiseId', 'teamId'),
        ),
    },
  ],
});
