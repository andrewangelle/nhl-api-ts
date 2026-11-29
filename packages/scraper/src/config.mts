import { isAbsolute, join, resolve } from 'node:path';
import type { ScraperLogger } from '#src/logger.mjs';

export const ScraperFormats = ['json', 'json.gz', 'csv'] as const;
export type ScraperFormat = (typeof ScraperFormats)[number];

export interface ScraperOptions {
  /** Root directory for scraped data. Defaults to `<cwd>/.nhl-api-scraper`. */
  outDir?: string;
  /** Per-game file format. Defaults to 'json.gz'. */
  format?: ScraperFormat;
  /** Games fetched in parallel. Defaults to 2 (the API throttles around 3 req/s). */
  concurrency?: number;
  /** Pause after each fetched game, per worker, in ms. Defaults to 1000. */
  requestDelayMs?: number;
  /** Game types included by `scrapeSeasons`. Defaults to [2, 3]. */
  gameTypes?: number[];
  /** SDK request timeout in seconds. Defaults to 30. */
  timeout?: number;
  /** SDK request logging to stderr. Defaults to false. */
  debug?: boolean;
  /** Progress output. Defaults to the console; `false` silences it. */
  logger?: ScraperLogger | false;
}

export interface ScraperConfig {
  readonly outDir: string;
  readonly format: ScraperFormat;
  readonly concurrency: number;
  readonly requestDelayMs: number;
  readonly gameTypes: readonly number[];
  readonly timeout: number;
  readonly debug: boolean;
}

export function resolveConfig(options: ScraperOptions = {}): ScraperConfig {
  const {
    outDir = join(process.cwd(), '.nhl-api-scraper'),
    format = 'json.gz',
    concurrency = 2,
    requestDelayMs = 1000,
    gameTypes = [2, 3],
    timeout = 30,
    debug = false,
  } = options;

  if (!ScraperFormats.includes(format)) {
    throw new RangeError(
      `format must be one of: ${ScraperFormats.join(', ')} (got '${format}')`,
    );
  }
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new RangeError(
      `concurrency must be a positive integer (got ${concurrency})`,
    );
  }
  if (!(requestDelayMs >= 0)) {
    throw new RangeError(`requestDelayMs must be >= 0 (got ${requestDelayMs})`);
  }

  return {
    outDir: isAbsolute(outDir) ? outDir : resolve(outDir),
    format,
    concurrency,
    requestDelayMs,
    gameTypes,
    timeout,
    debug,
  };
}
