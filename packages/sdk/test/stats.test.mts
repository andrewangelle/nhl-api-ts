import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import {
  calledUrls,
  mockFetch,
  pathOf,
  queryOf,
} from '@nhl-api-ts/sdk/test-utils/fetch-mock';
import type {
  GoalieReportRows,
  GoalieReportType,
  SkaterReportRows,
  SkaterReportType,
} from '#src/index.mjs';
import {
  buildQuery,
  createNHLClient,
  filter,
  type NHLClient,
} from '#src/index.mjs';

afterEach(() => mock.restoreAll());

const STATS = 'https://api.nhle.com/stats/rest/';

describe('Stats', () => {
  it('gametypesPerSeasonDirectoryByTeam', async () => {
    const fetchSpy = mockFetch(() => ({ body: [] }));
    await createNHLClient().stats.gametypesPerSeasonDirectoryByTeam({
      teamAbbr: 'BUF',
    });
    assert.deepEqual(calledUrls(fetchSpy), [
      'https://api-web.nhle.com/v1/club-stats-season/BUF',
    ]);
  });

  it('playerCareerStats', async () => {
    const fetchSpy = mockFetch();
    await createNHLClient().stats.playerCareerStats({ playerId: 8481528 });
    assert.deepEqual(calledUrls(fetchSpy), [
      'https://api-web.nhle.com/v1/player/8481528/landing',
    ]);
  });

  for (const gameType of [2, 3]) {
    it(`playerGameLog (gameType ${gameType})`, async () => {
      const fetchSpy = mockFetch(() => ({
        body: { gameLog: [{ gameId: 1 }] },
      }));
      const log = await createNHLClient().stats.playerGameLog({
        playerId: '8481528',
        seasonId: '20232024',
        gameType,
      });
      assert.deepEqual(log, [{ gameId: 1 }]);
      assert.deepEqual(calledUrls(fetchSpy), [
        `https://api-web.nhle.com/v1/player/8481528/game-log/20232024/${gameType}`,
      ]);
    });
  }

  it('playerGameLog defaults to now', async () => {
    const fetchSpy = mockFetch(() => ({ body: { gameLog: [] } }));
    await createNHLClient().stats.playerGameLog({
      playerId: 8481528,
      gameType: 3,
    });
    assert.deepEqual(calledUrls(fetchSpy), [
      'https://api-web.nhle.com/v1/player/8481528/game-log/now',
    ]);
  });

  it('playerGameLog defaults gameType to 2', async () => {
    const fetchSpy = mockFetch(() => ({ body: { gameLog: [] } }));
    await createNHLClient().stats.playerGameLog({
      playerId: 8481528,
      seasonId: 20232024,
    });
    assert.deepEqual(calledUrls(fetchSpy), [
      'https://api-web.nhle.com/v1/player/8481528/game-log/20232024/2',
    ]);
  });

  for (const kind of ['skater', 'goalie'] as const) {
    const method = `${kind}StatsLeaders` as const;

    it(`${method} defaults to current`, async () => {
      const fetchSpy = mockFetch();
      await createNHLClient().stats[method]({ gameType: 3 });
      assert.deepEqual(calledUrls(fetchSpy), [
        `https://api-web.nhle.com/v1/${kind}-stats-leaders/current`,
      ]);
    });

    it(`${method} with season, categories and limit`, async () => {
      const fetchSpy = mockFetch();
      await createNHLClient().stats[method]({
        season: '20232024',
        gameType: 3,
        categories: ['goals', 'wins'],
        limit: -1,
      });
      const [url] = calledUrls(fetchSpy);
      assert.equal(
        pathOf(url),
        `https://api-web.nhle.com/v1/${kind}-stats-leaders/20232024/3`,
      );
      assert.deepEqual(queryOf(url), { categories: 'goals,wins', limit: '-1' });
    });

    it(`${method} omits empty categories`, async () => {
      const fetchSpy = mockFetch();
      await createNHLClient().stats[method]({
        season: 20232024,
        categories: [],
      });
      assert.deepEqual(calledUrls(fetchSpy), [
        `https://api-web.nhle.com/v1/${kind}-stats-leaders/20232024/2`,
      ]);
    });
  }

  it('clubStats defaults to now', async () => {
    const fetchSpy = mockFetch();
    await createNHLClient().stats.clubStats({ teamAbbr: 'TOR' });
    assert.deepEqual(calledUrls(fetchSpy), [
      'https://api-web.nhle.com/v1/club-stats/TOR/now',
    ]);
  });

  it('clubStats with season and gameType', async () => {
    const fetchSpy = mockFetch();
    await createNHLClient().stats.clubStats({
      teamAbbr: 'TOR',
      season: '20232024',
      gameType: 3,
    });
    assert.deepEqual(calledUrls(fetchSpy), [
      'https://api-web.nhle.com/v1/club-stats/TOR/20232024/3',
    ]);
  });

  it('teamSummary single year', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [{ teamId: 1 }] } }));
    const data = await createNHLClient().stats.teamSummary({
      startSeason: '20232024',
      endSeason: '20232024',
    });
    assert.deepEqual(data, [{ teamId: 1 }]);
    const [url] = calledUrls(fetchSpy);
    assert.equal(pathOf(url), `${STATS}en/team/summary`);
    assert.deepEqual(queryOf(url), {
      isAggregate: 'false',
      isGame: 'false',
      limit: '50',
      start: '0',
      factCayenneExp: 'gamesPlayed>=1',
      sort: '[{"property":"points","direction":"DESC"},{"property":"wins","direction":"DESC"},{"property":"teamId","direction":"ASC"}]',
      cayenneExp: 'gameTypeId=2 and seasonId<=20232024 and seasonId>=20232024',
    });
  });

  it('teamSummary sorts aggregated rows by franchiseId, which they have instead of teamId', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [] } }));
    await createNHLClient().stats.teamSummary({
      startSeason: '20222023',
      endSeason: '20232024',
      isAggregate: true,
    });
    assert.equal(
      queryOf(calledUrls(fetchSpy)[0]).sort,
      '[{"property":"points","direction":"DESC"},{"property":"wins","direction":"DESC"},{"property":"franchiseId","direction":"ASC"}]',
    );
  });

  it('teamSummary year range playoffs', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [] } }));
    await createNHLClient().stats.teamSummary({
      startSeason: '20182019',
      endSeason: '20222023',
      gameTypeId: 3,
    });
    assert.equal(
      queryOf(calledUrls(fetchSpy)[0]).cayenneExp,
      'gameTypeId=3 and seasonId<=20222023 and seasonId>=20182019',
    );
  });

  it('skaterStatsSummary', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [] } }));
    await createNHLClient().stats.skaterStatsSummary({
      startSeason: '20232024',
      endSeason: '20232024',
    });
    const [url] = calledUrls(fetchSpy);
    assert.equal(pathOf(url), `${STATS}en/skater/summary`);
    assert.deepEqual(queryOf(url), {
      isAggregate: 'false',
      isGame: 'false',
      limit: '25',
      start: '0',
      factCayenneExp: 'gamesPlayed>=1',
      sort: '[{"property":"points","direction":"DESC"},{"property":"gamesPlayed","direction":"ASC"},{"property":"playerId","direction":"ASC"}]',
      cayenneExp: 'gameTypeId=2 and seasonId<=20232024 and seasonId>=20232024',
    });
  });

  it('skaterStatsSummary with franchise', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [] } }));
    await createNHLClient().stats.skaterStatsSummary({
      startSeason: '20232024',
      endSeason: '20232024',
      franchiseId: 19,
    });
    assert.equal(
      queryOf(calledUrls(fetchSpy)[0]).cayenneExp,
      'franchiseId=19 and gameTypeId=2 and seasonId<=20232024 and seasonId>=20232024',
    );
  });

  it('skaterStatsWithQueryContext uses the report default sort', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [], total: 0 } }));
    const context = buildQuery([
      filter.franchise(5),
      filter.season('20232024', '20232024'),
    ]);
    const result = await createNHLClient().stats.skaterStatsWithQueryContext({
      queryContext: context,
      reportType: 'realtime',
      aggregate: true,
    });
    assert.deepEqual(result, { data: [], total: 0 });
    const [url] = calledUrls(fetchSpy);
    assert.equal(pathOf(url), `${STATS}en/skater/realtime`);
    assert.deepEqual(queryOf(url), {
      isAggregate: 'true',
      isGame: 'false',
      start: '0',
      limit: '25',
      factCayenneExp: 'gamesPlayed>=1',
      sort: '[{"property":"hits","direction":"DESC"},{"property":"playerId","direction":"ASC"}]',
      cayenneExp:
        'franchiseId=5 and seasonId >= 20232024 and seasonId <= 20232024',
    });
  });

  it('goalieStatsSummary defaults', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [{ playerId: 1 }] } }));
    const data = await createNHLClient().stats.goalieStatsSummary({
      startSeason: '20232024',
    });
    assert.deepEqual(data, [{ playerId: 1 }]);
    const [url] = calledUrls(fetchSpy);
    assert.equal(pathOf(url), `${STATS}en/goalie/summary`);
    assert.deepEqual(queryOf(url), {
      isAggregate: 'false',
      isGame: 'false',
      start: '0',
      limit: '25',
      factCayenneExp: '',
      sort: '[{"property":"wins","direction":"DESC"},{"property":"gamesPlayed","direction":"ASC"},{"property":"playerId","direction":"ASC"}]',
      cayenneExp: 'gameTypeId=2 and seasonId<=20232024 and seasonId>=20232024',
    });
  });

  it('goalieStatsSummary uses a custom cayenneExp as given, without the franchise', async () => {
    const fetchSpy = mockFetch(() => ({ body: {} }));
    const data = await createNHLClient().stats.goalieStatsSummary({
      startSeason: '20222023',
      endSeason: '20232024',
      // @ts-expect-error unknown report names are rejected at compile time
      statsType: 'unknownReport',
      franchiseId: 6,
      defaultCayenneExp: 'gameTypeId=3',
    });
    assert.deepEqual(data, []);
    const query = queryOf(calledUrls(fetchSpy)[0]);
    assert.equal(query.cayenneExp, 'gameTypeId=3');
    assert.equal(
      query.sort,
      '[{"property":"wins","direction":"DESC"},{"property":"gamesPlayed","direction":"ASC"},{"property":"playerId","direction":"ASC"}]',
    );
  });

  it('goalieStatsSummary with franchise, season range and options', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [] } }));
    await createNHLClient().stats.goalieStatsSummary({
      startSeason: '20222023',
      endSeason: '20232024',
      statsType: 'advanced',
      gameTypeId: 3,
      franchiseId: 6,
      aggregate: true,
      sortExpr: [{ property: 'savePct', direction: 'DESC' }],
      start: 50,
      limit: 10,
      factCayenneExp: 'gamesPlayed>=5',
    });
    const [url] = calledUrls(fetchSpy);
    assert.equal(pathOf(url), `${STATS}en/goalie/advanced`);
    assert.deepEqual(queryOf(url), {
      isAggregate: 'true',
      isGame: 'false',
      start: '50',
      limit: '10',
      factCayenneExp: 'gamesPlayed>=5',
      sort: '[{"property":"savePct","direction":"DESC"}]',
      cayenneExp:
        'franchiseId=6 and gameTypeId=3 and seasonId<=20232024 and seasonId>=20222023',
    });
  });

  it('goalieStatsSummary uses the report default sort for an empty sortExpr', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [] } }));
    await createNHLClient().stats.goalieStatsSummary({
      startSeason: '20232024',
      sortExpr: [],
    });
    assert.equal(
      queryOf(calledUrls(fetchSpy)[0]).sort,
      '[{"property":"wins","direction":"DESC"},{"property":"gamesPlayed","direction":"ASC"},{"property":"playerId","direction":"ASC"}]',
    );
  });

  it('teamSummary with a custom cayenneExp, sort and paging', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [] } }));
    await createNHLClient().stats.teamSummary({
      startSeason: '20232024',
      endSeason: '20232024',
      isGame: true,
      sortExpr: [{ property: 'goalsFor', direction: 'DESC' }],
      start: 50,
      limit: 10,
      factCayenneExp: 'gamesPlayed>=1',
      defaultCayenneExp: 'teamId=10',
    });
    assert.deepEqual(queryOf(calledUrls(fetchSpy)[0]), {
      isAggregate: 'false',
      isGame: 'true',
      start: '50',
      limit: '10',
      factCayenneExp: 'gamesPlayed>=1',
      sort: '[{"property":"goalsFor","direction":"DESC"}]',
      cayenneExp: 'teamId=10',
    });
  });

  it('skaterStatsSummary uses a custom cayenneExp as given, without the franchise', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [] } }));
    await createNHLClient().stats.skaterStatsSummary({
      startSeason: '20232024',
      endSeason: '20232024',
      franchiseId: 19,
      aggregate: true,
      sortExpr: [{ property: 'goals', direction: 'DESC' }],
      start: 25,
      limit: 100,
      factCayenneExp: 'gamesPlayed>=10',
      defaultCayenneExp: 'gameTypeId=3',
    });
    assert.deepEqual(queryOf(calledUrls(fetchSpy)[0]), {
      isAggregate: 'true',
      isGame: 'false',
      start: '25',
      limit: '100',
      factCayenneExp: 'gamesPlayed>=10',
      sort: '[{"property":"goals","direction":"DESC"}]',
      cayenneExp: 'gameTypeId=3',
    });
  });

  const bodyCases: [string, (client: NHLClient) => Promise<unknown>][] = [
    [
      'gametypesPerSeasonDirectoryByTeam',
      (client) =>
        client.stats.gametypesPerSeasonDirectoryByTeam({ teamAbbr: 'BUF' }),
    ],
    [
      'playerCareerStats',
      (client) => client.stats.playerCareerStats({ playerId: 8481528 }),
    ],
    ['skaterStatsLeaders', (client) => client.stats.skaterStatsLeaders()],
    ['goalieStatsLeaders', (client) => client.stats.goalieStatsLeaders()],
    ['clubStats', (client) => client.stats.clubStats({ teamAbbr: 'TOR' })],
  ];

  for (const [name, call] of bodyCases) {
    it(`${name} returns the response body`, async () => {
      const body = { marker: name };
      mockFetch(() => ({ body }));
      assert.deepEqual(await call(createNHLClient()), body);
    });
  }
});

