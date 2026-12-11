import { parseArgs } from 'node:util';
import type {
  ScraperFormat,
  ScraperOptions,
  ScraperSource,
} from '@nhl-api-ts/scraper';
import type { ClientOptions } from '@nhl-api-ts/sdk';
import { type ArgSpec, UsageError } from '#src/commands/arg-spec.mjs';
import type { CommandSpec } from '#src/commands/commands.mjs';
import {
  SCRAPE_OPTIONS,
  SCRAPE_SOURCES,
  SCRAPE_VALUE_FLAGS,
} from '#src/commands/help.mjs';
import { kebab } from '#src/utils.mjs';

const GLOBAL_OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
  debug: { type: 'boolean' },
  timeout: { type: 'string' },
  'follow-redirects': { type: 'boolean' },
  compact: { type: 'boolean' },
} as const;

/** First two non-option tokens are the module and command names. */
export function findTargets(argv: string[]): string[] {
  const targets: string[] = [];
  for (let index = 0; index < argv.length && targets.length < 2; index++) {
    const token = argv[index];
    if (token === '--') {
      break;
    }
    if (token === '--timeout') {
      index++;
      continue;
    }
    if (!token.startsWith('-')) {
      targets.push(token);
    }
  }
  return targets;
}

function convert(arg: ArgSpec, raw: string | boolean): unknown {
  const flag = `--${kebab(arg.name)}`;

  if (arg.type === 'boolean') {
    return raw;
  }

  const value = String(raw);

  if (arg.choices && !arg.choices.includes(value)) {
    throw new UsageError(
      `${flag} must be one of: ${arg.choices.join(', ')} (got '${value}')`,
    );
  }
  switch (arg.type) {
    case 'int': {
      if (!/^-?\d+$/.test(value)) {
        throw new UsageError(`${flag} must be an integer (got '${value}')`);
      }
      return Number(value);
    }

    case 'number': {
      const parsed = Number(value);
      if (value.trim() === '' || Number.isNaN(parsed)) {
        throw new UsageError(`${flag} must be a number (got '${value}')`);
      }
      return parsed;
    }

    case 'list':
      return value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean);

    case 'int-list':
      return value
        .split(',')
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          if (!/^-?\d+$/.test(part)) {
            throw new UsageError(`${flag} must be comma-separated integers`);
          }
          return Number(part);
        });

    case 'json':
      try {
        return JSON.parse(value);
      } catch {
        throw new UsageError(`${flag} must be valid JSON`);
      }

    default:
      return value;
  }
}

export interface Parsed {
  globals: {
    help?: boolean;
    version?: boolean;
    debug?: boolean;
    timeout?: string;
    'follow-redirects'?: boolean;
    compact?: boolean;
  };
  values: Record<string, unknown>;
}

export function parseCommand(
  argv: string[],
  cmd: CommandSpec | undefined,
): Parsed {
  const commandOptions: Record<string, { type: 'string' | 'boolean' }> = {};

  for (const arg of cmd?.args ?? []) {
    commandOptions[kebab(arg.name)] = {
      type: arg.type === 'boolean' ? 'boolean' : 'string',
    };
  }

  let parsed: ReturnType<typeof parseArgs>;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      allowNegative: true,
      strict: true,
      options: { ...GLOBAL_OPTIONS, ...commandOptions },
    });
  } catch (err) {
    throw new UsageError((err as Error).message);
  }

  const raw = parsed.values as Record<string, string | boolean | undefined>;

  const globals: Parsed['globals'] = {};

  for (const key of Object.keys(GLOBAL_OPTIONS)) {
    (globals as Record<string, unknown>)[key] = raw[key];
  }

  if (globals.help || !cmd) {
    return { globals, values: {} };
  }

  // Drop the module and command names; the rest fill required args in order.
  const extra = parsed.positionals.slice(2);
  const values: Record<string, unknown> = {};

  for (const arg of cmd.args) {
    const flagValue = raw[kebab(arg.name)];

    if (flagValue !== undefined) {
      values[arg.name] = convert(arg, flagValue);
    } else if (arg.required && extra.length > 0) {
      values[arg.name] = convert(arg, extra.shift() as string);
    }
  }

  if (extra.length > 0) {
    throw new UsageError(`unexpected argument '${extra[0]}'`);
  }

  const missing = cmd.args.filter(
    (arg) => arg.required && values[arg.name] === undefined,
  );

  if (missing.length > 0) {
    throw new UsageError(
      `missing required argument${missing.length > 1 ? 's' : ''}: ${missing
        .map((arg) => `<${kebab(arg.name)}>`)
        .join(', ')}`,
    );
  }
  return { globals, values };
}

export function clientOptions(globals: Parsed['globals']): ClientOptions {
  const options: ClientOptions = {};

  if (globals.debug) {
    options.debug = true;
  }

  if (globals['follow-redirects'] === false) {
    options.followRedirects = false;
  }

  if (globals.timeout !== undefined) {
    const timeout = Number(globals.timeout);

    if (!(timeout > 0)) {
      throw new UsageError(
        `--timeout must be a positive number of seconds (got '${globals.timeout}')`,
      );
    }

    options.timeout = timeout;
  }

  return options;
}

/** Index of the `scrape` token when it is the module name, else -1. */
export function findScrapeIndex(argv: string[]): number {
  for (let index = 0; index < argv.length; index++) {
    const token = argv[index];
    if (token === '--') {
      return -1;
    }
    if (SCRAPE_VALUE_FLAGS.has(token)) {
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

export function parseNumber(flag: string, value: string): number {
  const parsed = Number(value);
  if (value.trim() === '' || Number.isNaN(parsed)) {
    throw new UsageError(`${flag} must be a number (got '${value}')`);
  }
  return parsed;
}

export interface ScrapeCommand {
  help: boolean;
  source?: keyof typeof SCRAPE_SOURCES;
  run: (source: ScraperSource) => Promise<unknown>;
  options: ScraperOptions;
}

export function parseScrape(argv: string[]): ScrapeCommand {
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
  if (!Object.hasOwn(SCRAPE_SOURCES, sourceName)) {
    throw new UsageError(
      `unknown source '${sourceName}' (one of: ${Object.keys(SCRAPE_SOURCES).join(', ')})`,
    );
  }
  const source = sourceName as keyof typeof SCRAPE_SOURCES;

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
