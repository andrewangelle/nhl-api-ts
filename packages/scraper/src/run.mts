import type { Id, NHLClient } from '@nhl-api-ts/sdk';
import { getSeasonGameIds, type ScraperDeps } from '#src/game-ids.mjs';
import { withRetry } from '#src/retry.mjs';
import {
  gameTypeFromGameId,
  parseGameId,
  seasonFromGameId,
  seasonsInRange,
} from '#src/seasons.mjs';
import {
  encodeGame,
  exists,
  failuresPath,
  gamePath,
  mergeFailures,
  type ScrapeFailure,
  writeFileAtomic,
} from '#src/storage.mjs';

export interface Source<Payload> {
  name: 'pbp' | 'shifts';
  dir: string;
  retryLabel: (gameId: number) => string;
  fetch: (client: NHLClient, gameId: number) => Promise<Payload>;
  /** Throws to record a failure instead of caching the payload. */
  validate: (payload: Payload) => void;
  toCsv: (payload: Payload) => string;
}

export interface SeasonResult {
  season: number;
  total: number;
  fetched: number;
  skipped: number;
  failed: number;
  durationMs: number;
}

export interface ScrapeResult {
  seasons: SeasonResult[];
  /** This run's failures. */
  failures: ScrapeFailure[];
  /** Set when the failures file exists after the run (it may hold older entries too). */
  failuresPath?: string;
  durationMs: number;
}

type GameOutcome = 'fetched' | 'skipped' | 'failed';

/** Shared state of one `runSeasons` / `runGames` call. */
interface RunState {
  startedAt: number;
  failures: ScrapeFailure[];
  processed: Set<number>;
  seasons: SeasonResult[];
}

function startRun(deps: ScraperDeps): RunState {
  return {
    startedAt: deps.now(),
    failures: [],
    processed: new Set(),
    seasons: [],
  };
}

function seasonLabel(index: number, count: number, season: number) {
  return `[${index + 1}/${count}] ${season}`;
}

async function scrapeGame<Payload>(
  deps: ScraperDeps,
  source: Source<Payload>,
  season: number,
  gameId: number,
): Promise<'fetched' | 'skipped'> {
  const path = gamePath(deps.config, source.dir, season, gameId);
  if (await exists(path)) {
    return 'skipped';
  }
  const payload = await withRetry(
    source.retryLabel(gameId),
    () => source.fetch(deps.client, gameId),
    deps,
  );
  source.validate(payload);
  await writeFileAtomic(
    path,
    await encodeGame(deps.config.format, payload, () => source.toCsv(payload)),
  );
  return 'fetched';
}

/** One labelled season: progress, worker pool, summary line. */
async function runBatch<Payload>(
  deps: ScraperDeps,
  source: Source<Payload>,
  run: RunState,
  {
    label,
    season,
    gameIds,
  }: { label: string; season: number; gameIds: number[] },
): Promise<void> {
  let fetched = 0;
  let skipped = 0;
  let failed = 0;
  let done = 0;
  const startedAt = deps.now();
  // Cached games are skipped instantly, so the rate is measured from the first real fetch.
  let firstFetchAt: number | undefined;
  const queue = [...gameIds];

  function progress() {
    deps.reporter.progress({
      label,
      processed: done,
      total: gameIds.length,
      fetched,
      failed,
      startedAt: firstFetchAt,
    });
  }

  progress();

  async function worker() {
    for (let gameId = queue.shift(); gameId; gameId = queue.shift()) {
      const requestStartedAt = deps.now();
      let outcome: GameOutcome;
      try {
        outcome = await scrapeGame(deps, source, season, gameId);
      } catch (error) {
        const { message } = error as Error;
        outcome = 'failed';
        run.failures.push({ gameId, error: message });
        deps.reporter.warn(`${label}  game ${gameId} failed: ${message}`);
      }
      switch (outcome) {
        case 'fetched':
          firstFetchAt ??= requestStartedAt;
          fetched++;
          break;
        case 'skipped':
          skipped++;
          break;
        case 'failed':
          failed++;
          break;
      }
      run.processed.add(gameId);
      done++;
      progress();
      if (outcome === 'fetched') {
        await deps.sleep(deps.config.requestDelayMs);
      }
    }
  }

  await Promise.all(
    Array.from({ length: deps.config.concurrency }, () => worker()),
  );

  deps.reporter.seasonDone({
    label,
    startedAt,
    total: gameIds.length,
    fetched,
    skipped,
    failed,
  });
  run.seasons.push({
    season,
    total: gameIds.length,
    fetched,
    skipped,
    failed,
    durationMs: deps.now() - startedAt,
  });
}

async function finish<Payload>(
  deps: ScraperDeps,
  source: Source<Payload>,
  run: RunState,
  seasonCount: number,
): Promise<ScrapeResult> {
  deps.reporter.runDone(seasonCount, run.startedAt);

  const path = failuresPath(deps.config, source.name);
  const merged = await mergeFailures(path, run.processed, run.failures);
  if (run.failures.length > 0) {
    deps.reporter.failuresWritten(run.failures.length, path);
  }

  return {
    seasons: run.seasons,
    failures: run.failures,
    ...(merged.length > 0 ? { failuresPath: path } : {}),
    durationMs: deps.now() - run.startedAt,
  };
}

/** Lists each season from the league schedule, then scrapes its games. */
export async function runSeasons<Payload>(
  deps: ScraperDeps,
  source: Source<Payload>,
  range: { first: number; last: number },
): Promise<ScrapeResult> {
  const seasons = seasonsInRange(range);
  const run = startRun(deps);
  const rules = await withRetry(
    'season rules',
    () => deps.client.misc.seasonSpecificRulesAndInfo(),
    deps,
  );

  for (const [index, season] of seasons.entries()) {
    const label = seasonLabel(index, seasons.length, season);
    const rule = rules.find((candidate) => candidate.id === season);

    if (!rule) {
      deps.reporter.warn(`${label}  no season info, skipping`);
      continue;
    }

    const gameIds = await getSeasonGameIds(deps, {
      season,
      startDate: rule.startDate.slice(0, 10),
      endDate: rule.endDate.slice(0, 10),
      label,
    });
    await runBatch(deps, source, run, {
      label,
      season,
      gameIds: gameIds.filter((gameId) =>
        deps.config.gameTypes.includes(gameTypeFromGameId(gameId)),
      ),
    });
  }

  return finish(deps, source, run, seasons.length);
}

/** Scrapes the given games, grouped by season, with no schedule requests. */
export async function runGames<Payload>(
  deps: ScraperDeps,
  source: Source<Payload>,
  { gameIds }: { gameIds: Id[] },
): Promise<ScrapeResult> {
  const unique = [...new Set(gameIds.map(parseGameId))].sort(
    (first, second) => first - second,
  );
  const bySeason = Map.groupBy(unique, seasonFromGameId);
  const seasons = [...bySeason.keys()].sort((first, second) => first - second);
  const run = startRun(deps);

  for (const [index, season] of seasons.entries()) {
    await runBatch(deps, source, run, {
      label: seasonLabel(index, seasons.length, season),
      season,
      gameIds: bySeason.get(season) ?? [],
    });
  }

  return finish(deps, source, run, seasons.length);
}
