import { parseArgs } from 'node:util';
import {
  createNHLScraperClient,
  type ScraperFormat,
  type ScraperOptions,
  type ScraperSource,
} from '@nhl-api-ts/scraper';
import { NHLApiException } from '@nhl-api-ts/sdk';
import { colors } from '#src/colors.mjs';
import { UsageError } from '#src/commands.mjs';
import type { CliIO } from '#src/io.mjs';

const BIN = 'nhl-api-ts';

const SOURCES = {
  pbp: 'pbp',
  'shift-chart-data': 'shiftChartData',
} as const;

const SCRAPE_OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  seasons: { type: 'string' },
  games: { type: 'string' },
  'retry-failures': { type: 'boolean' },
  'out-dir': { type: 'string' },
  format: { type: 'string' },
  concurrency: { type: 'string' },
  'request-delay-ms': { type: 'string' },
  'game-types': { type: 'string' },
  timeout: { type: 'string' },
  debug: { type: 'boolean' },
} as const;

/** Flags that take the next token as their value, so it isn't read as the module name. */
const VALUE_FLAGS = new Set([
  '--timeout',
  '--out-dir',
  '--format',
  '--concurrency',
  '--request-delay-ms',
  '--game-types',
]);

export const SCRAPE_HELP = `Usage: ${BIN} scrape <source> (--seasons <first> [last] | --games <id...> | --retry-failures) [options]

Download play-by-play or shift chart data per game to disk. Games already on
disk are skipped, so an interrupted run resumes where it stopped.

Sources:
  pbp               Play-by-play (game-center play-by-play)
  shift-chart-data  Shift chart data (game-center shift-chart-data)

Options:
  --seasons <first> [last]  Season range in YYYYYYYY format, e.g. 20152016 20172018
  --games <id...>           Game ids, space or comma separated, e.g. 2015020001 2016020001
  --retry-failures          Re-scrape the games recorded in <out-dir>/<pbp|shifts>-failures.json
  --out-dir <dir>           Output directory (default: ./.nhl-api-scraper)
  --format <format>         json, json.gz or csv (default: json.gz)
  --concurrency <n>         Parallel requests (default: 2)
  --request-delay-ms <ms>   Pause after each fetched game (default: 1000)
  --game-types <types>      Game types for --seasons, comma separated (default: 2,3)
  --timeout <seconds>       Request timeout (default: 30)
  --debug                   Log requests to stderr
  -h, --help                Show help

Examples:
  ${BIN} scrape pbp --seasons 20152016 20172018 --format csv
  ${BIN} scrape shift-chart-data --games 2015020001 2016020001 --out-dir ./data`;

/** Index of the `scrape` token when it is the module name, else -1. */
export function findScrapeIndex(argv: string[]): number {
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === '--') {
      return -1;
    }
    if (VALUE_FLAGS.has(token)) {
      index++;
      continue;
    }
    if (!token.startsWith('-')) {
      return token === 'scrape' ? index : -1;
    }
  }
  return -1;
}

