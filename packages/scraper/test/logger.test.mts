import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createReporter, formatDuration } from '#src/logger.mjs';
import { captureLogger, fakeClock } from './harness.mts';

describe('formatDuration', () => {
  it('formats seconds, minutes and hours', () => {
    assert.equal(formatDuration(0), '0s');
    assert.equal(formatDuration(59), '59s');
    assert.equal(formatDuration(60), '1m 0s');
    assert.equal(formatDuration(125), '2m 5s');
    assert.equal(formatDuration(3660), '1h 1m');
  });
});

const CLEAR = '\r\x1b[K';
const label = '[1/2] 20152016';

function setup(isTTY: boolean) {
  const capture = captureLogger(isTTY);
  const clock = fakeClock(1_000_000);
  return {
    ...capture,
    clock,
    reporter: createReporter(capture.logger, clock.now),
  };
}

describe('reporter on a TTY', () => {
  it('redraws the status line in place', () => {
    const { reporter, entries, clock } = setup(true);
    reporter.progress({
      label,
      processed: 0,
      total: 10,
      fetched: 0,
      failed: 0,
      startedAt: undefined,
    });
    clock.advance(4000);
    reporter.progress({
      label,
      processed: 2,
      total: 10,
      fetched: 2,
      failed: 1,
      startedAt: 1_000_000,
    });
    reporter.listingStarted(label);
    reporter.listingProgress(label, '2015-10-07', 12);
    assert.deepEqual(entries, [
      {
        stream: 'write',
        text: `${CLEAR}${label}  0/10 (0%)  0.0 games/s  ETA --  failures: 0`,
      },
      {
        stream: 'write',
        text: `${CLEAR}${label}  2/10 (20%)  0.5 games/s  ETA 16s  failures: 1`,
      },
      {
        stream: 'write',
        text: `${CLEAR}${label}  listing games... week of 2015-10-07 (12 found)`,
      },
    ]);
  });

  it('clears the status line before log and warn lines', () => {
    const { reporter, entries, clock } = setup(true);
    const startedAt = clock.now();
    clock.advance(65_000);
    reporter.warn(`${label}  no season info, skipping`);
    reporter.warn(`${label}  game 2015020001 failed: boom`);
    reporter.seasonDone({
      label,
      startedAt,
      total: 3,
      fetched: 1,
      skipped: 1,
      failed: 1,
    });
    reporter.runDone(2, startedAt);
    reporter.failuresWritten(1, '/data/pbp-failures.json');
    reporter.log('no failures recorded at /data/pbp-failures.json');
    assert.deepEqual(entries, [
      { stream: 'write', text: CLEAR },
      { stream: 'stderr', text: `${label}  no season info, skipping` },
      { stream: 'write', text: CLEAR },
      { stream: 'stderr', text: `${label}  game 2015020001 failed: boom` },
      { stream: 'write', text: CLEAR },
      {
        stream: 'stdout',
        text: `${label}  done: 3 games (1 fetched, 1 already cached, 1 failed) in 1m 5s`,
      },
      { stream: 'write', text: CLEAR },
      { stream: 'stdout', text: 'finished 2 season(s) in 1m 5s' },
      { stream: 'write', text: CLEAR },
      {
        stream: 'stderr',
        text: '1 games failed, see /data/pbp-failures.json. Re-run to retry them.',
      },
      { stream: 'write', text: CLEAR },
      {
        stream: 'stdout',
        text: 'no failures recorded at /data/pbp-failures.json',
      },
    ]);
  });
});

describe('reporter when piped', () => {
  it('prints progress every 100 games and at the end, never raw writes', () => {
    const { reporter, entries, clock } = setup(false);
    clock.advance(100_000);
    for (const processed of [0, 1, 99, 100, 150, 250]) {
      reporter.progress({
        label,
        processed,
        total: 250,
        fetched: processed,
        failed: 0,
        startedAt: 1_000_000,
      });
    }
    reporter.listingStarted(label);
    reporter.listingProgress(label, '2015-10-07', 12);
    reporter.warn('careful');
    assert.deepEqual(entries, [
      {
        stream: 'stdout',
        text: `${label}  100/250 (40%)  1.0 games/s  ETA 2m 30s  failures: 0`,
      },
      {
        stream: 'stdout',
        text: `${label}  250/250 (100%)  2.5 games/s  ETA 0s  failures: 0`,
      },
      { stream: 'stdout', text: `${label}  listing games...` },
      { stream: 'stderr', text: 'careful' },
    ]);
  });
});
