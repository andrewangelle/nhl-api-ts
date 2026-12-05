import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import type { ScraperConfig, ScraperFormat } from '#src/config.mjs';

const gzipAsync = promisify(gzip);

export async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

// Writes to a temp file first so an interrupted run never leaves a partial file behind.
// The pid keeps two runs that overlap on the same game from clobbering each other's temp file.
export async function writeFileAtomic(path: string, data: string | Buffer) {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

export function gameIdsPath(config: ScraperConfig, season: number) {
  return join(config.outDir, 'game-ids', `${season}.json`);
}

export function gamePath(
  config: ScraperConfig,
  dir: string,
  season: number,
  gameId: number,
) {
  return join(config.outDir, dir, String(season), `${gameId}.${config.format}`);
}

export function failuresPath(config: ScraperConfig, name: string) {
  return join(config.outDir, `${name}-failures.json`);
}

/** Serializes one game's payload. `toCsv` is only called for the csv format. */
export async function encodeGame(
  format: ScraperFormat,
  payload: unknown,
  toCsv: () => string,
): Promise<string | Buffer> {
  switch (format) {
    case 'json':
      return JSON.stringify(payload);
    case 'json.gz':
      return gzipAsync(JSON.stringify(payload));
    case 'csv':
      return toCsv();
  }
}

export interface ScrapeFailure {
  gameId: number;
  error: string;
}

/** The failures file's entries, or [] when it doesn't exist. */
export async function readFailures(path: string): Promise<ScrapeFailure[]> {
  if (!(await exists(path))) {
    return [];
  }
  return JSON.parse(await readFile(path, 'utf8')) as ScrapeFailure[];
}

/**
 * Merges this run's outcome into the failures file: entries for every
 * processed id are replaced by this run's failures. Deletes the file when
 * nothing is left. Returns the merged entries.
 */
export async function mergeFailures(
  path: string,
  processed: ReadonlySet<number>,
  failures: ScrapeFailure[],
): Promise<ScrapeFailure[]> {
  const previous = await readFailures(path);
  const merged = [
    ...previous.filter((failure) => !processed.has(failure.gameId)),
    ...failures,
  ].sort((first, second) => first.gameId - second.gameId);

  if (merged.length > 0) {
    await writeFileAtomic(path, JSON.stringify(merged, null, 2));
  } else {
    await rm(path, { force: true });
  }
  return merged;
}
