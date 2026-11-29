import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { calledUrls, mockFetch } from '@nhl-api-ts/sdk/test-utils/fetch-mock';
import { nhlApi } from './api.mts';
import { finishedSeason, tempDir, testScraper } from './harness.mts';

// The URL is the contract with the NHL API. If the SDK changes one, the fake
// API in test/api.mts would answer 404s; this fails loudly first.
const RULES = 'https://api.nhle.com/stats/rest/en/season';
const SCHEDULE = 'https://api-web.nhle.com/v1/schedule/';
const PBP = 'https://api-web.nhle.com/v1/gamecenter/2015020001/play-by-play';
const SHIFTS =
  "https://api.nhle.com/stats/rest/en/shiftcharts?cayenneExp=gameId=2015020001 and ((duration != '00:00' and typeCode = 517) or typeCode != 517 )&exclude=eventDetails";

let storage: Awaited<ReturnType<typeof tempDir>>;

beforeEach(async () => {
  storage = await tempDir();
});

afterEach(async () => {
  mock.restoreAll();
  await storage.remove();
});

describe('requested URLs', () => {
  for (const [name, gameUrl] of [
    ['pbp', PBP],
    ['shiftChartData', SHIFTS],
  ] as const) {
    it(`${name}.scrapeSeasons`, async () => {
      const fetchSpy = mockFetch(nhlApi({ seasons: [finishedSeason()] }));
      const { scraper } = testScraper(storage.dir, { gameTypes: [2] });

      await scraper[name].scrapeSeasons({ firstSeason: '20152016' });

      assert.deepEqual(calledUrls(fetchSpy), [
        RULES,
        `${SCHEDULE}2015-10-07`,
        `${SCHEDULE}2015-10-14`,
        gameUrl,
        gameUrl.replace('2015020001', '2015020002'),
      ]);
    });

    it(`${name}.scrapeGames`, async () => {
      const fetchSpy = mockFetch(nhlApi());
      const { scraper } = testScraper(storage.dir);

      await scraper[name].scrapeGames({ gameIds: ['2015020001'] });

      assert.deepEqual(calledUrls(fetchSpy), [gameUrl]);
    });
  }
});
