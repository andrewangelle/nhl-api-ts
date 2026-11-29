import type { PlayByPlay } from '@nhl-api-ts/sdk';
import { flatten, toCsv } from '#src/csv.mjs';
import type { Source } from '#src/run.mjs';

/** Game-level columns repeated on every play row. */
export const PBP_GAME_COLUMNS = [
  'gameId',
  'season',
  'gameType',
  'gameDate',
  'awayTeamId',
  'awayTeamAbbrev',
  'homeTeamId',
  'homeTeamAbbrev',
] as const;

/** Flattened play columns, after the game columns. */
export const PBP_PLAY_COLUMNS = [
  'eventId',
  'sortOrder',
  'periodDescriptor.number',
  'periodDescriptor.periodType',
  'periodDescriptor.maxRegulationPeriods',
  'periodDescriptor.otPeriods',
  'timeInPeriod',
  'timeRemaining',
  'situationCode',
  'homeTeamDefendingSide',
  'typeCode',
  'typeDescKey',
  'pptReplayUrl',
  'details.eventOwnerTeamId',
  'details.xCoord',
  'details.yCoord',
  'details.zoneCode',
  'details.shotType',
  'details.shootingPlayerId',
  'details.goalieInNetId',
  'details.blockingPlayerId',
  'details.hittingPlayerId',
  'details.hitteePlayerId',
  'details.winningPlayerId',
  'details.losingPlayerId',
  'details.playerId',
  'details.scoringPlayerId',
  'details.scoringPlayerTotal',
  'details.assist1PlayerId',
  'details.assist1PlayerTotal',
  'details.assist2PlayerId',
  'details.assist2PlayerTotal',
  'details.awayScore',
  'details.homeScore',
  'details.awaySOG',
  'details.homeSOG',
  'details.typeCode',
  'details.descKey',
  'details.duration',
  'details.committedByPlayerId',
  'details.drawnByPlayerId',
  'details.servedByPlayerId',
  'details.reason',
  'details.secondaryReason',
  'details.goalInGame',
  'details.highlightClip',
  'details.highlightClipFr',
  'details.highlightClipSharingUrl',
  'details.highlightClipSharingUrlFr',
  'details.discreteClip',
  'details.discreteClipFr',
] as const;

export const PBP_COLUMNS = [...PBP_GAME_COLUMNS, ...PBP_PLAY_COLUMNS] as const;

const COMPLETED_STATES: readonly string[] = ['FINAL', 'OFF'];

export const pbpSource: Source<PlayByPlay> = {
  name: 'pbp',
  dir: 'pbp',
  retryLabel: (gameId) => `pbp ${gameId}`,
  fetch: (client, gameId) => client.gameCenter.playByPlay({ gameId }),
  validate: (pbp) => {
    // Live or future games would be cached half-played; skip until they're final.
    if (!COMPLETED_STATES.includes(pbp.gameState)) {
      throw new Error(`game not final (${pbp.gameState})`);
    }
  },
  toCsv: (pbp) =>
    toCsv(
      pbp.plays.map((play) => ({
        gameId: pbp.id,
        season: pbp.season,
        gameType: pbp.gameType,
        gameDate: pbp.gameDate,
        awayTeamId: pbp.awayTeam.id,
        awayTeamAbbrev: pbp.awayTeam.abbrev,
        homeTeamId: pbp.homeTeam.id,
        homeTeamAbbrev: pbp.homeTeam.abbrev,
        ...flatten(play),
      })),
      PBP_COLUMNS,
    ),
};
