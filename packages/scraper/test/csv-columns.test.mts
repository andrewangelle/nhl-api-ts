import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  playByPlayFixture,
  shiftChartFixture,
} from '@nhl-api-ts/sdk/test-utils/fixtures/game-center';
import { flatten } from '#src/csv.mjs';
import { PBP_COLUMNS } from '#src/sources/pbp.mjs';
import { SHIFT_COLUMNS } from '#src/sources/shifts.mjs';

// When `pnpm api-types:fixtures` brings in a new field, these name the column to add.
describe('csv columns cover the SDK fixtures', () => {
  it('play-by-play', () => {
    const known = new Set<string>(PBP_COLUMNS);
    const missing = new Set<string>();
    for (const play of playByPlayFixture.plays) {
      for (const key of Object.keys(flatten(play))) {
        if (!known.has(key)) {
          missing.add(key);
        }
      }
    }
    assert.deepEqual([...missing], [], 'add these to PBP_PLAY_COLUMNS');
  });

  it('shifts', () => {
    const known = new Set<string>(SHIFT_COLUMNS);
    const missing = new Set<string>();
    for (const shift of shiftChartFixture.data) {
      for (const key of Object.keys(flatten(shift))) {
        if (!known.has(key)) {
          missing.add(key);
        }
      }
    }
    assert.deepEqual([...missing], [], 'add these to SHIFT_COLUMNS');
  });
});
