import { setTimeout as delay } from 'node:timers/promises';
import { createNHLClient, type Id, type NHLClient } from '@nhl-api-ts/sdk';
import { resolveConfig, type ScraperOptions } from '#src/config.mjs';
import type { ScraperDeps } from '#src/game-ids.mjs';
import { consoleLogger, createReporter, silentLogger } from '#src/logger.mjs';
import {
  runGames,
  runSeasons,
  type ScrapeResult,
  type Source,
} from '#src/run.mjs';
import { parseSeason } from '#src/seasons.mjs';
import { pbpSource } from '#src/sources/pbp.mjs';
import { shiftsSource } from '#src/sources/shifts.mjs';
import { failuresPath, readFailures } from '#src/storage.mjs';

export interface ScrapeSeasonsParams {
  /** First season, YYYYYYYY, e.g. 20152016. */
  firstSeason: Id;
  /** Last season (inclusive). Defaults to `firstSeason`. */
  lastSeason?: Id;
}

export interface ScrapeGamesParams {
  /** 10-digit game ids, e.g. 2015020001. Any season or game type. */
  gameIds: Id[];
}

export interface ScraperSource {
  /**
   * Scrapes every game of a season range, listed from the league-wide weekly schedule.
   *
   * @param params.firstSeason First season, e.g. 20152016
   * @param params.lastSeason Last season (inclusive). Defaults to `firstSeason`.
   * @example await scraper.pbp.scrapeSeasons({ firstSeason: '20152016', lastSeason: '20172018' });
   */
  scrapeSeasons: (params: ScrapeSeasonsParams) => Promise<ScrapeResult>;
  /**
   * Scrapes the given games, grouped by season. No schedule requests are made.
   *
   * @param params.gameIds 10-digit game ids, e.g. 2015020001
   * @example await scraper.shiftChartData.scrapeGames({ gameIds: ['2015020001'] });
   */
  scrapeGames: (params: ScrapeGamesParams) => Promise<ScrapeResult>;
  /**
   * Re-scrapes the ids recorded in this source's failures file.
   *
   * @example await scraper.pbp.retryFailures();
   */
  retryFailures: () => Promise<ScrapeResult>;
}

/** Test seam: everything `createNHLScraperClient` wires from the environment. Not exported from index. */
export interface ScraperInternals {
  client?: NHLClient;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

/** Not exported from index; tests import it from `@nhl-api-ts/scraper/testing`. */
export function createScraperWithDeps(
  options: ScraperOptions = {},
  internals: ScraperInternals = {},
) {
  const config = resolveConfig(options);
  const now = internals.now ?? Date.now;
  const logger =
    options.logger === false
      ? silentLogger
      : (options.logger ?? consoleLogger());
  const deps: ScraperDeps = {
    config,
    client:
      internals.client ??
      createNHLClient({ timeout: config.timeout, debug: config.debug }),
    reporter: createReporter(logger, now),
    sleep: internals.sleep ?? ((ms: number) => delay(ms)),
    now,
  };

  function createSource<Payload>(source: Source<Payload>): ScraperSource {
    return {
      scrapeSeasons: async ({ firstSeason, lastSeason = firstSeason }) =>
        runSeasons(deps, source, {
          first: parseSeason(firstSeason, 'firstSeason'),
          last: parseSeason(lastSeason, 'lastSeason'),
        }),
      scrapeGames: async ({ gameIds }) => runGames(deps, source, { gameIds }),
      retryFailures: async () => {
        const startedAt = deps.now();
        const path = failuresPath(deps.config, source.name);
        const recorded = await readFailures(path); // [] when the file is missing
        if (recorded.length === 0) {
          deps.reporter.log(`no failures recorded at ${path}`);
          return {
            seasons: [],
            failures: [],
            durationMs: deps.now() - startedAt,
          };
        }
        return runGames(deps, source, {
          gameIds: recorded.map((failure) => failure.gameId),
        });
      },
    };
  }

  return {
    config,
    pbp: createSource(pbpSource),
    shiftChartData: createSource(shiftsSource),
  } as const;
}

/**
 * Builds a scraper that saves play-by-play and shift chart data per game,
 * skipping games already on disk.
 *
 * @example
 * const scraper = createNHLScraperClient({ format: 'csv' });
 * await scraper.pbp.scrapeSeasons({ firstSeason: '20152016', lastSeason: '20172018' });
 */
export function createNHLScraperClient(options: ScraperOptions = {}) {
  return createScraperWithDeps(options);
}

export type NHLScraperClient = ReturnType<typeof createNHLScraperClient>;
