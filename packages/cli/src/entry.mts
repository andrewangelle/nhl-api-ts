import { createNHLClient, NHLApiException } from '@nhl-api-ts/sdk';
import { UsageError } from '#src/commands/arg-spec.mjs';
import { MODULES } from '#src/commands/commands.mjs';
import { commandHelp, moduleHelp, rootHelp } from '#src/commands/help.mjs';
import {
  clientOptions,
  findScrapeIndex,
  findTargets,
  type Parsed,
  parseCommand,
} from '#src/commands/parsing.mjs';
import { runScrape } from '#src/commands/scrape.mjs';
import { version } from '#src/commands/version.mjs';
import type { CliIO } from '#src/io.mjs';
import { colors } from '#src/utils.mjs';

export type { CliIO } from '#src/io.mjs';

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
