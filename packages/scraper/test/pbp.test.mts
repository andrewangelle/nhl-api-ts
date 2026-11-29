import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { calledUrls, mockFetch } from '@nhl-api-ts/sdk/test-utils/fetch-mock';
import { exists } from '#src/storage.mjs';
import { nhlApi, playByPlay } from './api.mts';
import {
  currentSeason,
  finishedSeason,
  tempDir,
  testScraper,
} from './harness.mts';

const RULES = 'https://api.nhle.com/stats/rest/en/season';
const WEB = 'https://api-web.nhle.com/v1/';
function pbpUrl(gameId: number) {
  return `${WEB}gamecenter/${gameId}/play-by-play`;
}

let storage: Awaited<ReturnType<typeof tempDir>>;

beforeEach(async () => {
  storage = await tempDir();
});

afterEach(async () => {
  mock.restoreAll();
  await storage.remove();
});

async function readJson(path: string) {
  return JSON.parse(await readFile(path, 'utf8'));
}

describe('pbp.scrapeSeasons', () => {
  it('lists the season from the weekly schedule and fetches its games', async () => {
    const fetchSpy = mockFetch(nhlApi({ seasons: [finishedSeason()] }));
    const { scraper, capture, sleeps } = testScraper(storage.dir);

    const result = await scraper.pbp.scrapeSeasons({ firstSeason: '20152016' });

    assert.deepEqual(calledUrls(fetchSpy), [
      RULES,
      `${WEB}schedule/2015-10-07`,
      `${WEB}schedule/2015-10-14`,
      pbpUrl(2015020001),
      pbpUrl(2015020002),
      pbpUrl(2015030111),
    ]);
    // every listed game type is cached; preseason is filtered afterwards
    assert.deepEqual(
      await readJson(join(storage.dir, 'game-ids', '20152016.json')),
      [2015010001, 2015020001, 2015020002, 2015030111],
    );
    const stored = await readFile(
      join(storage.dir, 'pbp', '20152016', '2015020001.json.gz'),
    );
    assert.equal(
      JSON.parse(gunzipSync(stored).toString('utf8')).id,
      2015020001,
    );

    assert.deepEqual(capture.lines('stdout'), [
      '[1/1] 20152016  listing games...',
      '[1/1] 20152016  3/3 (100%)  0.0 games/s  ETA --  failures: 0',
      '[1/1] 20152016  done: 3 games (3 fetched, 0 already cached, 0 failed) in 0s',
      'finished 1 season(s) in 0s',
    ]);
    assert.deepEqual(capture.lines('stderr'), []);
    assert.deepEqual(sleeps, [250, 250, 1000, 1000, 1000]);
    assert.deepEqual(result, {
      seasons: [
        {
          season: 20152016,
          total: 3,
          fetched: 3,
          skipped: 0,
          failed: 0,
          durationMs: 0,
        },
      ],
      failures: [],
      durationMs: 0,
    });
  });

  it('reads the cached game-id list on later runs', async () => {
    await mkdir(join(storage.dir, 'game-ids'), { recursive: true });
    await writeFile(
      join(storage.dir, 'game-ids', '20152016.json'),
      JSON.stringify([2015020007]),
    );
    const fetchSpy = mockFetch(nhlApi({ seasons: [finishedSeason()] }));
    const { scraper } = testScraper(storage.dir);

    await scraper.pbp.scrapeSeasons({ firstSeason: 20152016 });

    assert.deepEqual(calledUrls(fetchSpy), [RULES, pbpUrl(2015020007)]);
  });

  it('fetches every game with a pool of workers', async () => {
    const fetchSpy = mockFetch(nhlApi({ seasons: [finishedSeason()] }));
    const { scraper } = testScraper(storage.dir, { concurrency: 2 });

    const result = await scraper.pbp.scrapeSeasons({ firstSeason: '20152016' });

    // the workers' requests interleave, so only the set of URLs is fixed
    assert.deepEqual(calledUrls(fetchSpy).slice(3).sort(), [
      pbpUrl(2015020001),
      pbpUrl(2015020002),
      pbpUrl(2015030111),
    ]);
    assert.equal(result.seasons[0]?.fetched, 3);
  });

  it('honors gameTypes', async () => {
    const fetchSpy = mockFetch(nhlApi({ seasons: [finishedSeason()] }));
    const { scraper } = testScraper(storage.dir, { gameTypes: [1] });

    await scraper.pbp.scrapeSeasons({ firstSeason: '20152016' });

    assert.deepEqual(calledUrls(fetchSpy).slice(3), [pbpUrl(2015010001)]);
  });

  it("doesn't cache the game-id list of a season in progress", async () => {
    mockFetch(nhlApi({ seasons: [currentSeason()] }));
    const { scraper } = testScraper(storage.dir);

    const result = await scraper.pbp.scrapeSeasons({ firstSeason: '20262027' });

    assert.equal(result.seasons[0]?.total, 1);
    assert.equal(
      await exists(join(storage.dir, 'game-ids', '20262027.json')),
      false,
    );
  });

  it('skips seasons with no rules row', async () => {
    mockFetch(nhlApi({ seasons: [finishedSeason()] }));
    const { scraper, capture } = testScraper(storage.dir);

    const result = await scraper.pbp.scrapeSeasons({
      firstSeason: '20142015',
      lastSeason: '20152016',
    });

    assert.deepEqual(capture.lines('stderr'), [
      '[1/2] 20142015  no season info, skipping',
    ]);
    assert.deepEqual(
      result.seasons.map((season) => season.season),
      [20152016],
    );
    assert.equal(capture.lines('stdout').at(-1), 'finished 2 season(s) in 0s');
  });

  it('rejects when the season rules keep failing', async () => {
    mockFetch(() => ({ status: 503 }));
    const { scraper, sleeps } = testScraper(storage.dir);

    await assert.rejects(
      scraper.pbp.scrapeSeasons({ firstSeason: '20152016' }),
      { name: 'ServerErrorException' },
    );
    assert.deepEqual(sleeps, [2000, 4000, 8000, 16_000, 32_000]);
  });

  it('rejects invalid seasons with a RangeError', async () => {
    const { scraper } = testScraper(storage.dir);
    await assert.rejects(
      scraper.pbp.scrapeSeasons({ firstSeason: '20152017' }),
      RangeError,
    );
    await assert.rejects(
      scraper.pbp.scrapeSeasons({
        firstSeason: '20172018',
        lastSeason: '20152016',
      }),
      RangeError,
    );
  });
});

