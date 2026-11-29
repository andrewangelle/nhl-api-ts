import type {
  PlayByPlay,
  ScheduleGame,
  ShiftChart,
  WeeklySchedule,
} from '@nhl-api-ts/sdk';
import type { Responder } from '@nhl-api-ts/sdk/test-utils/fetch-mock';
import {
  playByPlayFixture,
  shiftChartFixture,
} from '@nhl-api-ts/sdk/test-utils/fixtures/game-center';
import { seasonRulesFixture } from '@nhl-api-ts/sdk/test-utils/fixtures/misc';
import { weeklyScheduleFixture } from '@nhl-api-ts/sdk/test-utils/fixtures/schedule';

const [fixtureDay] = weeklyScheduleFixture.gameWeek;
const [fixtureGame] = fixtureDay.games;

export function scheduleGame(
  id: number,
  overrides: Partial<ScheduleGame> = {},
): ScheduleGame {
  const startYear = Math.floor(id / 1_000_000);
  return {
    ...fixtureGame,
    id,
    season: startYear * 10000 + startYear + 1,
    gameType: Math.floor(id / 10_000) % 100,
    gameState: 'OFF',
    gameScheduleState: 'OK',
    ...overrides,
  };
}

export function week(
  date: string,
  nextStartDate: string,
  games: ScheduleGame[],
): WeeklySchedule {
  return {
    ...weeklyScheduleFixture,
    nextStartDate,
    gameWeek: [{ ...fixtureDay, date, numberOfGames: games.length, games }],
  };
}

export function playByPlay(
  id: number,
  overrides: Partial<PlayByPlay> = {},
): PlayByPlay {
  return { ...playByPlayFixture, id, gameState: 'OFF', ...overrides };
}

export function shifts(
  gameId: number,
  overrides: Partial<ShiftChart> = {},
): ShiftChart {
  return {
    ...shiftChartFixture,
    data: shiftChartFixture.data.map((shift) => ({ ...shift, gameId })),
    ...overrides,
  };
}

export interface FakeSeason {
  season: number;
  /** YYYY-MM-DD */
  startDate: string;
  endDate: string;
  /** Keyed by their first gameWeek date. */
  weeks: WeeklySchedule[];
}

/** Answers the season-rules, weekly-schedule, play-by-play and shift-chart URLs. */
export function nhlApi({
  seasons = [],
  pbp = (gameId) => playByPlay(gameId),
  shiftChart = (gameId) => shifts(gameId),
}: {
  seasons?: FakeSeason[];
  pbp?: (gameId: number) => PlayByPlay | { status: number };
  shiftChart?: (gameId: number) => ShiftChart | { status: number };
} = {}): Responder {
  return (url) => {
    if (url === 'https://api.nhle.com/stats/rest/en/season') {
      return {
        body: {
          data: seasons.map((fake) => ({
            ...seasonRulesFixture,
            id: fake.season,
            startDate: `${fake.startDate}T00:00:00`,
            endDate: `${fake.endDate}T00:00:00`,
          })),
        },
      };
    }
    const schedule = /\/v1\/schedule\/(\d{4}-\d{2}-\d{2})$/.exec(url);
    if (schedule) {
      const found = seasons
        .flatMap((fake) => fake.weeks)
        .find((fakeWeek) => fakeWeek.gameWeek[0]?.date === schedule[1]);
      return found ? { body: found } : { status: 404 };
    }
    const pbpMatch = /\/gamecenter\/(\d{10})\/play-by-play$/.exec(url);
    if (pbpMatch) {
      const result = pbp(Number(pbpMatch[1]));
      return 'status' in result && !('plays' in result)
        ? result
        : { body: result };
    }
    const shiftsMatch = /shiftcharts\?cayenneExp=gameId=(\d{10})/.exec(url);
    if (shiftsMatch) {
      const result = shiftChart(Number(shiftsMatch[1]));
      return 'status' in result && !('data' in result)
        ? result
        : { body: result };
    }
    return { status: 404 };
  };
}
