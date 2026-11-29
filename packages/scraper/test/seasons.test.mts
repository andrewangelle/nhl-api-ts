import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  gameTypeFromGameId,
  parseGameId,
  parseSeason,
  seasonFromGameId,
  seasonsInRange,
} from '#src/seasons.mjs';

describe('parseSeason', () => {
  it('accepts numbers and strings', () => {
    assert.equal(parseSeason(20152016), 20152016);
    assert.equal(parseSeason('20152016'), 20152016);
  });

  it('rejects malformed seasons', () => {
    for (const season of [20152017, 2015, 'abcdabcd']) {
      assert.throws(() => parseSeason(season), RangeError);
    }
  });

  it('names the parameter', () => {
    assert.throws(
      () => parseSeason('2015', 'firstSeason'),
      new RangeError(
        "firstSeason must be in YYYYYYYY format, e.g. 20102011 (got '2015')",
      ),
    );
  });
});

describe('seasonsInRange', () => {
  it('lists every season in the range', () => {
    assert.deepEqual(
      seasonsInRange({ first: 20152016, last: 20172018 }),
      [20152016, 20162017, 20172018],
    );
    assert.deepEqual(
      seasonsInRange({ first: 20152016, last: 20152016 }),
      [20152016],
    );
  });

  it('rejects a reversed range', () => {
    assert.throws(
      () => seasonsInRange({ first: 20172018, last: 20152016 }),
      RangeError,
    );
  });
});

describe('game ids', () => {
  it('derives the season and game type', () => {
    assert.equal(seasonFromGameId(2015020001), 20152016);
    assert.equal(gameTypeFromGameId(2015020001), 2);
    assert.equal(gameTypeFromGameId(2015030111), 3);
  });

  it('parses 10-digit ids', () => {
    assert.equal(parseGameId('2015020001'), 2015020001);
    assert.equal(parseGameId(2015020001), 2015020001);
    for (const gameId of ['201502000', '20150200011', 'abc', '']) {
      assert.throws(() => parseGameId(gameId), RangeError);
    }
  });
});
