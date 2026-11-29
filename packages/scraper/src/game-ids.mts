import { readFile } from 'node:fs/promises';
import type { NHLClient } from '@nhl-api-ts/sdk';
import type { ScraperConfig } from '#src/config.mjs';
import type { Reporter } from '#src/logger.mjs';
import { withRetry } from '#src/retry.mjs';
import { exists, gameIdsPath, writeFileAtomic } from '#src/storage.mjs';

export interface ScraperDeps {
  client: NHLClient;
  config: ScraperConfig;
  reporter: Reporter;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface SeasonListing {
  season: number;
  /** YYYY-MM-DD */
  startDate: string;
  /** YYYY-MM-DD */
  endDate: string;
  label: string;
}

const COMPLETED_STATES: readonly string[] = ['FINAL', 'OFF'];

// Walks the league-wide weekly schedule so defunct/relocated teams (ATL, PHX, ARI) are still covered.
export async function fetchSeasonGameIds(
  deps: ScraperDeps,
  { season, startDate, endDate, label }: SeasonListing,
) {
  const ids = new Set<number>();
  let date: string | undefined = startDate;

  deps.reporter.listingStarted(label);

  while (date && date <= endDate) {
    const currentDate: string = date;
    deps.reporter.listingProgress(label, currentDate, ids.size);

    const week = await withRetry(
      `schedule ${currentDate}`,
      () => deps.client.schedule.weeklySchedule({ date: currentDate }),
      deps,
    );

    for (const day of week.gameWeek) {
      for (const game of day.games) {
        // every game type is listed and cached; `gameTypes` is applied by runSeasons
        if (
          game.season === season &&
          game.gameScheduleState === 'OK' &&
          COMPLETED_STATES.includes(game.gameState)
        ) {
          ids.add(game.id);
        }
      }
    }
    date = week.nextStartDate;
    await deps.sleep(250);
  }
  return [...ids].sort((first, second) => first - second);
}

/** Cached per season, but only once the season is over (the list is final). */
export async function getSeasonGameIds(
  deps: ScraperDeps,
  params: SeasonListing,
) {
  const cachePath = gameIdsPath(deps.config, params.season);

  if (await exists(cachePath)) {
    return JSON.parse(await readFile(cachePath, 'utf8')) as number[];
  }

  const ids = await fetchSeasonGameIds(deps, params);
  const today = new Date(deps.now()).toISOString().slice(0, 10);

  if (params.endDate < today) {
    await writeFileAtomic(cachePath, JSON.stringify(ids));
  }
  return ids;
}
