import { createNHLScraperClient } from '@nhl-api-ts/scraper';
import { NHLApiException } from '@nhl-api-ts/sdk';
import { UsageError } from '#src/commands/arg-spec.mjs';
import { SCRAPE_HELP, SCRAPE_SOURCES } from '#src/commands/help.mjs';
import { parseScrape, type ScrapeCommand } from '#src/commands/parsing.mjs';
import type { CliIO } from '#src/io.mjs';
import { colors } from '#src/utils.mjs';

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
    await command.run(scraper[SCRAPE_SOURCES[command.source]]);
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