describe('pbp.scrapeGames', () => {
  it('groups ids by season with no season-rules or schedule requests', async () => {
    const fetchSpy = mockFetch(nhlApi());
    const { scraper, capture } = testScraper(storage.dir);

    const result = await scraper.pbp.scrapeGames({
      gameIds: ['2016020001', '2015020001', '2015020001'],
    });

    assert.deepEqual(calledUrls(fetchSpy), [
      pbpUrl(2015020001),
      pbpUrl(2016020001),
    ]);
    assert.deepEqual(capture.lines('stdout'), [
      '[1/2] 20152016  1/1 (100%)  0.0 games/s  ETA --  failures: 0',
      '[1/2] 20152016  done: 1 games (1 fetched, 0 already cached, 0 failed) in 0s',
      '[2/2] 20162017  1/1 (100%)  0.0 games/s  ETA --  failures: 0',
      '[2/2] 20162017  done: 1 games (1 fetched, 0 already cached, 0 failed) in 0s',
      'finished 2 season(s) in 0s',
    ]);
    assert.deepEqual(
      result.seasons.map(({ season, total }) => [season, total]),
      [
        [20152016, 1],
        [20162017, 1],
      ],
    );
  });

  it('skips games already on disk without a request', async () => {
    const fetchSpy = mockFetch(nhlApi());
    const { scraper, capture, sleeps } = testScraper(storage.dir);
    await scraper.pbp.scrapeGames({ gameIds: [2015020001] });
    fetchSpy.mock.resetCalls();
    sleeps.length = 0;

    const result = await scraper.pbp.scrapeGames({
      gameIds: [2015020001, 2015020002],
    });

    assert.deepEqual(calledUrls(fetchSpy), [pbpUrl(2015020002)]);
    assert.ok(
      capture
        .lines('stdout')
        .includes(
          '[1/1] 20152016  done: 2 games (1 fetched, 1 already cached, 0 failed) in 0s',
        ),
    );
    assert.deepEqual(result.seasons[0], {
      season: 20152016,
      total: 2,
      fetched: 1,
      skipped: 1,
      failed: 0,
      durationMs: 0,
    });
    // only the fetched game pauses
    assert.deepEqual(sleeps, [1000]);
  });

  it('resolves at once for no ids', async () => {
    const fetchSpy = mockFetch(nhlApi());
    const { scraper, capture } = testScraper(storage.dir);

    const result = await scraper.pbp.scrapeGames({ gameIds: [] });

    assert.deepEqual(calledUrls(fetchSpy), []);
    assert.deepEqual(result.seasons, []);
    assert.deepEqual(capture.lines('stdout'), ['finished 0 season(s) in 0s']);
  });

  it('records games that are not final', async () => {
    mockFetch(
      nhlApi({ pbp: (gameId) => playByPlay(gameId, { gameState: 'LIVE' }) }),
    );
    const { scraper, capture } = testScraper(storage.dir);

    const result = await scraper.pbp.scrapeGames({ gameIds: ['2015020001'] });

    const failuresFile = join(storage.dir, 'pbp-failures.json');
    assert.deepEqual(result.failures, [
      { gameId: 2015020001, error: 'game not final (LIVE)' },
    ]);
    assert.equal(result.failuresPath, failuresFile);
    assert.equal(result.seasons[0]?.failed, 1);
    assert.deepEqual(capture.lines('stderr'), [
      '[1/1] 20152016  game 2015020001 failed: game not final (LIVE)',
      `1 games failed, see ${failuresFile}. Re-run to retry them.`,
    ]);
    assert.ok(
      capture
        .lines('stdout')
        .includes(
          '[1/1] 20152016  done: 1 games (0 fetched, 0 already cached, 1 failed) in 0s',
        ),
    );
    assert.deepEqual(await readJson(failuresFile), result.failures);
    assert.equal(
      await exists(join(storage.dir, 'pbp', '20152016', '2015020001.json.gz')),
      false,
    );
  });

  it('rejects malformed game ids with a RangeError', async () => {
    const { scraper } = testScraper(storage.dir);
    await assert.rejects(
      scraper.pbp.scrapeGames({ gameIds: ['2015020001', '123'] }),
      RangeError,
    );
  });
});

