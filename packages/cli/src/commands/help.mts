import type { ArgSpec } from '#src/commands/arg-spec.mjs';
import type { CommandSpec, ModuleSpec } from '#src/commands/commands.mjs';
import { MODULES } from '#src/commands/commands.mjs';
import { colors, kebab } from '#src/utils.mjs';

const BIN = 'nhl-api-ts';

const GLOBAL_HELP = `Global options:
  -h, --help               Show help (also per module / command)
  -v, --version            Show version
      --compact            Print JSON on a single line
      --debug              Log requests to stderr
      --timeout <seconds>  Request timeout (default: 10)
      --no-follow-redirects  Do not follow HTTP redirects`;

export function table(rows: [string, string][], indent = 2): string {
  const width = Math.max(0, ...rows.map(([label]) => label.length));
  return rows
    .map(
      ([label, description]) =>
        `${' '.repeat(indent)}${label.padEnd(width)}  ${description}`,
    )
    .join('\n');
}

export function rootHelp(): string {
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

export function moduleHelp(mod: ModuleSpec): string {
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

export function commandHelp(mod: ModuleSpec, cmd: CommandSpec): string {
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

export const SCRAPE_SOURCES = {
  pbp: 'pbp',
  'shift-chart-data': 'shiftChartData',
} as const;

export const SCRAPE_OPTIONS = {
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
export const SCRAPE_VALUE_FLAGS = new Set([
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
