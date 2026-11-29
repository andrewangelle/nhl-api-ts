/**
 * Scrapes one real game through the public API, in every format, and checks
 * the files. Hits the live NHL API, so it's never run by `pnpm test` or CI.
 *
 *   pnpm scraper:live-check            # game 2023020280
 *   pnpm scraper:live-check 2015020001
 */
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { createNHLScraperClient, ScraperFormats } from '@nhl-api-ts/scraper';

const gameId = process.argv[2] ?? '2023020280';
const outDir = await mkdtemp(join(tmpdir(), 'nhl-scraper-live-'));

try {
  for (const format of ScraperFormats) {
    const scraper = createNHLScraperClient({ outDir, format });

    for (const [name, source] of [
      ['pbp', scraper.pbp],
      ['shifts', scraper.shiftChartData],
    ] as const) {
      const first = await source.scrapeGames({ gameIds: [gameId] });
      assert.equal(
        first.failures.length,
        0,
        `${name} ${format}: ${JSON.stringify(first.failures)}`,
      );
      assert.equal(
        first.seasons[0]?.fetched,
        1,
        `${name} ${format}: expected a fetch`,
      );

      // a second run must be served from disk
      const second = await source.scrapeGames({ gameIds: [gameId] });
      assert.equal(
        second.seasons[0]?.skipped,
        1,
        `${name} ${format}: expected a cache hit`,
      );

      // nothing failed, so there is nothing to retry
      const retried = await source.retryFailures();
      assert.equal(
        retried.seasons.length,
        0,
        `${name} ${format}: expected no retries`,
      );

      const seasonDir = join(outDir, name, String(first.seasons[0].season));
      const [file] = (await readdir(seasonDir)).filter((entry) =>
        entry.endsWith(`.${format}`),
      );
      assert.ok(file, `${name} ${format}: no file written`);
      const raw = await readFile(join(seasonDir, file));

      if (format === 'csv') {
        const [header = '', firstRow = ''] = raw.toString('utf8').split('\n');
        assert.ok(
          header.length > 0 && firstRow.length > 0,
          `${name} csv: header and at least one row`,
        );
      } else {
        const payload = JSON.parse(
          (format === 'json.gz' ? gunzipSync(raw) : raw).toString('utf8'),
        );
        if (name === 'pbp') {
          assert.ok(['FINAL', 'OFF'].includes(payload.gameState));
          assert.ok(payload.plays.length > 0);
        } else {
          assert.ok(payload.data.length > 0);
        }
      }
      console.error(`ok  ${name} ${format}`);
    }
  }
} finally {
  await rm(outDir, { recursive: true, force: true });
}