// Compile-time checks (`tsc -p test`). They live here, not in test/types/,
// because that program augments the registries on purpose.

type Equals<Left, Right> = [Left] extends [Right]
  ? [Right] extends [Left]
    ? true
    : false
  : false;
function assertType<Value extends true>(): Value | undefined {
  return undefined;
}

// The row registries and the default-sort tables list the same reports.
assertType<Equals<keyof SkaterReportRows, SkaterReportType>>();
assertType<Equals<keyof GoalieReportRows, GoalieReportType>>();

describe('skaterStatsWithQueryContext fact filter', () => {
  it('drops the default fact filter for reports without gamesPlayed', async () => {
    const fetchSpy = mockFetch(() => ({ body: { data: [], total: 0 } }));
    const client = createNHLClient();
    for (const reportType of ['shootout', 'penaltyShots'] as const) {
      await client.stats.skaterStatsWithQueryContext({
        queryContext: buildQuery([]),
        reportType,
      });
    }
    await client.stats.skaterStatsWithQueryContext({
      queryContext: buildQuery([], 'shootoutGamesPlayed>=1'),
      reportType: 'shootout',
    });
    await client.stats.skaterStatsWithQueryContext({
      queryContext: buildQuery([]),
      reportType: 'realtime',
    });
    assert.deepEqual(
      calledUrls(fetchSpy).map((url) => queryOf(url).factCayenneExp),
      ['', '', 'shootoutGamesPlayed>=1', 'gamesPlayed>=1'],
    );
  });
});