describe('formats', () => {
  it('writes json, json.gz and csv side by side', async () => {
    mockFetch(nhlApi());
    const seasonDir = join(storage.dir, 'pbp', '20152016');

    await testScraper(storage.dir, { format: 'json' }).scraper.pbp.scrapeGames({
      gameIds: [2015020001],
    });
    assert.equal(
      (await readJson(join(seasonDir, '2015020001.json'))).id,
      2015020001,
    );

    await testScraper(storage.dir, {
      format: 'json.gz',
    }).scraper.pbp.scrapeGames({ gameIds: [2015020001] });
    const gz = await readFile(join(seasonDir, '2015020001.json.gz'));
    assert.equal(JSON.parse(gunzipSync(gz).toString('utf8')).id, 2015020001);

    // a different format is not a cache hit
    const csvRun = await testScraper(storage.dir, {
      format: 'csv',
    }).scraper.pbp.scrapeGames({ gameIds: [2015020001] });
    assert.equal(csvRun.seasons[0]?.fetched, 1);
    const [header, firstRow] = (
      await readFile(join(seasonDir, '2015020001.csv'), 'utf8')
    ).split('\n');
    assert.ok(
      header?.startsWith(
        'gameId,season,gameType,gameDate,awayTeamId,awayTeamAbbrev,homeTeamId,homeTeamAbbrev,eventId,sortOrder,',
      ),
    );
    assert.ok(firstRow?.startsWith('2015020001,'));
  });

  it('rejects an unknown format with a RangeError', () => {
    assert.throws(
      () =>
        testScraper(storage.dir, {
          format: 'xml' as unknown as 'json',
        }),
      RangeError,
    );
  });
});

