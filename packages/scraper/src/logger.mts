/** Where scraper output goes. Matches `process.stdout` / `console` by default. */
export interface ScraperLogger {
  /** Enables the in-place status line; otherwise progress prints every 100 games. */
  isTTY: boolean;
  /** Raw write with no newline (status line redraws). */
  write: (text: string) => void;
  /** A line on stdout. */
  log: (line: string) => void;
  /** A line on stderr. */
  warn: (line: string) => void;
}

/** The default logger. Writes to stdout/stderr on purpose, like the original scraper script. */
export function consoleLogger(): ScraperLogger {
  return {
    isTTY: Boolean(process.stdout.isTTY),
    write: (text) => {
      process.stdout.write(text);
    },
    log: (line) => console.log(line),
    warn: (line) => console.warn(line),
  };
}

export const silentLogger: ScraperLogger = {
  isTTY: false,
  write: () => {},
  log: () => {},
  warn: () => {},
};

/**
 * Formats seconds as `59s`, `1m 0s` or `1h 1m`.
 *
 * @example formatDuration(3660) // '1h 1m'
 */
export function formatDuration(seconds: number) {
  const normalizedSeconds = Math.round(seconds);
  if (normalizedSeconds < 60) {
    return `${normalizedSeconds}s`;
  }
  if (normalizedSeconds < 3600) {
    return `${Math.floor(normalizedSeconds / 60)}m ${normalizedSeconds % 60}s`;
  }
  return `${Math.floor(normalizedSeconds / 3600)}h ${Math.floor((normalizedSeconds % 3600) / 60)}m`;
}

export interface ProgressState {
  label: string;
  processed: number;
  total: number;
  fetched: number;
  failed: number;
  startedAt: number | undefined;
}

/** All output helpers, bound to one logger and clock. */
export function createReporter(
  logger: ScraperLogger,
  now: () => number = Date.now,
) {
  function setStatus(line: string) {
    if (logger.isTTY) {
      logger.write(`\r\x1b[K${line}`);
    }
  }

  function clearStatus() {
    if (logger.isTTY) {
      logger.write('\r\x1b[K');
    }
  }

  function log(message: string) {
    clearStatus();
    logger.log(message);
  }

  function warn(message: string) {
    clearStatus();
    logger.warn(message);
  }

  function progress({
    label,
    processed,
    total,
    fetched,
    failed,
    startedAt,
  }: ProgressState) {
    const elapsed = startedAt ? (now() - startedAt) / 1000 : 0;
    const rate = elapsed > 0 ? fetched / elapsed : 0;
    const eta = rate > 0 ? formatDuration((total - processed) / rate) : '--';
    const percent = total > 0 ? Math.floor((processed / total) * 100) : 100;
    const line = `${label}  ${processed}/${total} (${percent}%)  ${rate.toFixed(1)} games/s  ETA ${eta}  failures: ${failed}`;

    if (logger.isTTY) {
      setStatus(line);
    } else if (
      processed > 0 &&
      (processed % 100 === 0 || processed === total)
    ) {
      logger.log(line);
    }
  }

  function listingStarted(label: string) {
    if (!logger.isTTY) {
      logger.log(`${label}  listing games...`);
    }
  }

  function listingProgress(label: string, date: string, found: number) {
    setStatus(`${label}  listing games... week of ${date} (${found} found)`);
  }

  function seasonDone(stats: {
    label: string;
    startedAt: number;
    total: number;
    fetched: number;
    skipped: number;
    failed: number;
  }) {
    log(
      `${stats.label}  done: ${stats.total} games (${stats.fetched} fetched, ${stats.skipped} already cached, ${stats.failed} failed) in ${formatDuration((now() - stats.startedAt) / 1000)}`,
    );
  }

  function runDone(total: number, startedAt: number) {
    log(
      `finished ${total} season(s) in ${formatDuration((now() - startedAt) / 1000)}`,
    );
  }

  function failuresWritten(total: number, path: string) {
    warn(`${total} games failed, see ${path}. Re-run to retry them.`);
  }

  return {
    log,
    warn,
    progress,
    listingStarted,
    listingProgress,
    seasonDone,
    runDone,
    failuresWritten,
  };
}

export type Reporter = ReturnType<typeof createReporter>;