function splitList(value: string | undefined): string[] {
  return (value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
}

interface ScrapeCommand {
  help: boolean;
  source?: keyof typeof SOURCES;
  run: (source: ScraperSource) => Promise<unknown>;
  options: ScraperOptions;
}

function parseNumber(flag: string, value: string): number {
  const parsed = Number(value);
  if (value.trim() === '' || Number.isNaN(parsed)) {
    throw new UsageError(`${flag} must be a number (got '${value}')`);
  }
  return parsed;
}

function parseScrape(argv: string[]): ScrapeCommand {
  let tokens: NonNullable<ReturnType<typeof parseArgs>['tokens']>;
  try {
    ({ tokens } = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      tokens: true,
      options: SCRAPE_OPTIONS,
    }));
  } catch (err) {
    throw new UsageError((err as Error).message);
  }

  // Positionals right after --seasons / --games belong to it; the first other one is <source>.
  let sourceName: string | undefined;
  let listOption: 'seasons' | 'games' | undefined;
  const lists: { seasons?: string[]; games?: string[] } = {};
  const values: Record<string, string | boolean> = {};

  for (const token of tokens) {
    if (token.kind === 'option') {
      if (token.name === 'seasons' || token.name === 'games') {
        listOption = token.name;
        lists[token.name] = [
          ...(lists[token.name] ?? []),
          ...splitList(token.value),
        ];
      } else {
        listOption = undefined;
        values[token.name] = token.value ?? true;
      }
    } else if (token.kind === 'positional') {
      if (listOption) {
        lists[listOption]?.push(...splitList(token.value));
      } else if (sourceName === undefined) {
        sourceName = token.value;
      } else {
        throw new UsageError(`unexpected argument '${token.value}'`);
      }
    } else {
      // `--` ends the option list
      listOption = undefined;
    }
  }

  if (values.help) {
    return { help: true, run: async () => undefined, options: {} };
  }

  if (sourceName === undefined) {
    throw new UsageError('missing <source>');
  }
  if (!Object.hasOwn(SOURCES, sourceName)) {
    throw new UsageError(
      `unknown source '${sourceName}' (one of: ${Object.keys(SOURCES).join(', ')})`,
    );
  }
  const source = sourceName as keyof typeof SOURCES;

  const modes = [
    lists.seasons && '--seasons',
    lists.games && '--games',
    values['retry-failures'] && '--retry-failures',
  ].filter(Boolean);

  if (modes.length !== 1) {
    throw new UsageError(
      modes.length === 0
        ? 'one of --seasons, --games or --retry-failures is required'
        : `${modes.join(', ')} can't be combined`,
    );
  }

  const options: ScraperOptions = {};

  if (typeof values['out-dir'] === 'string') {
    options.outDir = values['out-dir'];
  }

  if (typeof values.format === 'string') {
    options.format = values.format as ScraperFormat;
  }

  if (typeof values.concurrency === 'string') {
    options.concurrency = parseNumber('--concurrency', values.concurrency);
  }

  if (typeof values['request-delay-ms'] === 'string') {
    options.requestDelayMs = parseNumber(
      '--request-delay-ms',
      values['request-delay-ms'],
    );
  }

  if (typeof values['game-types'] === 'string') {
    options.gameTypes = splitList(values['game-types']).map((gameType) =>
      parseNumber('--game-types', gameType),
    );
  }

  if (typeof values.timeout === 'string') {
    const timeout = Number(values.timeout);
    if (!(timeout > 0)) {
      throw new UsageError(
        `--timeout must be a positive number of seconds (got '${values.timeout}')`,
      );
    }
    options.timeout = timeout;
  }

  if (values.debug) {
    options.debug = true;
  }

  if (lists.seasons) {
    const [firstSeason, lastSeason, ...rest] = lists.seasons;

    if (firstSeason === undefined || rest.length > 0) {
      throw new UsageError('--seasons takes 1 or 2 seasons: <first> [last]');
    }

    return {
      help: false,
      source,
      options,
      run: (scraper) => scraper.scrapeSeasons({ firstSeason, lastSeason }),
    };
  }

  if (lists.games) {
    const gameIds = lists.games;

    if (gameIds.length === 0) {
      throw new UsageError('--games takes at least one game id');
    }

    return {
      help: false,
      source,
      options,
      run: (scraper) => scraper.scrapeGames({ gameIds }),
    };
  }

  return {
    help: false,
    source,
    options,
    run: (scraper) => scraper.retryFailures(),
  };
}

/** Runs `nhl-api-ts scrape ...` (argv without the `scrape` token) and resolves with the exit code. */
export async function runScrape(argv: string[], io: CliIO): Promise<number> {
  const createScraper = io.createScraper ?? createNHLScraperClient;

  function usageError(message: string): number {
    io.stderr(`${colors.error(`error: ${message}`)}\n\n${SCRAPE_HELP}`);
    return 2;
  }

  let command: ScrapeCommand;

  try {
    command = parseScrape(argv);
  } catch (err) {
    return usageError((err as Error).message);
  }

  if (command.help || !command.source) {
    io.stdout(SCRAPE_HELP);
    return 0;
  }

  try {
    const scraper = createScraper(command.options);
    await command.run(scraper[SOURCES[command.source]]);
    return 0;
  } catch (err) {
    if (err instanceof UsageError || err instanceof RangeError) {
      return usageError(err.message);
    }

    if (err instanceof NHLApiException) {
      io.stderr(colors.error(`error: ${err.message} (HTTP ${err.statusCode})`));
      return 1;
    }

    io.stderr(colors.error(`error: ${(err as Error)?.message ?? String(err)}`));

    return 1;
  }
}
