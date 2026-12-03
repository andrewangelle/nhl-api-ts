import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  type ClientOptions,
  createNHLClient,
  NHLApiException,
} from '@nhl-api-ts/sdk';
import { type ArgSpec, UsageError } from '#src/arg-spec.mjs';
import { colors } from '#src/colors.mjs';
import { type CommandSpec, MODULES, type ModuleSpec } from '#src/commands.mjs';
import type { CliIO } from '#src/io.mjs';
import { findScrapeIndex, runScrape } from '#src/scrape.mjs';

export type { CliIO } from '#src/io.mjs';

const BIN = 'nhl-api-ts';

function kebab(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

const GLOBAL_OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
  debug: { type: 'boolean' },
  timeout: { type: 'string' },
  'follow-redirects': { type: 'boolean' },
  compact: { type: 'boolean' },
} as const;

const GLOBAL_HELP = `Global options:
  -h, --help               Show help (also per module / command)
  -v, --version            Show version
      --compact            Print JSON on a single line
      --debug              Log requests to stderr
      --timeout <seconds>  Request timeout (default: 10)
      --no-follow-redirects  Do not follow HTTP redirects`;

function packageVersion(url: URL | string): string {
  try {
    return JSON.parse(readFileSync(url, 'utf8')).version;
  } catch {
    return 'unknown';
  }
}

/** `@nhl-api-ts/cli <version> (sdk <version>)`. Resolves from `src/` and `dist/`. */
function version(): string {
  const cli = packageVersion(new URL('../package.json', import.meta.url));
  const sdk = packageVersion(
    new URL(import.meta.resolve('@nhl-api-ts/sdk/package.json')),
  );
  return `@nhl-api-ts/cli ${cli} (sdk ${sdk})`;
}

// ---- Help -------------------------------------------------------------------

function table(rows: [string, string][], indent = 2): string {
  const width = Math.max(0, ...rows.map(([label]) => label.length));
  return rows
    .map(
      ([label, description]) =>
        `${' '.repeat(indent)}${label.padEnd(width)}  ${description}`,
    )
    .join('\n');
}

function rootHelp(): string {
  return `Usage: ${BIN} ${colors.pass('<module> <command>')} [args] [options]

Command line access to the NHL API and NHL EDGE stats. Results are printed
as JSON on stdout.

Modules:
${table(MODULES.map((moduleSpec) => [moduleSpec.name, moduleSpec.description]))}

Scrapers:
  scrape  Download play-by-play / shift data to disk (see '${BIN} scrape --help')

${GLOBAL_HELP}

Examples:
  ${BIN} schedule daily-schedule --date 2024-10-09
  ${BIN} game-center boxscore 2023020280
  ${BIN} stats skater-stats-with-query-context summary --season-start 20232024 --position C

Run '${BIN} <module> --help' to list a module's commands.`;
}

function moduleHelp(mod: ModuleSpec): string {
  return `Usage: ${BIN} ${mod.name} ${colors.pass('<command>')} [args] [options]

${mod.description}

Commands:
${table(mod.commands.map((command) => [command.name, command.description]))}

Run '${BIN} ${mod.name} <command> --help' for command options.`;
}

function argLabel(arg: ArgSpec): string {
  const flag = `--${kebab(arg.name)}`;
  if (arg.type === 'boolean') {
    return flag;
  }
  return `${flag} <${kebab(arg.name)}>`;
}

