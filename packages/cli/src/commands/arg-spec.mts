import {
  buildQuery,
  filter,
  isValidQuery,
  type NHLClient,
} from '@nhl-api-ts/sdk';
import type { CommandSpec } from '#src/commands/commands.mjs';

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

/** Thrown for invalid command-line input (exit code 2). */
export class UsageError extends Error {}

// ---- Reusable argument specs ------------------------------------------------
export function required(spec: ArgSpec): ArgSpec {
  return { ...spec, required: true };
}

export const teamAbbr: ArgSpec = required({
  name: 'teamAbbr',
  type: 'string',
  description: 'Team abbreviation, e.g. BUF, TOR',
});

export const season: ArgSpec = {
  name: 'season',
  type: 'string',
  description: 'Season in YYYYYYYY format, e.g. 20232024',
};

export const gameId: ArgSpec = required({
  name: 'gameId',
  type: 'string',
  description: 'Game id, e.g. 2023020280',
});

export const playerId: ArgSpec = required({
  name: 'playerId',
  type: 'string',
  description: 'NHL player id, e.g. 8478402',
});

export function date(description = 'Date in YYYY-MM-DD format'): ArgSpec {
  return {
    name: 'date',
    type: 'string',
    description,
  };
}

export const gameTypeId: ArgSpec = {
  name: 'gameTypeId',
  type: 'int',
  description: '1=Preseason, 2=Regular season, 3=Playoffs',
  default: '2',
};

export const sortExpr: ArgSpec = {
  name: 'sortExpr',
  type: 'json',
  description:
    'Sort as JSON, e.g. \'[{"property":"points","direction":"DESC"}]\'',
};

export const start: ArgSpec = {
  name: 'start',
  type: 'int',
  description: 'Pagination offset',
  default: '0',
};

export function limit(def: string): ArgSpec {
  return {
    name: 'limit',
    type: 'int',
    description: 'Max results',
    default: def,
  };
}

export function factCayenneExp(def?: string): ArgSpec {
  return {
    name: 'factCayenneExp',
    type: 'string',
    description: 'Base fact filter expression',
    default: def,
  };
}

export const defaultCayenneExp: ArgSpec = {
  name: 'defaultCayenneExp',
  type: 'string',
  description: 'Overrides the generated cayenneExp filter entirely',
};

export const currentSeason: ArgSpec = {
  ...season,
  description: `${season.description}. Defaults to current`,
};

export const nowSeason: ArgSpec = {
  ...season,
  description: `${season.description}. Defaults to now`,
};

export const draftSeason: ArgSpec = {
  name: 'season',
  type: 'string',
  description: 'Draft year in YYYY format, e.g. 2023. Defaults to now',
};

export const seasonGameType: ArgSpec = {
  name: 'gameType',
  type: 'int',
  description: '2=Regular season, 3=Playoffs (only used with --season)',
  default: '2',
};

export const leadersSeason: ArgSpec = required(season);

export const leadersGameType: ArgSpec = {
  name: 'gameType',
  type: 'int',
  description: '2=Regular season, 3=Playoffs',
  default: '2',
};

export function leaderCategories(choices: readonly string[]): ArgSpec {
  return {
    name: 'categories',
    type: 'list',
    description: `Comma-separated categories (${choices.join(', ')}). Defaults to all`,
  };
}
export const leaderLimit: ArgSpec = {
  name: 'limit',
  type: 'int',
  description: 'Rows per category (-1 for all)',
  default: '5',
};

export function apiSleepRate(def: string): ArgSpec {
  return {
    name: 'apiSleepRate',
    type: 'number',
    description: 'Seconds to sleep between per-team requests',
    default: def,
  };
}

// ---- Edge -------------------------------------------------------------------

export const edgeSeasonArgs: ArgSpec[] = [currentSeason, seasonGameType];

type EdgeMethod = keyof NHLClient['edge'] & string;

export function edgeCommand(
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

export const edgePositions: ArgSpec = {
  name: 'positions',
  type: 'string',
  description: 'Player positions',
  default: 'all',
  choices: ['all', 'forwards', 'defense'],
};

export const edgeStrength: ArgSpec = {
  name: 'strength',
  type: 'string',
  description: 'all, es (even strength), pp (power play) or pk (penalty kill)',
  default: 'all',
  choices: ['all', 'es', 'pp', 'pk'],
};

export const edgeShotLocationCategory: ArgSpec = {
  name: 'category',
  type: 'string',
  description: 'Shot area: all, high (danger), mid (range) or long (range)',
  default: 'all',
  choices: ['all', 'high', 'mid', 'long'],
};

export function edgeSortBy(choices: readonly string[]): ArgSpec {
  return required({
    name: 'sortBy',
    type: 'string',
    description: 'Metric to rank by',
    choices,
  });
}

export const edgeZoneSortBy: ArgSpec = required({
  name: 'sortBy',
  type: 'string',
  description: 'Zone to rank by',
  choices: ['offensive', 'neutral', 'defensive'],
});

export const distanceSortBy = edgeSortBy([
  'total',
  'per-60',
  'max-game',
  'max-period',
]);

export const skatingSpeedSortBy = edgeSortBy([
  'max',
  'over-22',
  '20-22',
  '18-20',
]);

export const shotSpeedSortBy = edgeSortBy([
  'max',
  'over-100',
  '90-100',
  '80-90',
  '70-80',
]);

export const shotLocationSortBy = edgeSortBy(['sog', 'goals', 'shooting-pctg']);

// ---- Stats query-context filters --------------------------------------------

export const queryFilterArgs: ArgSpec[] = [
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

type Param<
  Func extends (...args: never[]) => unknown,
  Idx extends number = 0,
> = Parameters<Func>[Idx];

export type QueryValues = {
  gameType?: Param<typeof filter.gameType>;
  seasonStart?: Param<typeof filter.season>;
  seasonEnd?: Param<typeof filter.season, 1>;
  franchiseId?: Param<typeof filter.franchise>;
  position?: Param<typeof filter.position>;
  nationality?: Param<typeof filter.nationality>;
  decision?: Param<typeof filter.decision>;
  draftYear?: Param<typeof filter.draft>;
  draftRound?: Param<typeof filter.draft, 1>;
  rookie?: Param<typeof filter.experience>;
  homeRoad?: Param<typeof filter.homeRoad>;
  opponentFranchiseId?: Param<typeof filter.opponent>;
  shootCatch?: Param<typeof filter.shootCatch>;
  active?: boolean;
  hallOfFame?: boolean;
};

export function buildQueryContext(values: QueryValues) {
  const filters: ReturnType<typeof filter.gameType>[] = [];

  if (values.gameType !== undefined) {
    filters.push(filter.gameType(values.gameType));
  }

  if (values.seasonStart !== undefined || values.seasonEnd !== undefined) {
    const first = values.seasonStart ?? values.seasonEnd;

    if (first !== undefined) {
      filters.push(filter.season(first, values.seasonEnd ?? first));
    }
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
