import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ScraperLogger, ScraperOptions } from '@nhl-api-ts/scraper';
import { createScraperWithDeps } from '@nhl-api-ts/scraper/testing';
import { type FakeSeason, scheduleGame, week } from './api.mts';

export interface LogEntry {
  stream: 'write' | 'stdout' | 'stderr';
  text: string;
}

export function captureLogger(isTTY = false) {
  const entries: LogEntry[] = [];
  const logger: ScraperLogger = {
    isTTY,
    write: (text) => entries.push({ stream: 'write', text }),
    log: (text) => entries.push({ stream: 'stdout', text }),
    warn: (text) => entries.push({ stream: 'stderr', text }),
  };
  return {
    logger,
    entries,
    lines: (stream: LogEntry['stream']) =>
      entries
        .filter((entry) => entry.stream === stream)
        .map((entry) => entry.text),
  };
}

/** A clock that stays put unless advanced. */
export function fakeClock(start = Date.parse('2026-11-29T12:00:00Z')) {
  let current = start;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

export async function tempDir() {
  const dir = await mkdtemp(join(tmpdir(), 'scraper-'));
  return {
    dir,
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}

/**
 * A scraper with a capture logger, a no-op recording sleep and a fake clock.
 * It runs one worker unless `options.concurrency` says otherwise, so the
 * requests go out in game-id order and URL assertions are deterministic.
 */
export function testScraper(outDir: string, options: ScraperOptions = {}) {
  const capture = captureLogger();
  const clock = fakeClock();
  const sleeps: number[] = [];
  const scraper = createScraperWithDeps(
    { outDir, logger: capture.logger, concurrency: 1, ...options },
    {
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      now: clock.now,
    },
  );
  return { scraper, capture, clock, sleeps };
}

/**
 * A finished 2015-16 season over two schedule weeks. Listed and kept:
 * 2015020001, 2015020002 (regular) and 2015030111 (playoffs). Listed but
 * filtered by the default game types: 2015010001 (preseason). Not listed:
 * another season's game, a postponed game and a future game.
 */
export function finishedSeason(): FakeSeason {
  return {
    season: 20152016,
    startDate: '2015-10-07',
    endDate: '2016-06-15',
    weeks: [
      week('2015-10-07', '2015-10-14', [
        scheduleGame(2015020002),
        scheduleGame(2015020001),
        scheduleGame(2015010001),
        scheduleGame(2014020999),
        scheduleGame(2015020003, { gameScheduleState: 'PPD' }),
        scheduleGame(2015020004, { gameState: 'FUT' }),
      ]),
      week('2015-10-14', '2016-06-20', [
        scheduleGame(2015020001),
        scheduleGame(2015030111),
      ]),
    ],
  };
}

/** The season the fake clock (2026-11-29) is in the middle of. */
export function currentSeason(): FakeSeason {
  return {
    season: 20262027,
    startDate: '2026-10-07',
    endDate: '2027-04-15',
    weeks: [
      week('2026-10-07', '2027-05-01', [
        scheduleGame(2026020001),
        scheduleGame(2026020500, { gameState: 'FUT' }),
      ]),
    ],
  };
}