describe('failures file', () => {
  function failuresFile() {
    return join(storage.dir, 'pbp-failures.json');
  }

  async function seedFailures(entries: { gameId: number; error: string }[]) {
    await mkdir(storage.dir, { recursive: true });
    await writeFile(failuresFile(), JSON.stringify(entries));
  }

  it('keeps unrelated entries and drops ids that now succeed', async () => {
    await seedFailures([
      { gameId: 2014020001, error: 'old' },
      { gameId: 2015020001, error: 'old' },
    ]);
    mockFetch(nhlApi());
    const { scraper } = testScraper(storage.dir);

    const result = await scraper.pbp.scrapeGames({ gameIds: [2015020001] });

    assert.deepEqual(result.failures, []);
    assert.equal(result.failuresPath, failuresFile());
    assert.deepEqual(await readJson(failuresFile()), [
      { gameId: 2014020001, error: 'old' },
    ]);
  });

  it('is deleted when nothing is left', async () => {
    await seedFailures([{ gameId: 2015020001, error: 'old' }]);
    mockFetch(nhlApi());
    const { scraper, capture } = testScraper(storage.dir);

    const result = await scraper.pbp.scrapeGames({ gameIds: [2015020001] });

    assert.equal(result.failuresPath, undefined);
    assert.equal(await exists(failuresFile()), false);
    assert.deepEqual(capture.lines('stderr'), []);
  });
});

describe('pbp.retryFailures', () => {
  function failuresFile() {
    return join(storage.dir, 'pbp-failures.json');
  }

  it('re-scrapes only the recorded ids', async () => {
    await writeFile(
      failuresFile(),
      JSON.stringify([
        { gameId: 2015020001, error: 'old' },
        { gameId: 2016020001, error: 'old' },
      ]),
    );
    const fetchSpy = mockFetch(
      nhlApi({
        pbp: (gameId) =>
          gameId === 2016020001
            ? playByPlay(gameId, { gameState: 'CRIT' })
            : playByPlay(gameId),
      }),
    );
    const { scraper } = testScraper(storage.dir);

    const result = await scraper.pbp.retryFailures();

    assert.deepEqual(calledUrls(fetchSpy), [
      pbpUrl(2015020001),
      pbpUrl(2016020001),
    ]);
    assert.deepEqual(await readJson(failuresFile()), [
      { gameId: 2016020001, error: 'game not final (CRIT)' },
    ]);
    assert.equal(result.failures.length, 1);
  });

  it('deletes the file when everything succeeds', async () => {
    await writeFile(
      failuresFile(),
      JSON.stringify([{ gameId: 2015020001, error: 'old' }]),
    );
    mockFetch(nhlApi());
    const { scraper } = testScraper(storage.dir);

    await scraper.pbp.retryFailures();

    assert.equal(await exists(failuresFile()), false);
  });

  it('does nothing without a failures file', async () => {
    const fetchSpy = mockFetch(nhlApi());
    const { scraper, capture } = testScraper(storage.dir);

    const result = await scraper.pbp.retryFailures();

    assert.deepEqual(calledUrls(fetchSpy), []);
    assert.deepEqual(capture.lines('stdout'), [
      `no failures recorded at ${failuresFile()}`,
    ]);
    assert.deepEqual(result, { seasons: [], failures: [], durationMs: 0 });
  });
});