function commandHelp(mod: ModuleSpec, cmd: CommandSpec): string {
  const required = cmd.args.filter((arg) => arg.required);
  const optional = cmd.args.filter((arg) => !arg.required);
  const usage = [
    BIN,
    mod.name,
    cmd.name,
    ...required.map((arg) => colors.pass(`<${kebab(arg.name)}>`)),
    optional.length ? '[options]' : '',
  ]
    .filter(Boolean)
    .join(' ');

  function describe(arg: ArgSpec): string {
    const extras = [
      arg.choices ? `one of: ${arg.choices.join(', ')}` : '',
      arg.default !== undefined ? `default: ${arg.default}` : '',
    ].filter(Boolean);
    return extras.length
      ? `${arg.description} (${extras.join('; ')})`
      : arg.description;
  }

  const sections = [`Usage: ${usage}`, cmd.description];

  if (required.length) {
    sections.push(
      `Arguments (positional, or as flags):\n${table(
        required.map((arg) => [
          `<${kebab(arg.name)}>, ${argLabel(arg)}`,
          describe(arg),
        ]),
      )}`,
    );
  }
  if (optional.length) {
    sections.push(
      `Options:\n${table(optional.map((arg) => [argLabel(arg), describe(arg)]))}`,
    );
  }

  sections.push(GLOBAL_HELP);

  return sections.join('\n\n');
}

// ---- Parsing ----------------------------------------------------------------

/** First two non-option tokens are the module and command names. */
function findTargets(argv: string[]): string[] {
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

interface Parsed {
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

function parseCommand(argv: string[], cmd: CommandSpec | undefined): Parsed {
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

function clientOptions(globals: Parsed['globals']): ClientOptions {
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

// ---- Entry ------------------------------------------------------------------

/** Runs the CLI and resolves with the process exit code. */
export async function runCli(argv: string[], io: CliIO): Promise<number> {
  const scrapeIndex = findScrapeIndex(argv);
  if (scrapeIndex !== -1) {
    // drop only the `scrape` token, by index, so global flags before it
    // (`--debug`, `--out-dir d`) still reach runScrape
    const scrapeArgv = argv.filter((_, index) => index !== scrapeIndex);
    return runScrape(scrapeArgv, io);
  }

  const createClient = io.createClient ?? createNHLClient;
  const [moduleName, commandName] = findTargets(argv);
  const mod = MODULES.find((moduleSpec) => moduleSpec.name === moduleName);
  const cmd = mod?.commands.find((command) => command.name === commandName);

  function usageError(message: string, help: string): number {
    io.stderr(`${colors.error(`error: ${message}`)}\n\n${help}`);
    return 2;
  }

  let parsed: Parsed;

  try {
    parsed = parseCommand(argv, cmd);
  } catch (err) {
    const help =
      cmd && mod ? commandHelp(mod, cmd) : mod ? moduleHelp(mod) : rootHelp();
    return usageError((err as Error).message, help);
  }

  const { globals, values } = parsed;

  if (globals.version) {
    io.stdout(version());
    return 0;
  }

  if (!moduleName) {
    if (globals.help) {
      io.stdout(rootHelp());
      return 0;
    }
    return usageError('missing <module>', rootHelp());
  }

  if (!mod) {
    return usageError(`unknown module '${moduleName}'`, rootHelp());
  }

  if (!commandName) {
    if (globals.help) {
      io.stdout(moduleHelp(mod));
      return 0;
    }

    return usageError('missing <command>', moduleHelp(mod));
  }

  if (!cmd) {
    return usageError(
      `unknown command '${commandName}' for module '${mod.name}'`,
      moduleHelp(mod),
    );
  }

  if (globals.help) {
    io.stdout(commandHelp(mod, cmd));
    return 0;
  }

  try {
    const client = createClient(clientOptions(globals));
    const result = await cmd.run(client, values);

    io.stdout(
      globals.compact
        ? JSON.stringify(result)
        : JSON.stringify(result, null, 2),
    );

    return 0;
  } catch (err) {
    if (err instanceof UsageError || err instanceof RangeError) {
      return usageError(err.message, commandHelp(mod, cmd));
    }
    if (err instanceof NHLApiException) {
      io.stderr(colors.error(`error: ${err.message} (HTTP ${err.statusCode})`));
      return 1;
    }
    io.stderr(colors.error(`error: ${(err as Error)?.message ?? String(err)}`));
    return 1;
  }
}
