import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BadRequestException,
  RateLimitExceededException,
  ResourceNotFoundException,
  ServerErrorException,
} from '@nhl-api-ts/sdk';
import { createReporter } from '#src/logger.mjs';
import { withRetry } from '#src/retry.mjs';
import { captureLogger } from './harness.mts';

function setup() {
  const capture = captureLogger();
  const sleeps: number[] = [];
  return {
    ...capture,
    sleeps,
    deps: {
      reporter: createReporter(capture.logger),
      sleep: async (ms: number) => {
        sleeps.push(ms);
      },
    },
  };
}

function failing(errors: Error[]) {
  let calls = 0;
  async function fn() {
    const error = errors[calls++];
    if (error) {
      throw error;
    }
    return 'ok';
  }
  return { fn, calls: () => calls };
}

describe('withRetry', () => {
  it('throws 404 and 400 at once', async () => {
    for (const error of [
      new ResourceNotFoundException('not found', 404),
      new BadRequestException('bad', 400),
    ]) {
      const { deps, sleeps } = setup();
      const { fn, calls } = failing([error]);
      await assert.rejects(withRetry('pbp 2015020001', fn, deps), error);
      assert.equal(calls(), 1);
      assert.deepEqual(sleeps, []);
    }
  });

  it('retries server errors with 2 s backoff and a warning', async () => {
    const { deps, sleeps, lines } = setup();
    const error = new ServerErrorException('Server error', 500);
    const { fn } = failing([error, error]);
    assert.equal(await withRetry('pbp 2015020001', fn, deps), 'ok');
    assert.deepEqual(sleeps, [2000, 4000]);
    assert.deepEqual(lines('stderr'), [
      `pbp 2015020001 failed (attempt 1/6), retrying in 2s: ${error.name} Server error`,
      `pbp 2015020001 failed (attempt 2/6), retrying in 4s: ${error.name} Server error`,
    ]);
  });

  it('waits 30 s × 2^n when rate limited', async () => {
    const { deps, sleeps } = setup();
    const error = new RateLimitExceededException('slow down', 429);
    const { fn } = failing([error, error, error]);
    await withRetry('season rules', fn, deps);
    assert.deepEqual(sleeps, [30_000, 60_000, 120_000]);
  });

  it('gives up after 6 attempts', async () => {
    const { deps, sleeps, lines } = setup();
    const error = new Error('network down');
    const { fn, calls } = failing(Array.from({ length: 10 }, () => error));
    await assert.rejects(withRetry('schedule 2015-10-07', fn, deps), error);
    assert.equal(calls(), 6);
    assert.deepEqual(sleeps, [2000, 4000, 8000, 16_000, 32_000]);
    assert.equal(
      lines('stderr')[4],
      'schedule 2015-10-07 failed (attempt 5/6), retrying in 32s: Error network down',
    );
  });
});
