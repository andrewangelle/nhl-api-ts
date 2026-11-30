# @nhl-api-ts/cli

Command line tool for the NHL API and NHL EDGE stats. Every method of
[`@nhl-api-ts/sdk`](https://github.com/andrewangelle/nhl-api-ts/tree/main/packages/sdk)
is a command, and every result is JSON on stdout.

- Node.js >= 24
- The command is `nhl-api-ts`

## Installation

```bash
pnpm add -g @nhl-api-ts/cli   # puts `nhl-api-ts` on your PATH
# or run it without installing:
npx @nhl-api-ts/cli --help
```

`nhl-api-ts --version` prints the CLI and SDK versions, for example
`@nhl-api-ts/cli 0.1.0 (sdk 0.4.0)`.

## Usage


```
nhl-api-ts <module> <command> [args] [options]
```

Modules and commands are the kebab-case names of the SDK modules and methods,
and options are the kebab-case parameter names. Required parameters can be
passed positionally, in order, or as flags. Results are printed to stdout as
JSON.

```bash
nhl-api-ts --help                      # list modules
nhl-api-ts edge --help                 # list a module's commands
nhl-api-ts stats team-summary --help   # a command's arguments and options

nhl-api-ts teams teams
nhl-api-ts schedule daily-schedule --date 2024-10-09
nhl-api-ts game-center boxscore 2023020280
nhl-api-ts game-center shift-chart-data 2023020280 --excludes eventDetails,playerStats
nhl-api-ts standings league-standings --season 20222023
nhl-api-ts edge skater-detail 8478402 --season 20232024 --game-type 3
nhl-api-ts stats team-summary 20202021 20232024 --game-type-id 3 --limit 5
nhl-api-ts stats goalie-stats-summary 20232024 --stats-type advanced
nhl-api-ts helpers game-ids-by-season 20232024 --game-types 2,3
```

The query builder is available through filter flags on
`stats skater-stats-with-query-context`:

```bash
nhl-api-ts stats skater-stats-with-query-context summary \
  --season-start 20232024 --position F --nationality SWE --rookie --limit 10
```

Filter flags: `--season-start`, `--season-end`, `--franchise-id`,
`--game-type`, `--position` (F/C/L/R/D), `--nationality`, `--decision`
(W/L/O), `--draft-year`, `--draft-round`, `--rookie` / `--no-rookie`,
`--home-road` (H/R), `--opponent-franchise-id`, `--shoot-catch` (L/R),
`--active`, `--hall-of-fame`.

Global options:

| Option                  | Description                       |
| ----------------------- | --------------------------------- |
| `--compact`             | Print JSON on a single line       |
| `--debug`               | Log request URLs to stderr        |
| `--timeout <seconds>`   | Request timeout (default 10)      |
| `--no-follow-redirects` | Do not follow HTTP redirects      |
| `-v`, `--version`       | Print the version                 |

Progress and warning messages from `helpers` go to stderr, so stdout is always
clean JSON.

Pipe output to `jq` to slice it:

```bash
nhl-api-ts teams teams --compact | jq -r '.[].abbr'
```

More one-liners are in [docs/cli-and-jq.md](docs/cli-and-jq.md).

## Scraping

`nhl-api-ts scrape` downloads play-by-play or shift chart data to disk, one
file per game, using [`@nhl-api-ts/scraper`](../scraper/README.md). Games
already on disk are skipped, so an interrupted run resumes where it stopped.
It prints progress lines, not JSON.

```bash
nhl-api-ts scrape pbp    --seasons 20152016 20172018 --out-dir ./data --format csv
nhl-api-ts scrape pbp    --games 2015020001 2016020001 --out-dir ./data
nhl-api-ts scrape shift-chart-data --seasons 20152016 20172018 --out-dir ./data
nhl-api-ts scrape shift-chart-data --games 2015020001,2016020001 --out-dir ./data
nhl-api-ts scrape shift-chart-data --retry-failures --out-dir ./data
```

Sources are `pbp` (play-by-play) and `shift-chart-data` (shift charts),
named after the scraper's `pbp` and `shiftChartData`. Options map to
`ScraperOptions` (`--out-dir` is `outDir`, and so on). Pass exactly
one of:

| Option | Meaning |
| --- | --- |
| `--seasons <first> [last]` | Every game of a season range (`YYYYYYYY`) |
| `--games <id...>` | These game ids |
| `--retry-failures` | The games recorded in `<out-dir>/pbp-failures.json` or `<out-dir>/shifts-failures.json` |

Values for `--seasons` and `--games` may be space or comma separated, with
or without `=` (`--games=A B`, `--games A,B`).

| Option | Default | Meaning |
| --- | --- | --- |
| `--out-dir <dir>` | `./.nhl-api-scraper` | Output directory |
| `--format <format>` | `json.gz` | `json`, `json.gz` or `csv` |
| `--concurrency <n>` | `2` | Parallel requests. Keep it at 2–3 to stay under the rate limit |
| `--request-delay-ms <ms>` | `1000` | Pause after each fetched game |
| `--game-types <types>` | `2,3` | Game types `--seasons` includes, comma separated |
| `--timeout <seconds>` | `30` | Request timeout |
| `--debug` | | Log requests to stderr |

See the [scraper README](../scraper/README.md#storage-layout) for the
storage layout, the CSV columns and the failure files.

Exit codes: `0` when the run completes, **including when some games
failed**. Those are reported on stderr, recorded in the failures file and
retried with `--retry-failures`. `1` when reading the season rules or
listing a season's games fails after retries, or on a filesystem error. `2`
on a usage error (unknown source, a bad season, game id or format).

## Exit codes

| Exit | Meaning                                                        | stderr starts with |
| ---- | -------------------------------------------------------------- | ------------------ |
| `0`  | Success. JSON on stdout                                        |                    |
| `1`  | API error (`error: <message> (HTTP <status>)`), timeout or network failure | `error:`           |
| `2`  | Usage error: unknown module or command, missing or invalid argument, invalid date, invalid filters | `error:` then help text |

## Development

This package lives in a pnpm workspace. From the
[repository root](https://github.com/andrewangelle/nhl-api-ts):

```bash
pnpm install
node --conditions=source packages/cli/src/cli.mts --help   # run from source
pnpm test
```

See [CONTRIBUTING.md](https://github.com/andrewangelle/nhl-api-ts/blob/main/CONTRIBUTING.md)
for the full set of checks.

## License

[MIT](LICENSE)