describe('Stats response types', () => {
  it('reportType selects the row type', async () => {
    mockFetch(() => ({ body: { data: [], total: 0 } }));
    const client = createNHLClient();
    const queryContext = buildQuery([filter.season('20232024', '20232024')]);

    const bios = await client.stats.skaterStatsWithQueryContext({
      queryContext,
      reportType: 'bios',
    });
    assertType<
      Equals<(typeof bios)['data'][number], SkaterReportRows['bios']>
    >();

    const summary = await client.stats.goalieStatsSummary({
      startSeason: '20232024',
    });
    assertType<Equals<(typeof summary)[number], GoalieReportRows['summary']>>();

    const advanced = await client.stats.goalieStatsSummary({
      startSeason: '20232024',
      statsType: 'advanced',
    });
    assertType<
      Equals<(typeof advanced)[number], GoalieReportRows['advanced']>
    >();
  });

  it('rejects mismatched parameters', async () => {
    mockFetch();
    const client = createNHLClient();
    const queryContext = buildQuery([]);

    await client.stats.skaterStatsWithQueryContext({
      queryContext,
      // @ts-expect-error unknown report types are rejected
      reportType: 'not-a-report',
    });
    await client.stats.skaterStatsWithQueryContext({
      // @ts-expect-error queryContext must be a QueryContext
      queryContext: 'gamesPlayed>1',
      reportType: 'summary',
    });
    await client.stats.goalieStatsSummary({
      // @ts-expect-error startSeason is an Id
      startSeason: true,
    });
  });
});

