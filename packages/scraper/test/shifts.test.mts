import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { gunzipSync } from 'node:zlib';
import { calledUrls, mockFetch } from '@nhl-api-ts/sdk/test-utils/fetch-mock';
import { SHIFT_COLUMNS } from '#src/sources/shifts.mjs';
import { exists } from '#src/storage.mjs';
import { nhlApi, shifts } from './api.mts';
import { finishedSeason, tempDir, testScraper } from './harness.mts';

function shiftsUrl(gameId: number) {
  return `https://api.nhle.com/stats/rest/en/shiftcharts?cayenneExp=gameId=${gameId} and ((duration != '00:00' and typeCode = 517) or typeCode != 517 )&exclude=eventDetails`;
}

let storage: Awaited<ReturnType<typeof tempDir>>;

beforeEach(async () => {
  storage = await tempDir();
});

afterEach(async () => {
  mock.restoreAll();
  await storage.remove();
});

describe('shiftChartData.scrapeSeasons', () => {
  it('lists the season, then fetches shift charts', async () => {
    const fetchSpy = mockFetch(nhlApi({ seasons: [finishedSeason()] }));
    const { scraper, capture } = testScraper(storage.dir);

    const result = await scraper.shiftChartData.scrapeSeasons({
      firstSeason: '20152016',
      lastSeason: '20152016',
    });

    assert.deepEqual(calledUrls(fetchSpy).slice(3), [
      shiftsUrl(2015020001),
      shiftsUrl(2015020002),
      shiftsUrl(2015030111),
    ]);
    const stored = await readFile(
      join(storage.dir, 'shifts', '20152016', '2015020002.json.gz'),
    );
    const payload = JSON.parse(gunzipSync(stored).toString('utf8'));
    assert.equal(payload.data[0].gameId, 2015020002);
    assert.equal(
      capture.lines('stdout').at(-2),
      '[1/1] 20152016  done: 3 games (3 fetched, 0 already cached, 0 failed) in 0s',
    );
    assert.equal(result.seasons[0]?.fetched, 3);
  });
});

describe('shiftChartData.scrapeGames', () => {
  it('records an empty shift chart as a failure and caches nothing', async () => {
    mockFetch(nhlApi({ shiftChart: (gameId) => shifts(gameId, { data: [] }) }));
    const { scraper, capture } = testScraper(storage.dir);

    const result = await scraper.shiftChartData.scrapeGames({
      gameIds: ['2015020001'],
    });

    const failuresFile = join(storage.dir, 'shifts-failures.json');
    assert.deepEqual(result.failures, [
      { gameId: 2015020001, error: 'no shift data returned' },
    ]);
    assert.deepEqual(capture.lines('stderr'), [
      '[1/1] 20152016  game 2015020001 failed: no shift data returned',
      `1 games failed, see ${failuresFile}. Re-run to retry them.`,
    ]);
    assert.equal(
      await exists(
        join(storage.dir, 'shifts', '20152016', '2015020001.json.gz'),
      ),
      false,
    );
  });

  it('records a 404 without retrying', async () => {
    mockFetch(nhlApi({ shiftChart: () => ({ status: 404 }) }));
    const { scraper, sleeps } = testScraper(storage.dir);

    const result = await scraper.shiftChartData.scrapeGames({
      gameIds: ['2015020001'],
    });

    assert.equal(result.failures.length, 1);
    assert.deepEqual(sleeps, []);
  });

  it('writes csv with the fixed header', async () => {
    mockFetch(nhlApi());
    const { scraper } = testScraper(storage.dir, { format: 'csv' });

    await scraper.shiftChartData.scrapeGames({ gameIds: ['2015020001'] });

    const [header, firstRow] = (
      await readFile(
        join(storage.dir, 'shifts', '20152016', '2015020001.csv'),
        'utf8',
      )
    ).split('\n');
    assert.equal(header, SHIFT_COLUMNS.join(','));
    assert.match(firstRow ?? '', /^\d+,2015020001,/);
  });
});

describe('shiftChartData.retryFailures', () => {
  it('re-scrapes the recorded ids and deletes the file when they succeed', async () => {
    const failuresFile = join(storage.dir, 'shifts-failures.json');
    await writeFile(
      failuresFile,
      JSON.stringify([{ gameId: 2015020001, error: 'no shift data returned' }]),
    );
    const fetchSpy = mockFetch(nhlApi());
    const { scraper } = testScraper(storage.dir);

    const result = await scraper.shiftChartData.retryFailures();

    assert.deepEqual(calledUrls(fetchSpy), [shiftsUrl(2015020001)]);
    assert.equal(result.seasons[0]?.fetched, 1);
    assert.equal(await exists(failuresFile), false);
  });
});
