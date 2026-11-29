import type { ShiftChart } from '@nhl-api-ts/sdk';
import { flatten, toCsv } from '#src/csv.mjs';
import type { Source } from '#src/run.mjs';

export const SHIFT_COLUMNS = [
  'id',
  'gameId',
  'teamId',
  'teamAbbrev',
  'teamName',
  'playerId',
  'firstName',
  'lastName',
  'period',
  'shiftNumber',
  'startTime',
  'endTime',
  'duration',
  'typeCode',
  'detailCode',
  'eventNumber',
  'eventDescription',
  'hexValue',
] as const;

export const shiftsSource: Source<ShiftChart> = {
  name: 'shifts',
  dir: 'shifts',
  retryLabel: (gameId) => `shifts ${gameId}`,
  fetch: (client, gameId) => client.gameCenter.shiftChartData({ gameId }),
  validate: (shifts) => {
    // The stats API sometimes returns no shifts for a game it hasn't processed yet.
    // Don't cache that, so a re-run picks it up once the data is there.
    if (shifts.data.length === 0) {
      throw new Error('no shift data returned');
    }
  },
  toCsv: (shifts) =>
    toCsv(
      shifts.data.map((shift) => flatten(shift)),
      SHIFT_COLUMNS,
    ),
};
