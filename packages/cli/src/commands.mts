import {
  buildQuery,
  filter,
  isValidQuery,
  type NHLClient,
  SKATER_REPORT_TYPES,
} from '@nhl-api-ts/sdk';

export type ArgType =
  | 'string'
  | 'int'
  | 'number'
  | 'boolean'
  | 'list'
  | 'int-list'
  | 'json';

export interface ArgSpec {
  /** SDK parameter name (camelCase). The CLI flag is its kebab-case form. */
  name: string;
  type: ArgType;
  description: string;
  required?: boolean;
  /** Shown in help only; the SDK applies its own defaults. */
  default?: string;
  choices?: readonly string[];
}

export interface CommandSpec {
  name: string;
  description: string;
  args: ArgSpec[];
  // biome-ignore lint/suspicious/noExplicitAny: values are validated by the parser against `args`
  run: (client: NHLClient, values: any) => Promise<unknown>;
}

export interface ModuleSpec {
  name: string;
  description: string;
  commands: CommandSpec[];
}

/** Thrown for invalid command-line input (exit code 2). */
export class UsageError extends Error {}

// ---- Reusable argument specs ------------------------------------------------

function required(spec: ArgSpec): ArgSpec {
  return { ...spec, required: true };
}

const teamAbbr: ArgSpec = required({
  name: 'teamAbbr',
  type: 'string',
  description: 'Team abbreviation, e.g. BUF, TOR',
});

const season: ArgSpec = {
  name: 'season',
  type: 'string',
  description: 'Season in YYYYYYYY format, e.g. 20232024',
};

const gameId: ArgSpec = required({
  name: 'gameId',
  type: 'string',
  description: 'Game id, e.g. 2023020280',
});

const playerId: ArgSpec = required({
  name: 'playerId',
  type: 'string',
  description: 'NHL player id, e.g. 8478402',
});

function date(description = 'Date in YYYY-MM-DD format'): ArgSpec {
  return {
    name: 'date',
    type: 'string',
    description,
  };
}

const gameTypeId: ArgSpec = {
  name: 'gameTypeId',
  type: 'int',
  description: '1=Preseason, 2=Regular season, 3=Playoffs',
  default: '2',
};

const sortExpr: ArgSpec = {
  name: 'sortExpr',
  type: 'json',
  description:
    'Sort as JSON, e.g. \'[{"property":"points","direction":"DESC"}]\'',
};

const start: ArgSpec = {
  name: 'start',
  type: 'int',
  description: 'Pagination offset',
  default: '0',
};

function limit(def: string): ArgSpec {
  return {
    name: 'limit',
    type: 'int',
    description: 'Max results',
    default: def,
  };
}

function factCayenneExp(def?: string): ArgSpec {
  return {
    name: 'factCayenneExp',
    type: 'string',
    description: 'Base fact filter expression',
    default: def,
  };
}

const defaultCayenneExp: ArgSpec = {
  name: 'defaultCayenneExp',
  type: 'string',
  description: 'Overrides the generated cayenneExp filter entirely',
};

const currentSeason: ArgSpec = {
  ...season,
  description: `${season.description}. Defaults to current`,
};

const nowSeason: ArgSpec = {
  ...season,
  description: `${season.description}. Defaults to now`,
};

const draftSeason: ArgSpec = {
  name: 'season',
  type: 'string',
  description: 'Draft year in YYYY format, e.g. 2023. Defaults to now',
};

const seasonGameType: ArgSpec = {
  name: 'gameType',
  type: 'int',
  description: '2=Regular season, 3=Playoffs (only used with --season)',
  default: '2',
};

const allTimeSeason: ArgSpec = {
  ...season,
  description: `${season.description}. Defaults to every season`,
};

function leaderCategories(choices: readonly string[]): ArgSpec {
  return {
    name: 'categories',
    type: 'list',
    description: `Comma-separated categories (${choices.join(', ')}). Defaults to all`,
  };
}
const leaderLimit: ArgSpec = {
  name: 'limit',
  type: 'int',
  description: 'Rows per category (-1 for all)',
  default: '5',
};

function apiSleepRate(def: string): ArgSpec {
  return {
    name: 'apiSleepRate',
    type: 'number',
    description: 'Seconds to sleep between per-team requests',
    default: def,
  };
}

// ---- Edge -------------------------------------------------------------------

const edgeSeasonArgs: ArgSpec[] = [currentSeason, seasonGameType];

type EdgeMethod = keyof NHLClient['edge'] & string;

function edgeCommand(
  name: string,
  method: EdgeMethod,
  idKind: 'player' | 'team' | 'none',
  description: string,
  extraArgs: ArgSpec[] = [],
): CommandSpec {
  const idArg: ArgSpec[] =
    idKind === 'player'
      ? [playerId]
      : idKind === 'team'
        ? [
            required({
              name: 'teamId',
              type: 'string',
              description: 'NHL team id, e.g. 10',
            }),
          ]
        : [];
  return {
    name,
    description,
    args: [...idArg, ...extraArgs, ...edgeSeasonArgs],
    run: (client, values) =>
      // biome-ignore lint/suspicious/noExplicitAny: dispatch by method name
      (client.edge[method] as any).call(client.edge, values),
  };
}