describe('Stats: stats API leaders and milestones', () => {
  const cases: [string, (client: NHLClient) => Promise<unknown>, string][] = [
    [
      'skaterLeaders with season',
      (client) =>
        client.stats.skaterLeaders({
          attribute: 'goals',
          season: 20232024,
        }),
      'en/leaders/skaters/goals?cayenneExp=season%3D20232024+and+gameType%3D2',
    ],
    [
      'goalieLeaders with season and gameType',
      (client) =>
        client.stats.goalieLeaders({
          attribute: 'savePctg',
          season: '20232024',
          gameType: 3,
        }),
      'en/leaders/goalies/savePctg?cayenneExp=season%3D20232024+and+gameType%3D3',
    ],
    [
      'skaterMilestones',
      (client) => client.stats.skaterMilestones(),
      'en/milestones/skaters',
    ],
    [
      'goalieMilestones',
      (client) => client.stats.goalieMilestones(),
      'en/milestones/goalies',
    ],
  ];

  for (const [name, call, resource] of cases) {
    it(name, async () => {
      const fetchSpy = mockFetch();
      await call(createNHLClient());
      assert.deepEqual(calledUrls(fetchSpy), [`${STATS}${resource}`]);
    });
  }

  const missingSeasons: [string, unknown][] = [
    ['omitted', undefined],
    ['null', null],
    ['empty', ''],
  ];

  for (const [label, season] of missingSeasons) {
    it(`leaders reject a ${label} season before any request`, async () => {
      const fetchSpy = mockFetch();
      const client = createNHLClient();
      const params = { season } as unknown as { season: number };
      await assert.rejects(
        client.stats.skaterLeaders({ attribute: 'points', ...params }),
        RangeError,
      );
      await assert.rejects(
        client.stats.goalieLeaders({ attribute: 'gaa', ...params }),
        RangeError,
      );
      assert.deepEqual(calledUrls(fetchSpy), []);
    });
  }

  it('leaders reject mismatched parameters at compile time', async () => {
    mockFetch();
    const client = createNHLClient();
    await assert.rejects(
      // @ts-expect-error season is required
      client.stats.skaterLeaders({ attribute: 'points' }),
      RangeError,
    );
    await client.stats.goalieLeaders({
      // @ts-expect-error the API no longer ranks goalies by timeOnIce
      attribute: 'timeOnIce',
      season: 20232024,
    });
  });

  const unwrapCases: [string, (client: NHLClient) => Promise<unknown>][] = [
    [
      'skaterLeaders',
      (client) =>
        client.stats.skaterLeaders({ attribute: 'points', season: 20232024 }),
    ],
    [
      'goalieLeaders',
      (client) =>
        client.stats.goalieLeaders({ attribute: 'gaa', season: 20232024 }),
    ],
    ['skaterMilestones', (client) => client.stats.skaterMilestones()],
    ['goalieMilestones', (client) => client.stats.goalieMilestones()],
  ];

  for (const [name, call] of unwrapCases) {
    it(`${name} unwraps data`, async () => {
      const row = { marker: name };
      mockFetch(() => ({ body: { data: [row], total: 1 } }));
      assert.deepEqual(await call(createNHLClient()), [row]);
    });
  }

  it('goalieMilestones returns [] without data', async () => {
    mockFetch();
    assert.deepEqual(await createNHLClient().stats.goalieMilestones(), []);
  });

  const summaryCases: [string, (client: NHLClient) => Promise<unknown>][] = [
    [
      'teamSummary',
      (client) =>
        client.stats.teamSummary({
          startSeason: 20232024,
          endSeason: 20232024,
        }),
    ],
    [
      'skaterStatsSummary',
      (client) =>
        client.stats.skaterStatsSummary({
          startSeason: 20232024,
          endSeason: 20232024,
        }),
    ],
    [
      'goalieStatsSummary',
      (client) => client.stats.goalieStatsSummary({ startSeason: 20232024 }),
    ],
  ];

  for (const [name, call] of summaryCases) {
    it(`${name} returns [] without data`, async () => {
      mockFetch(() => ({ body: { total: 0 } }));
      assert.deepEqual(await call(createNHLClient()), []);
    });
  }
});
