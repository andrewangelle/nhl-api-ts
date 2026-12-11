import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import type { ScraperOptions } from '@nhl-api-ts/scraper';
import {
  type FakeSeason,
  nhlApi,
  scheduleGame,
  shifts,
  week,
} from '@nhl-api-ts/scraper/test-utils/api';
import { createScraperWithDeps } from '@nhl-api-ts/scraper/testing';
import {
  calledUrls,
  mockFetch,
  type Responder,
} from '@nhl-api-ts/sdk/test-utils/fetch-mock';
import { runCli } from '#src/entry.mjs';

const RULES = 'https://api.nhle.com/stats/rest/en/season';
const WEB = 'https://api-web.nhle.com/v1/';

function shiftsUrl(gameId: number) {
  return `https://api.nhle.com/stats/rest/en/shiftcharts?cayenneExp=gameId=${gameId} and ((duration != '00:00' and typeCode = 517) or typeCode != 517 )&exclude=eventDetails`;
}

function season20152016(): FakeSeason {
  return {
    season: 20152016,
    startDate: '2015-10-07',
    endDate: '2016-06-15',
    weeks: [
      week('2015-10-07', '2016-06-20', [
        scheduleGame(2015020001),
        scheduleGame(2015020002),
      ]),
    ],
  };
}

let storage: string;

beforeEach(async () => {
  storage = await mkdtemp(join(tmpdir(), 'cli-scrape-'));
});

afterEach(async () => {
  mock.restoreAll();
  await rm(storage, { recursive: true, force: true });
});

async function run(argv: string[], responder: Responder = nhlApi()) {
  const fetchMock = mockFetch(responder);
  const out: string[] = [];
  const err: string[] = [];
  const options: ScraperOptions[] = [];
  const code = await runCli(argv, {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    createScraper: (scraperOptions) => {
      options.push(scraperOptions);
      // one worker keeps the request order, and so the URL assertions, deterministic
      return createScraperWithDeps(
        {
          concurrency: 1,
          ...scraperOptions,
          logger: {
            isTTY: false,
            write: () => {},
            log: (line) => out.push(line),
            warn: (line) => err.push(line),
          },
        },
        {
          sleep: async () => {},
          now: () => Date.parse('2026-11-29T12:00:00Z'),
        },
      );
    },
  });
  return {
    code,
    stdout: out.join('\n'),
    stderr: err.join('\n'),
    urls: calledUrls(fetchMock),
    options,
  };
}