const edgePositions: ArgSpec = {
  name: 'positions',
  type: 'string',
  description: 'Player positions',
  default: 'all',
  choices: ['all', 'forwards', 'defense'],
};

const edgeStrength: ArgSpec = {
  name: 'strength',
  type: 'string',
  description: 'all, es (even strength), pp (power play) or pk (penalty kill)',
  default: 'all',
  choices: ['all', 'es', 'pp', 'pk'],
};

const edgeShotLocationCategory: ArgSpec = {
  name: 'category',
  type: 'string',
  description: 'Shot area: all, high (danger), mid (range) or long (range)',
  default: 'all',
  choices: ['all', 'high', 'mid', 'long'],
};

function edgeSortBy(choices: readonly string[]): ArgSpec {
  return required({
    name: 'sortBy',
    type: 'string',
    description: 'Metric to rank by',
    choices,
  });
}

const edgeZoneSortBy: ArgSpec = required({
  name: 'sortBy',
  type: 'string',
  description: 'Zone to rank by',
  choices: ['offensive', 'neutral', 'defensive'],
});

const distanceSortBy = edgeSortBy([
  'total',
  'per-60',
  'max-game',
  'max-period',
]);

const skatingSpeedSortBy = edgeSortBy(['max', 'over-22', '20-22', '18-20']);

const shotSpeedSortBy = edgeSortBy([
  'max',
  'over-100',
  '90-99',
  '80-89',
  '70-79',
]);

const shotLocationSortBy = edgeSortBy(['sog', 'goals', 'shooting-pctg']);

// ---- Stats query-context filters --------------------------------------------

const queryFilterArgs: ArgSpec[] = [
  {
    name: 'seasonStart',
    type: 'string',
    description: 'Filter: first season, e.g. 20232024',
  },
  {
    name: 'seasonEnd',
    type: 'string',
    description: 'Filter: last season (defaults to --season-start)',
  },
  { name: 'franchiseId', type: 'string', description: 'Filter: franchise id' },
  {
    name: 'gameType',
    type: 'string',
    description: 'Filter: 1=Preseason, 2=Regular, 3=Playoffs',
  },
  {
    name: 'position',
    type: 'string',
    description: 'Filter: F=all forwards, C, L, R, D',
    choices: ['F', 'C', 'L', 'R', 'D'],
  },
  {
    name: 'nationality',
    type: 'string',
    description: 'Filter: nationality code, e.g. CAN, USA, SWE',
  },
  {
    name: 'decision',
    type: 'string',
    description: 'Filter: goalie decision',
    choices: ['W', 'L', 'O'],
  },
  {
    name: 'draftYear',
    type: 'string',
    description: 'Filter: draft year, e.g. 2020',
  },
  {
    name: 'draftRound',
    type: 'string',
    description: 'Filter: draft round (requires --draft-year)',
  },
  {
    name: 'rookie',
    type: 'boolean',
    description: 'Filter: rookies only (--no-rookie for veterans)',
  },
  {
    name: 'homeRoad',
    type: 'string',
    description: 'Filter: home or road games',
    choices: ['H', 'R'],
  },
  {
    name: 'opponentFranchiseId',
    type: 'string',
    description: 'Filter: opponent franchise id',
  },
  {
    name: 'shootCatch',
    type: 'string',
    description: 'Filter: shoots/catches',
    choices: ['L', 'R'],
  },
  {
    name: 'active',
    type: 'boolean',
    description: 'Filter: active players only',
  },
  {
    name: 'hallOfFame',
    type: 'boolean',
    description: 'Filter: Hall of Fame players only',
  },
];

// biome-ignore lint/suspicious/noExplicitAny: parsed CLI values
function buildQueryContext(values: Record<string, any>) {
  const filters = [];
  if (values.gameType !== undefined) {
    filters.push(filter.gameType(values.gameType));
  }

  if (values.seasonStart !== undefined || values.seasonEnd !== undefined) {
    const first = values.seasonStart ?? values.seasonEnd;
    filters.push(filter.season(first, values.seasonEnd ?? first));
  }

  if (values.franchiseId !== undefined) {
    filters.push(filter.franchise(values.franchiseId));
  }

  if (values.position !== undefined) {
    filters.push(filter.position(values.position));
  }

  if (values.nationality !== undefined) {
    filters.push(filter.nationality(values.nationality));
  }

  if (values.decision !== undefined) {
    filters.push(filter.decision(values.decision));
  }

  if (values.draftYear !== undefined) {
    filters.push(filter.draft(values.draftYear, values.draftRound));
  } else if (values.draftRound !== undefined) {
    throw new UsageError('--draft-round requires --draft-year');
  }

  if (values.rookie !== undefined) {
    filters.push(filter.experience(values.rookie));
  }

  if (values.homeRoad !== undefined) {
    filters.push(filter.homeRoad(values.homeRoad));
  }

  if (values.opponentFranchiseId !== undefined) {
    filters.push(filter.opponent(values.opponentFranchiseId));
  }

  if (values.shootCatch !== undefined) {
    filters.push(filter.shootCatch(values.shootCatch));
  }

  if (values.active || values.hallOfFame) {
    filters.push(
      filter.status({
        isActive: values.active,
        isHallOfFame: values.hallOfFame,
      }),
    );
  }

  const context = buildQuery(filters);

  if (!isValidQuery(context)) {
    throw new UsageError(`invalid filters: ${context.errors.join('; ')}`);
  }

  return context;
}

