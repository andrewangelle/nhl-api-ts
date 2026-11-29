import type { Id } from '@nhl-api-ts/sdk';

const SEASON_PATTERN = /^(\d{4})(\d{4})$/;
const GAME_ID_PATTERN = /^\d{10}$/;

/** Validates a `YYYYYYYY` season (second year = first + 1) and returns it as a number. */
export function parseSeason(season: Id, name = 'season'): number {
  const match = SEASON_PATTERN.exec(String(season));
  if (!match || Number(match[2]) !== Number(match[1]) + 1) {
    throw new RangeError(
      `${name} must be in YYYYYYYY format, e.g. 20102011 (got '${season}')`,
    );
  }
  return Number(season);
}

export function parseGameId(gameId: Id): number {
  if (!GAME_ID_PATTERN.test(String(gameId))) {
    throw new RangeError(
      `gameId must be a 10-digit game id, e.g. 2015020001 (got '${gameId}')`,
    );
  }
  return Number(gameId);
}

/** 2015020001 -> 20152016 */
export function seasonFromGameId(gameId: number): number {
  const startYear = Math.floor(gameId / 1_000_000);
  return startYear * 10000 + startYear + 1;
}

/** 2015020001 -> 2 */
export function gameTypeFromGameId(gameId: number): number {
  return Math.floor(gameId / 10_000) % 100;
}

export function seasonsInRange({
  first,
  last,
}: {
  first: number;
  last: number;
}) {
  if (first > last) {
    throw new RangeError(
      `firstSeason must not be after lastSeason (${first} > ${last})`,
    );
  }
  const seasons: number[] = [];
  for (
    let start = Math.floor(first / 10000);
    start <= Math.floor(last / 10000);
    start++
  ) {
    seasons.push(start * 10000 + start + 1);
  }
  return seasons;
}