describe('scrape', () => {
  it('accepts every value form of --seasons and --games', async () => {
    const seasonForms = [
      ['--seasons=20152016', '20172018'],
      ['--seasons', '20152016', '20172018'],
      ['--seasons=20152016,20172018'],
      ['--seasons', '20152016,20172018'],
    ];
    for (const form of seasonForms) {
      const result = await run([
        'scrape',
        'pbp',
        ...form,
        '--out-dir',
        storage,
      ]);
      assert.equal(result.code, 0, form.join(' '));
      // three seasons in range; the fake API has no rules for them
      assert.deepEqual(result.urls, [RULES]);
      assert.equal(result.stdout, 'finished 3 season(s) in 0s');
      mock.restoreAll();
    }

    const gameForms = [
      ['--games=2015020001', '2016020001'],
      ['--games', '2015020001', '2016020001'],
      ['--games=2015020001,2016020001'],
      ['--games', '2015020001,2016020001'],
    ];
    for (const form of gameForms) {
      const result = await run([
        'scrape',
        'pbp',
        ...form,
        '--out-dir',
        join(storage, String(gameForms.indexOf(form))),
      ]);
      assert.equal(result.code, 0, form.join(' '));
      assert.deepEqual(result.urls, [
        `${WEB}gamecenter/2015020001/play-by-play`,
        `${WEB}gamecenter/2016020001/play-by-play`,
      ]);
      mock.restoreAll();
    }
  });

  it('scrapes one play-by-play game', async () => {
    const result = await run([
      'scrape',
      'pbp',
      '--games',
      '2015020001',
      '--out-dir',
      storage,
    ]);

    assert.equal(result.code, 0);
    assert.deepEqual(result.urls, [`${WEB}gamecenter/2015020001/play-by-play`]);
    assert.deepEqual(await readdir(join(storage, 'pbp', '20152016')), [
      '2015020001.json.gz',
    ]);
    assert.ok(
      result.stdout.includes(
        '[1/1] 20152016  done: 1 games (1 fetched, 0 already cached, 0 failed) in 0s',
      ),
    );
    assert.ok(result.stdout.includes('finished 1 season(s) in 0s'));
    assert.equal(result.stderr, '');
  });

  it('runs when global flags come before scrape', async () => {
    const result = await run([
      '--out-dir',
      storage,
      'scrape',
      'pbp',
      '--games',
      '2015020001',
    ]);

    assert.equal(result.code, 0);
    assert.equal(result.options[0]?.outDir, storage);
    assert.equal(result.urls.length, 1);
  });

  it('scrapes a season of shift charts as csv', async () => {
    const result = await run(
      [
        'scrape',
        'shift-chart-data',
        '--seasons',
        '20152016',
        '--out-dir',
        storage,
        '--format',
        'csv',
      ],
      nhlApi({ seasons: [season20152016()] }),
    );

    assert.equal(result.code, 0);
    assert.deepEqual(result.urls, [
      RULES,
      `${WEB}schedule/2015-10-07`,
      shiftsUrl(2015020001),
      shiftsUrl(2015020002),
    ]);
    assert.deepEqual(await readdir(join(storage, 'shifts', '20152016')), [
      '2015020001.csv',
      '2015020002.csv',
    ]);
  });

  it('passes the scraper options through', async () => {
    const result = await run([
      'scrape',
      'pbp',
      '--games',
      '2015020001',
      '--out-dir',
      storage,
      '--format',
      'json',
      '--concurrency',
      '3',
      '--request-delay-ms',
      '0',
      '--game-types',
      '2,3',
      '--timeout',
      '12',
      '--debug',
    ]);

    assert.equal(result.code, 0);
    assert.deepEqual(result.options, [
      {
        outDir: storage,
        format: 'json',
        concurrency: 3,
        requestDelayMs: 0,
        gameTypes: [2, 3],
        timeout: 12,
        debug: true,
      },
    ]);
  });

  it('exits 0 when a game fails, then retries it', async () => {
    const failing = await run(
      [
        'scrape',
        'shift-chart-data',
        '--games',
        '2015020001',
        '--out-dir',
        storage,
      ],
      nhlApi({ shiftChart: (gameId) => shifts(gameId, { data: [] }) }),
    );

    const failuresFile = join(storage, 'shifts-failures.json');
    assert.equal(failing.code, 0);
    assert.ok(
      failing.stderr.includes('game 2015020001 failed: no shift data returned'),
    );
    assert.ok(
      failing.stderr.includes(
        `1 games failed, see ${failuresFile}. Re-run to retry them.`,
      ),
    );
    mock.restoreAll();

    const retried = await run([
      'scrape',
      'shift-chart-data',
      '--retry-failures',
      '--out-dir',
      storage,
    ]);

    assert.equal(retried.code, 0);
    assert.deepEqual(retried.urls, [shiftsUrl(2015020001)]);
    assert.ok(!(await readdir(storage)).includes('shifts-failures.json'));
  });

  it('reports when there is nothing to retry', async () => {
    const result = await run([
      'scrape',
      'pbp',
      '--retry-failures',
      '--out-dir',
      storage,
    ]);

    assert.equal(result.code, 0);
    assert.deepEqual(result.urls, []);
    assert.equal(
      result.stdout,
      `no failures recorded at ${join(storage, 'pbp-failures.json')}`,
    );
  });

  it('exits 1 when listing the season fails', async () => {
    const rules = await run(
      ['scrape', 'pbp', '--seasons', '20152016', '--out-dir', storage],
      () => ({ status: 503 }),
    );
    assert.equal(rules.code, 1);
    assert.match(rules.stderr, /error: .*\(HTTP 503\)/);
    mock.restoreAll();

    const schedule = await run(
      ['scrape', 'pbp', '--seasons', '20152016', '--out-dir', storage],
      (url) =>
        url.includes('/schedule/')
          ? { status: 500 }
          : nhlApi({ seasons: [season20152016()] })(url),
    );
    assert.equal(schedule.code, 1);
    assert.match(schedule.stderr, /error: .*\(HTTP 500\)/);
  });

  it('exits 2 on usage errors', async () => {
    const cases = [
      ['scrape', 'boxscore', '--games', '2015020001'],
      ['scrape', 'pbp'],
      ['scrape', 'pbp', '--games', '2015020001', '--seasons', '20152016'],
      ['scrape', 'pbp', '--games', '2015020001', '--retry-failures'],
      ['scrape', 'pbp', '--seasons', '20152016', '20162017', '20172018'],
      ['scrape', 'pbp', '--seasons', '20152017'],
      ['scrape', 'pbp', '--games', '123'],
      ['scrape', 'pbp', '--games', '2015020001', '--format', 'xml'],
      ['scrape', 'pbp', 'extra', '--games', '2015020001'],
      ['scrape', 'pbp', '--games', '2015020001', '--compact'],
      ['scrape', 'pbp', '--games'],
      ['scrape', 'pbp', '--seasons', '20152016', '--game-types', '2,x'],
      ['scrape', 'shifts', '--games', '2015020001'],
    ];
    for (const argv of cases) {
      const result = await run([...argv, '--out-dir', storage]);
      assert.equal(result.code, 2, argv.join(' '));
      assert.match(result.stderr, /^error: /, argv.join(' '));
      assert.match(result.stderr, /Usage: nhl-api-ts scrape/, argv.join(' '));
      assert.deepEqual(result.urls, [], argv.join(' '));
      mock.restoreAll();
    }
  });

  it('prints help', async () => {
    for (const argv of [
      ['scrape', '--help'],
      ['scrape', 'pbp', '--help'],
      ['scrape', 'shift-chart-data', '-h'],
    ]) {
      const result = await run(argv);
      assert.equal(result.code, 0);
      assert.match(result.stdout, /^Usage: nhl-api-ts scrape <source>/);
      mock.restoreAll();
    }

    const root = await run(['--help']);
    assert.match(root.stdout, /scrape {2}Download play-by-play/);
  });
});