// ---- Registry ---------------------------------------------------------------

export const MODULES: ModuleSpec[] = [
  {
    name: 'teams',
    description: 'Teams, rosters and franchises',
    commands: [
      {
        name: 'teams',
        description:
          'List all NHL teams with conference, division and franchise info',
        args: [date('Standings date in YYYY-MM-DD format. Defaults to now')],
        run: (client, values) => client.teams.teams(values),
      },
      {
        name: 'team-roster',
        description: 'Roster for a team and season',
        args: [teamAbbr, currentSeason],
        run: (client, values) => client.teams.teamRoster(values),
      },
      {
        name: 'roster-seasons',
        description: 'Every season a team has a roster for',
        args: [teamAbbr],
        run: (client, values) => client.teams.rosterSeasons(values),
      },
      {
        name: 'team-scoreboard',
        description: "A team's recent and upcoming games",
        args: [teamAbbr],
        run: (client, values) => client.teams.teamScoreboard(values),
      },
      {
        name: 'franchises',
        description: 'All past and current NHL franchises',
        args: [],
        run: (client) => client.teams.franchises(),
      },
      {
        name: 'stats-teams',
        description: 'Every team in the stats API, past and present',
        args: [],
        run: (client) => client.teams.statsTeams(),
      },
      {
        name: 'team-by-id',
        description: 'One stats API team by its team id',
        args: [
          required({
            name: 'teamId',
            type: 'string',
            description: 'NHL team id, e.g. 10',
          }),
        ],
        run: (client, values) => client.teams.teamById(values),
      },
    ],
  },
  {
    name: 'standings',
    description: 'League standings',
    commands: [
      {
        name: 'league-standings',
        description:
          'Standings for a date, or at the end of a season (--season wins)',
        args: [date('Date in YYYY-MM-DD format. Defaults to now'), season],
        run: (client, values) => client.standings.leagueStandings(values),
      },
      {
        name: 'season-standing-manifest',
        description: 'Metadata (dates, rules in use) for every NHL season',
        args: [],
        run: (client) => client.standings.seasonStandingManifest(),
      },
    ],
  },
  {
    name: 'schedule',
    description: 'League, team and playoff schedules',
    commands: [
      {
        name: 'daily-schedule',
        description: 'Games on a single date',
        args: [date('Date in YYYY-MM-DD format. Defaults to today')],
        run: (client, values) => client.schedule.dailySchedule(values),
      },
      {
        name: 'weekly-schedule',
        description: 'Games for the week starting at a date',
        args: [date('Date in YYYY-MM-DD format. Defaults to now')],
        run: (client, values) => client.schedule.weeklySchedule(values),
      },
      {
        name: 'team-monthly-schedule',
        description: "A team's games for a month",
        args: [
          teamAbbr,
          {
            name: 'month',
            type: 'string',
            description: 'Month in YYYY-MM format. Defaults to now',
          },
        ],
        run: (client, values) => client.schedule.teamMonthlySchedule(values),
      },
      {
        name: 'team-weekly-schedule',
        description: "A team's games for a week",
        args: [teamAbbr, date('Date in YYYY-MM-DD format. Defaults to now')],
        run: (client, values) => client.schedule.teamWeeklySchedule(values),
      },
      {
        name: 'team-season-schedule',
        description: "A team's full season schedule",
        args: [teamAbbr, nowSeason],
        run: (client, values) => client.schedule.teamSeasonSchedule(values),
      },
      {
        name: 'calendar-schedule',
        description: 'Schedule in calendar format for a date',
        args: [date('Date in YYYY-MM-DD format. Defaults to now')],
        run: (client, values) => client.schedule.calendarSchedule(values),
      },
      {
        name: 'playoff-carousel',
        description: 'All playoff series up to the current round',
        args: [required(season)],
        run: (client, values) => client.schedule.playoffCarousel(values),
      },
      {
        name: 'playoff-series-schedule',
        description: 'Schedule and results for one playoff series',
        args: [
          required(season),
          required({
            name: 'series',
            type: 'string',
            description: 'Series letter: a-h first round ... o final',
          }),
        ],
        run: (client, values) => client.schedule.playoffSeriesSchedule(values),
      },
      {
        name: 'playoff-series-meta',
        description: 'Round title and seeded teams of one playoff series',
        args: [
          required({
            name: 'year',
            type: 'string',
            description: 'Year, e.g. 2024',
          }),
          required({
            name: 'series',
            type: 'string',
            description: 'Series letter: a-h first round ... o final',
          }),
        ],
        run: (client, values) => client.schedule.playoffSeriesMeta(values),
      },
      {
        name: 'playoff-bracket',
        description: 'Full playoff bracket for a year',
        args: [
          required({
            name: 'year',
            type: 'string',
            description: 'Year, e.g. 2024',
          }),
        ],
        run: (client, values) => client.schedule.playoffBracket(values),
      },
    ],
  },
  {
    name: 'game-center',
    description: 'Game-level data: boxscores, play-by-play, shifts',
    commands: [
      {
        name: 'boxscore',
        description: 'Full boxscore for a game',
        args: [gameId],
        run: (client, values) => client.gameCenter.boxscore(values),
      },
      {
        name: 'play-by-play',
        description: 'Every recorded event in a game',
        args: [gameId],
        run: (client, values) => client.gameCenter.playByPlay(values),
      },
      {
        name: 'match-up',
        description: 'Landing-page game summary',
        args: [gameId],
        run: (client, values) => client.gameCenter.matchUp(values),
      },
      {
        name: 'daily-scores',
        description: 'Scores for all games on a date',
        args: [date('Date in YYYY-MM-DD format. Defaults to now')],
        run: (client, values) => client.gameCenter.dailyScores(values),
      },
      {
        name: 'shift-chart-data',
        description: 'Player shift data for a game',
        args: [
          gameId,
          {
            name: 'excludes',
            type: 'list',
            description: 'Comma-separated fields to exclude',
            default: 'eventDetails',
          },
        ],
        run: (client, values) => client.gameCenter.shiftChartData(values),
      },
      {
        name: 'season-series-matchup',
        description: 'Season series record and context for a game',
        args: [gameId],
        run: (client, values) => client.gameCenter.seasonSeriesMatchup(values),
      },
      {
        name: 'game-story',
        description: 'Narrative game story',
        args: [gameId],
        run: (client, values) => client.gameCenter.gameStory(values),
      },
      {
        name: 'scoreboard',
        description: 'Every game in the week around a date, grouped by date',
        args: [date('Date in YYYY-MM-DD format. Defaults to now')],
        run: (client, values) => client.gameCenter.scoreboard(values),
      },
      {
        name: 'wsc-play-by-play',
        description: 'Flat play-by-play feed used by the nhl.com game story',
        args: [gameId],
        run: (client, values) => client.gameCenter.wscPlayByPlay(values),
      },
      {
        name: 'play-replay',
        description: 'Replay card for one play-by-play event',
        args: [
          gameId,
          required({
            name: 'eventNumber',
            type: 'string',
            description: "The play's eventId from play-by-play, e.g. 193",
          }),
        ],
        run: (client, values) => client.gameCenter.playReplay(values),
      },
      {
        name: 'game-meta',
        description: 'Teams, season state and game state for a game',
        args: [gameId],
        run: (client, values) => client.gameCenter.gameMeta(values),
      },
    ],
  },
  {
    name: 'stats',
    description: 'Player, team and goalie statistics',
    commands: [
      {
        name: 'gametypes-per-season-directory-by-team',
        description: 'Game types a team played each season',
        args: [teamAbbr],
        run: (client, values) =>
          client.stats.gametypesPerSeasonDirectoryByTeam(values),
      },
      {
        name: 'player-career-stats',
        description: "A player's career stats and bio",
        args: [playerId],
        run: (client, values) => client.stats.playerCareerStats(values),
      },
      {
        name: 'player-game-log',
        description: "A player's game log for a season",
        args: [
          playerId,
          {
            name: 'seasonId',
            type: 'string',
            description: 'Season in YYYYYYYY format. Defaults to now',
          },
          {
            name: 'gameType',
            type: 'int',
            description:
              '1=Preseason, 2=Regular, 3=Playoffs (only used with --season-id)',
            default: '2',
          },
        ],
        run: (client, values) => client.stats.playerGameLog(values),
      },
      {
        name: 'skater-stats-leaders',
        description: 'Skater stats leaders by category for a season',
        args: [
          currentSeason,
          seasonGameType,
          leaderCategories([
            'goals',
            'assists',
            'points',
            'plusMinus',
            'penaltyMins',
            'goalsPp',
            'goalsSh',
            'faceoffLeaders',
            'toi',
          ]),
          leaderLimit,
        ],
        run: (client, values) => client.stats.skaterStatsLeaders(values),
      },
      {
        name: 'goalie-stats-leaders',
        description: 'Goalie stats leaders by category for a season',
        args: [
          currentSeason,
          seasonGameType,
          leaderCategories([
            'wins',
            'shutouts',
            'savePctg',
            'goalsAgainstAverage',
          ]),
          leaderLimit,
        ],
        run: (client, values) => client.stats.goalieStatsLeaders(values),
      },
      {
        name: 'club-stats',
        description: "A team's skater and goalie stats for a season",
        args: [teamAbbr, nowSeason, seasonGameType],
        run: (client, values) => client.stats.clubStats(values),
      },
      {
        name: 'team-summary',
        description: 'Team summary stats across seasons',
        args: [
          required({
            name: 'startSeason',
            type: 'string',
            description: 'First season, e.g. 20202021',
          }),
          required({
            name: 'endSeason',
            type: 'string',
            description: 'Last season, e.g. 20232024',
          }),
          gameTypeId,
          {
            name: 'isGame',
            type: 'boolean',
            description: 'Game-level rather than season-level stats',
          },
          {
            name: 'isAggregate',
            type: 'boolean',
            description: 'Aggregate across seasons',
          },
          sortExpr,
          start,
          limit('50'),
          factCayenneExp('gamesPlayed>1'),
          defaultCayenneExp,
        ],
        run: (client, values) => client.stats.teamSummary(values),
      },
      {
        name: 'skater-stats-summary',
        description: 'Skater summary stats across seasons',
        args: [
          required({
            name: 'startSeason',
            type: 'string',
            description: 'First season, e.g. 20232024',
          }),
          required({
            name: 'endSeason',
            type: 'string',
            description: 'Last season, e.g. 20232024',
          }),
          {
            name: 'franchiseId',
            type: 'string',
            description: 'Limit to a franchise',
          },
          gameTypeId,
          {
            name: 'aggregate',
            type: 'boolean',
            description: 'Aggregate across seasons',
          },
          sortExpr,
          start,
          limit('25'),
          factCayenneExp('gamesPlayed>=1'),
          defaultCayenneExp,
        ],
        run: (client, values) => client.stats.skaterStatsSummary(values),
      },
      {
        name: 'skater-stats-with-query-context',
        description:
          'Skater stats for any report type, filtered with query-builder filters',
        args: [
          required({
            name: 'reportType',
            type: 'string',
            description: `Report type: ${SKATER_REPORT_TYPES.join(', ')}`,
          }),
          ...queryFilterArgs,
          sortExpr,
          {
            name: 'aggregate',
            type: 'boolean',
            description: 'Aggregate across seasons',
          },
          start,
          limit('25'),
        ],
        run: (client, values) =>
          client.stats.skaterStatsWithQueryContext({
            queryContext: buildQueryContext(values),
            reportType: values.reportType,
            sortExpr: values.sortExpr,
            aggregate: values.aggregate,
            start: values.start,
            limit: values.limit,
          }),
      },
      {
        name: 'goalie-stats-summary',
        description: 'Goalie stats for a report type across seasons',
        args: [
          required({
            name: 'startSeason',
            type: 'string',
            description: 'First season, e.g. 20232024',
          }),
          {
            name: 'endSeason',
            type: 'string',
            description: 'Last season (defaults to --start-season)',
          },
          {
            name: 'statsType',
            type: 'string',
            description:
              'Report type: summary, advanced, bios, daysrest, penaltyShots, savesByStrength, shootout, startedVsRelieved',
            default: 'summary',
          },
          gameTypeId,
          {
            name: 'franchiseId',
            type: 'string',
            description: 'Limit to a franchise',
          },
          {
            name: 'aggregate',
            type: 'boolean',
            description: 'Aggregate across seasons',
          },
          sortExpr,
          start,
          limit('25'),
          factCayenneExp(),
          defaultCayenneExp,
        ],
        run: (client, values) => client.stats.goalieStatsSummary(values),
      },
      {
        name: 'skater-leaders',
        description:
          'Top 10 single-season skater records for a stat (stats API)',
        args: [
          required({
            name: 'attribute',
            type: 'string',
            description: 'Stat to rank by',
            choices: ['points', 'goals', 'assists', 'gamesPlayed'],
          }),
          allTimeSeason,
        ],
        run: (client, values) => client.stats.skaterLeaders(values),
      },
      {
        name: 'goalie-leaders',
        description:
          'Top 10 single-season goalie records for a stat (stats API)',
        args: [
          required({
            name: 'attribute',
            type: 'string',
            description: 'Stat to rank by',
            choices: [
              'gaa',
              'savePctg',
              'shutouts',
              'timeOnIce',
              'gamesPlayed',
            ],
          }),
          allTimeSeason,
        ],
        run: (client, values) => client.stats.goalieLeaders(values),
      },
      {
        name: 'skater-milestones',
        description: 'Career milestones active skaters are approaching',
        args: [],
        run: (client) => client.stats.skaterMilestones(),
      },
      {
        name: 'goalie-milestones',
        description: 'Career milestones active goalies are approaching',
        args: [],
        run: (client) => client.stats.goalieMilestones(),
      },
    ],
  },
  {
    name: 'edge',
    description: 'NHL EDGE puck and player tracking stats',
    commands: [
      edgeCommand(
        'skater-detail',
        'skaterDetail',
        'player',
        'EDGE skater detail stats',
      ),
      edgeCommand(
        'skater-shot-speed-detail',
        'skaterShotSpeedDetail',
        'player',
        'EDGE skater shot speed',
      ),
      edgeCommand(
        'skater-skating-speed-detail',
        'skaterSkatingSpeedDetail',
        'player',
        'EDGE skater skating speed',
      ),
      edgeCommand(
        'skater-shot-location-detail',
        'skaterShotLocationDetail',
        'player',
        'EDGE skater shot locations',
      ),
      edgeCommand(
        'skater-skating-distance-detail',
        'skaterSkatingDistanceDetail',
        'player',
        'EDGE skater skating distance',
      ),
      edgeCommand(
        'skater-comparison',
        'skaterComparison',
        'player',
        'EDGE skater comparison stats',
      ),
      edgeCommand(
        'skater-zone-time',
        'skaterZoneTime',
        'player',
        'EDGE skater zone time',
      ),
      edgeCommand(
        'skater-landing',
        'skaterLanding',
        'none',
        'EDGE skater landing page (league leaders)',
      ),
      edgeCommand(
        'cat-skater-detail',
        'catSkaterDetail',
        'player',
        'CAT (Catch All Tracking) skater detail',
      ),
      edgeCommand(
        'goalie-detail',
        'goalieDetail',
        'player',
        'EDGE goalie detail stats',
      ),
      edgeCommand(
        'goalie-shot-location-detail',
        'goalieShotLocationDetail',
        'player',
        'EDGE goalie shot locations',
      ),
      edgeCommand(
        'goalie-5v5-detail',
        'goalie5v5Detail',
        'player',
        'EDGE goalie 5v5 performance',
      ),
      edgeCommand(
        'goalie-comparison',
        'goalieComparison',
        'player',
        'EDGE goalie comparison stats',
      ),
      edgeCommand(
        'goalie-save-percentage-detail',
        'goalieSavePercentageDetail',
        'player',
        'EDGE goalie save percentage',
      ),
      edgeCommand(
        'goalie-landing',
        'goalieLanding',
        'none',
        'EDGE goalie landing page (league leaders)',
      ),
      edgeCommand(
        'cat-goalie-detail',
        'catGoalieDetail',
        'player',
        'CAT (Catch All Tracking) goalie detail',
      ),
      edgeCommand(
        'team-detail',
        'teamDetail',
        'team',
        'EDGE team detail stats',
      ),
      edgeCommand(
        'team-skating-distance-detail',
        'teamSkatingDistanceDetail',
        'team',
        'EDGE team skating distance',
      ),
      edgeCommand(
        'team-zone-time-details',
        'teamZoneTimeDetails',
        'team',
        'EDGE team zone time',
      ),
      edgeCommand(
        'team-shot-location-detail',
        'teamShotLocationDetail',
        'team',
        'EDGE team shot locations',
      ),
      edgeCommand(
        'team-landing',
        'teamLanding',
        'none',
        'EDGE team landing page (league leaders)',
      ),
      edgeCommand(
        'team-shot-speed-detail',
        'teamShotSpeedDetail',
        'team',
        'EDGE team shot speed',
      ),
      edgeCommand(
        'team-skating-speed-detail',
        'teamSkatingSpeedDetail',
        'team',
        'EDGE team skating speed',
      ),
      edgeCommand(
        'team-comparison',
        'teamComparison',
        'team',
        'EDGE team comparison stats',
      ),
      edgeCommand(
        'skater-distance-top-10',
        'skaterDistanceTop10',
        'none',
        'EDGE top 10 skaters by skating distance',
        [edgePositions, edgeStrength, distanceSortBy],
      ),
      edgeCommand(
        'skater-speed-top-10',
        'skaterSpeedTop10',
        'none',
        'EDGE top 10 skaters by skating speed',
        [edgePositions, skatingSpeedSortBy],
      ),
      edgeCommand(
        'skater-zone-time-top-10',
        'skaterZoneTimeTop10',
        'none',
        'EDGE top 10 skaters by zone time',
        [edgePositions, edgeStrength, edgeZoneSortBy],
      ),
      edgeCommand(
        'skater-shot-speed-top-10',
        'skaterShotSpeedTop10',
        'none',
        'EDGE top 10 skaters by shot speed',
        [edgePositions, shotSpeedSortBy],
      ),
      edgeCommand(
        'skater-shot-location-top-10',
        'skaterShotLocationTop10',
        'none',
        'EDGE top 10 skaters by shot location',
        [edgePositions, shotLocationSortBy, edgeShotLocationCategory],
      ),
      edgeCommand(
        'goalie-5v5-top-10',
        'goalie5v5Top10',
        'none',
        'EDGE top 10 goalies at 5v5',
        [edgeSortBy(['save-pctg', 'save-pctg-close', 'shots', 'shots-per-60'])],
      ),
      edgeCommand(
        'goalie-shot-location-top-10',
        'goalieShotLocationTop10',
        'none',
        'EDGE top 10 goalies by shot location',
        [
          edgeSortBy(['save-pctg', 'saves', 'goals-against', 'shots-against']),
          edgeShotLocationCategory,
        ],
      ),
      edgeCommand(
        'goalie-save-percentage-top-10',
        'goalieSavePercentageTop10',
        'none',
        'EDGE top 10 goalies by games above .900',
        [edgeSortBy(['games', 'pctg'])],
      ),
      edgeCommand(
        'team-skating-distance-top-10',
        'teamSkatingDistanceTop10',
        'none',
        'EDGE top 10 teams by skating distance',
        [edgePositions, edgeStrength, distanceSortBy],
      ),
      edgeCommand(
        'team-skating-speed-top-10',
        'teamSkatingSpeedTop10',
        'none',
        'EDGE top 10 teams by skating speed',
        [edgePositions, skatingSpeedSortBy],
      ),
      edgeCommand(
        'team-zone-time-top-10',
        'teamZoneTimeTop10',
        'none',
        'EDGE top 10 teams by zone time',
        [edgeStrength, edgeZoneSortBy],
      ),
      edgeCommand(
        'team-shot-speed-top-10',
        'teamShotSpeedTop10',
        'none',
        'EDGE top 10 teams by shot speed',
        [edgePositions, shotSpeedSortBy],
      ),
      edgeCommand(
        'team-shot-location-top-10',
        'teamShotLocationTop10',
        'none',
        'EDGE top 10 teams by shot location',
        [edgePositions, shotLocationSortBy, edgeShotLocationCategory],
      ),
      edgeCommand(
        'by-the-numbers',
        'byTheNumbers',
        'none',
        'EDGE league highlights (latest night, or season bests with --season)',
      ),
    ],
  },
  {
    name: 'players',
    description: 'Prospects, team rosters and player search',
    commands: [
      {
        name: 'prospects-by-team',
        description: "A team's prospects grouped by position",
        args: [teamAbbr],
        run: (client, values) => client.players.prospectsByTeam(values),
      },
      {
        name: 'players-by-team',
        description: "A team's roster for a season",
        args: [teamAbbr, currentSeason],
        run: (client, values) => client.players.playersByTeam(values),
      },
      {
        name: 'player-spotlight',
        description: 'Players featured in the nhl.com spotlight',
        args: [],
        run: (client) => client.players.playerSpotlight(),
      },
      {
        name: 'player-search',
        description:
          'Search every player (needs a filter). At most 5 rows per page; page with --start',
        args: [
          {
            name: 'name',
            type: 'string',
            description: 'Case-insensitive part of the full name, e.g. matth',
          },
          {
            name: 'teamId',
            type: 'string',
            description: 'NHL team id of the current team, e.g. 10',
          },
          {
            name: 'position',
            type: 'string',
            description: 'Position; F matches every forward',
            choices: ['C', 'L', 'R', 'D', 'G', 'F'],
          },
          {
            name: 'cayenneExp',
            type: 'string',
            description: 'Extra filter, e.g. sweaterNumber=34',
          },
          {
            name: 'sort',
            type: 'string',
            description: 'Field to sort by, e.g. lastName',
          },
          {
            name: 'dir',
            type: 'string',
            description: 'Sort direction',
            choices: ['ASC', 'DESC'],
          },
          start,
          {
            name: 'include',
            type: 'list',
            description: 'Comma-separated fields to return, e.g. id,fullName',
          },
          {
            name: 'exclude',
            type: 'list',
            description: 'Comma-separated fields to leave out',
          },
        ],
        run: (client, values) => client.players.playerSearch(values),
      },
    ],
  },
  {
    name: 'draft',
    description: 'Draft rankings, picks and the live draft tracker',
    commands: [
      {
        name: 'rankings',
        description: 'Central Scouting rankings for one prospect category',
        args: [
          draftSeason,
          {
            name: 'category',
            type: 'int',
            description:
              '1=NA skater, 2=Intl skater, 3=NA goalie, 4=Intl goalie (only used with --season)',
            default: '1',
            choices: ['1', '2', '3', '4'],
          },
        ],
        run: (client, values) => client.draft.rankings(values),
      },
      {
        name: 'tracker',
        description: 'Live draft tracker for the current draft',
        args: [],
        run: (client) => client.draft.tracker(),
      },
      {
        name: 'picks',
        description:
          'Picks of a draft. Without --season, round 1 of the current draft',
        args: [
          draftSeason,
          {
            name: 'round',
            type: 'string',
            description: 'Round 1-7 or all (only used with --season)',
            default: 'all',
            choices: ['1', '2', '3', '4', '5', '6', '7', 'all'],
          },
        ],
        run: (client, { round, ...values }) =>
          client.draft.picks({
            ...values,
            round:
              round === undefined || round === 'all' ? round : Number(round),
          }),
      },
    ],
  },
  {
    name: 'misc',
    description: 'Glossary, countries, config and other reference data',
    commands: [
      {
        name: 'glossary',
        description: 'Glossary of stat terms',
        args: [],
        run: (client) => client.misc.glossary(),
      },
      {
        name: 'config',
        description: 'Stats API configuration (report types, filters)',
        args: [],
        run: (client) => client.misc.config(),
      },
      {
        name: 'countries',
        description: 'Countries recognized by the NHL',
        args: [],
        run: (client) => client.misc.countries(),
      },
      {
        name: 'season-specific-rules-and-info',
        description: 'Rules and metadata for every season',
        args: [],
        run: (client) => client.misc.seasonSpecificRulesAndInfo(),
      },
      {
        name: 'draft-year-and-rounds',
        description: 'Number of rounds for each draft year',
        args: [],
        run: (client) => client.misc.draftYearAndRounds(),
      },
      {
        name: 'component-seasons',
        description: 'Season and game type the stats API serves by default',
        args: [],
        run: (client) => client.misc.componentSeasons(),
      },
      {
        name: 'ping',
        description: 'Check that the stats API is up (prints true)',
        args: [],
        run: (client) => client.misc.ping(),
      },
      {
        name: 'games',
        description: 'Games from the stats API (needs at least one filter)',
        args: [
          season,
          {
            name: 'gameType',
            type: 'int',
            description: '1=Preseason, 2=Regular season, 3=Playoffs',
          },
          {
            name: 'teamId',
            type: 'string',
            description: 'NHL team id, home or away, e.g. 10',
          },
          {
            name: 'startDate',
            type: 'string',
            description: 'First game date, YYYY-MM-DD',
          },
          {
            name: 'endDate',
            type: 'string',
            description: 'Last game date, YYYY-MM-DD',
          },
          {
            name: 'cayenneExp',
            type: 'string',
            description: 'Extra filter, e.g. homeScore>=7',
          },
        ],
        run: (client, values) => client.misc.games(values),
      },
      {
        name: 'tv-schedule',
        description: 'National TV broadcasts for the week around a date',
        args: [date('Date in YYYY-MM-DD format. Defaults to now')],
        run: (client, values) => client.misc.tvSchedule(values),
      },
      {
        name: 'partner-game-odds',
        description: "Betting odds for today's games from a country's partner",
        args: [
          required({
            name: 'countryCode',
            type: 'string',
            description: 'Two-letter country code, e.g. US, CA',
          }),
        ],
        run: (client, values) => client.misc.partnerGameOdds(values),
      },
      {
        name: 'season-ids',
        description: 'Every NHL season id, oldest first',
        args: [],
        run: (client) => client.misc.seasonIds(),
      },
      {
        name: 'meta',
        description: 'Display metadata for players and teams',
        args: [
          {
            name: 'players',
            type: 'int-list',
            description: 'Comma-separated player ids, e.g. 8478402,8476945',
          },
          {
            name: 'teams',
            type: 'list',
            description: 'Comma-separated team abbreviations, e.g. TOR,BUF',
          },
        ],
        run: (client, values) => client.misc.meta(values),
      },
      {
        name: 'location',
        description: "The caller's country, from their IP address",
        args: [],
        run: (client) => client.misc.location(),
      },
      {
        name: 'postal-lookup',
        description: 'Teams whose broadcast market covers a postal code',
        args: [
          required({
            name: 'postalCode',
            type: 'string',
            description: 'Postal or ZIP code, e.g. 90210',
          }),
        ],
        run: (client, values) => client.misc.postalLookup(values),
      },
    ],
  },
  {
    name: 'helpers',
    description: 'Multi-request convenience methods (slow; rate limited)',
    commands: [
      {
        name: 'game-ids-by-season',
        description: 'All game ids in a season (via every team schedule)',
        args: [
          required(season),
          {
            name: 'gameTypes',
            type: 'int-list',
            description: 'Comma-separated game types to include, e.g. 2,3',
          },
          apiSleepRate('1'),
        ],
        run: (client, values) => client.helpers.gameIdsBySeason(values),
      },
      {
        name: 'all-players',
        description: 'Every rostered player in a season',
        args: [required(season), apiSleepRate('0.5')],
        run: (client, values) => client.helpers.allPlayers(values),
      },
      {
        name: 'all-players-summary-statistics',
        description:
          'Summary stats for every skater in a season, merged with roster info',
        args: [required(season), apiSleepRate('1')],
        run: (client, values) =>
          client.helpers.allPlayersSummaryStatistics(values),
      },
    ],
  },
];
