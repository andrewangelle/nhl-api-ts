import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { flatten, toCsv } from '#src/csv.mjs';

describe('flatten', () => {
  it('joins nested keys with dots and keeps arrays as JSON', () => {
    assert.deepEqual(
      flatten({ id: 1, a: { b: { c: 'x' }, d: null }, list: [1, { e: 2 }] }),
      { id: 1, 'a.b.c': 'x', 'a.d': null, list: '[1,{"e":2}]' },
    );
  });
});

describe('toCsv', () => {
  it('escapes commas, quotes and newlines; null and undefined are empty', () => {
    const csv = toCsv(
      [{ a: 'x,y', b: 'say "hi"', c: 'line\nbreak', d: null, e: undefined }],
      ['a', 'b', 'c', 'd', 'e'],
    );
    assert.equal(csv, 'a,b,c,d,e\n"x,y","say ""hi""","line\nbreak",,\n');
  });

  it('always emits the fixed columns, then sorted extras', () => {
    const csv = toCsv(
      [
        { b: 2, zeta: 'z' },
        { a: 1, alpha: true },
      ],
      ['a', 'b', 'c'],
    );
    assert.equal(csv, 'a,b,c,alpha,zeta\n,2,,,z\n1,,,true,\n');
  });

  it('writes just the header when there are no rows', () => {
    assert.equal(toCsv([], ['a', 'b']), 'a,b\n');
  });
});
